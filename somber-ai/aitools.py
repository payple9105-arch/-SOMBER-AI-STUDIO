"""Paquete IA: precios del avatar y del doblaje, duración de vídeos MP4/MOV
(sin descargarlos enteros) y elección de los mejores momentos para clips cortos."""

from __future__ import annotations

import json
import math
import os
import re
import struct
from typing import Any, Awaitable, Callable

# Precios en créditos. Se pueden cambiar en Render sin tocar el código.
AVATAR_CREDITS_PER_SEC = int(os.getenv("AVATAR_CREDITS_PER_SEC", "3"))
AVATAR_CHARS_PER_SEC = 14  # ritmo normal de lectura
AVATAR_MAX_CHARS = 280  # ~20 s
DUB_CREDITS_PER_MIN = int(os.getenv("DUB_CREDITS_PER_MIN", "30"))
DUB_MAX_SEC = 120
DUB_LANGS = ("es", "en", "pt", "fr", "de", "it", "ja", "zh", "ko", "ar", "hi", "ru", "nl", "pl", "tr")


def avatar_seconds(text: str) -> int:
    return max(3, math.ceil(len(text.strip()) / AVATAR_CHARS_PER_SEC))


def avatar_credits(text: str) -> int:
    return avatar_seconds(text) * AVATAR_CREDITS_PER_SEC


def dub_credits(seconds: float) -> int:
    return max(1, math.ceil(max(seconds, 1) / 60)) * DUB_CREDITS_PER_MIN


def costs() -> dict[str, int]:
    return {
        "avatar_per_sec": AVATAR_CREDITS_PER_SEC,
        "avatar_chars_per_sec": AVATAR_CHARS_PER_SEC,
        "avatar_max_chars": AVATAR_MAX_CHARS,
        "dub_per_min": DUB_CREDITS_PER_MIN,
        "dub_max_sec": DUB_MAX_SEC,
    }


# --- Duración de un MP4/MOV leyendo solo las cabeceras ----------------------
ReadRange = Callable[[int, int], Awaitable[bytes]]  # (inicio, fin incluido) -> bytes


def _mvhd_duration(moov: bytes) -> float | None:
    pos = 8
    while pos + 8 <= len(moov):
        size, kind = struct.unpack(">I4s", moov[pos : pos + 8])
        if size < 8:
            return None
        if kind == b"mvhd":
            body = moov[pos + 8 : pos + size]
            if len(body) < 20:
                return None
            if body[0] == 1:
                if len(body) < 32:
                    return None
                timescale, duration = struct.unpack(">IQ", body[20:32])
            else:
                timescale, duration = struct.unpack(">II", body[12:20])
            return duration / timescale if timescale else None
        pos += size
    return None


async def mp4_duration(read: ReadRange, file_size: int, max_boxes: int = 64) -> float | None:
    """Recorre las cajas de primer nivel hasta 'moov' y lee la duración de 'mvhd'."""
    offset = 0
    for _ in range(max_boxes):
        if offset + 8 > file_size:
            return None
        head = await read(offset, min(offset + 15, file_size - 1))
        if len(head) < 8:
            return None
        size, kind = struct.unpack(">I4s", head[:8])
        header = 8
        if size == 1:
            if len(head) < 16:
                return None
            size = struct.unpack(">Q", head[8:16])[0]
            header = 16
        elif size == 0:
            size = file_size - offset
        if size < header:
            return None
        if kind == b"moov":
            if size > 8 * 1024 * 1024:
                return None
            return _mvhd_duration(await read(offset, offset + size - 1))
        offset += size
    return None


# --- Clips automáticos -------------------------------------------------------
CLIPS_SYSTEM = (
    "Eres editor de vídeos cortos para TikTok, Reels y Shorts. Te paso la transcripción de un vídeo largo "
    "en trozos con su segundo de inicio y fin. Elige los momentos más interesantes para publicar como clips "
    "independientes: que empiecen con algo que enganche, que se entiendan solos y que terminen en una frase completa. "
    "Responde SOLO con JSON, sin texto alrededor, con esta forma: "
    '{"clips": [{"start": 12.3, "end": 41.0, "title": "título corto", "why": "por qué funciona, en una frase"}]}. '
    "Usa tiempos que coincidan con inicios y finales de los trozos. No repitas momentos ni los solapes."
)


def clips_prompt(segments: list[dict[str, Any]], count: int, seconds: int, lang_name: str) -> str:
    lines = [f"[{s['start']:.1f}-{s['end']:.1f}] {s['text']}" for s in segments]
    return (
        f"Quiero {count} clips de unos {seconds} segundos cada uno (entre {max(5, seconds // 2)} y {seconds + seconds // 2} s). "
        f"Escribe los títulos y el motivo en {lang_name}.\n\nTranscripción:\n" + "\n".join(lines)
    )


def _snap(segments: list[dict[str, Any]], start: float, end: float) -> tuple[float, float] | None:
    starts = [s["start"] for s in segments]
    ends = [s["end"] for s in segments]
    a = min(starts, key=lambda x: abs(x - start))
    later = [e for e in ends if e > a]
    if not later:
        return None
    b = min(later, key=lambda x: abs(x - end))
    return (a, b) if b - a >= 3 else None


def _overlaps(a: tuple[float, float], b: tuple[float, float]) -> bool:
    return a[0] < b[1] and b[0] < a[1]


def parse_clips(text: str, segments: list[dict[str, Any]], count: int, seconds: int) -> list[dict[str, Any]]:
    """Lee la respuesta del modelo y deja solo clips válidos, ajustados a los trozos."""
    match = re.search(r"\{.*\}", text, re.S)
    if not match:
        return []
    try:
        data = json.loads(match.group(0))
    except json.JSONDecodeError:
        return []
    raw = data.get("clips") if isinstance(data, dict) else None
    if not isinstance(raw, list):
        return []
    out: list[dict[str, Any]] = []
    longest = max(seconds * 2, 20)
    for c in raw:
        if not isinstance(c, dict):
            continue
        try:
            start, end = float(c.get("start")), float(c.get("end"))
        except (TypeError, ValueError):
            continue
        span = _snap(segments, start, end)
        if not span or span[1] - span[0] > longest:
            continue
        if any(_overlaps(span, (o["start"], o["end"])) for o in out):
            continue
        out.append({
            "start": round(span[0], 2), "end": round(span[1], 2),
            "title": str(c.get("title") or "").strip()[:80],
            "why": str(c.get("why") or "").strip()[:200],
        })
        if len(out) >= count:
            break
    return out


def fallback_clips(segments: list[dict[str, Any]], count: int, seconds: int) -> list[dict[str, Any]]:
    """Sin IA: ventanas de la duración pedida con más palabras por segundo."""
    windows: list[tuple[float, float, float, str]] = []
    for i, s in enumerate(segments):
        words, j = 0, i
        while j < len(segments) and segments[j]["end"] - s["start"] <= seconds * 1.3:
            words += len(segments[j]["text"].split())
            j += 1
        if j == i:
            continue
        end = segments[j - 1]["end"]
        if end - s["start"] < min(seconds * 0.5, 8):
            continue
        windows.append((words / max(1.0, end - s["start"]), s["start"], end, s["text"]))
    windows.sort(reverse=True)
    out: list[dict[str, Any]] = []
    for _, a, b, first in windows:
        if any(_overlaps((a, b), (o["start"], o["end"])) for o in out):
            continue
        out.append({"start": round(a, 2), "end": round(b, 2), "title": first[:60], "why": ""})
        if len(out) >= count:
            break
    return sorted(out, key=lambda c: c["start"])
