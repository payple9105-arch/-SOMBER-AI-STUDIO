"""Guion de historias largas (hasta 25 min) para SOMBER AI STUDIO.

Proceso: idea -> capítulos (outline) -> escenas por capítulo. Cada escena tiene
la narración (lo que dice la voz), una descripción visual para el modelo de
imagen y los personajes que aparecen. Sin dependencias externas.
"""

from __future__ import annotations

import json
import math
import re
from typing import Any

WORDS_PER_MINUTE = 150  # narración a ritmo tranquilo

LANG_NAMES = {
    "es": "español",
    "en": "English",
    "pt": "português (Brasil)",
    "fr": "français",
    "de": "Deutsch",
    "it": "italiano",
}


def language_line(lang: str | None) -> str:
    name = LANG_NAMES.get(lang or "", LANG_NAMES["es"])
    return f"Idioma de la historia: {name}. Escribe el título, los resúmenes y la narración en {name}."

STORY_OUTLINE_SYSTEM = (
    "Eres guionista de SOMBER AI STUDIO. Conviertes la idea de un usuario en la estructura de una "
    "historia narrada (estilo vídeo de YouTube con voz en off e ilustraciones). Escribes en el idioma "
    "de la idea (por defecto español). Divides la historia en el número de capítulos pedido, con un "
    "arco claro: planteamiento, desarrollo, clímax y cierre. Cada resumen de capítulo dice qué pasa, "
    "con detalles concretos, para que otro guionista pueda escribirlo sin ver los demás. Usa los "
    "personajes que te den, con sus nombres. No copies personajes ni historias con derechos de autor."
)

STORY_CHAPTER_SYSTEM = (
    "Eres guionista de SOMBER AI STUDIO. Escribes UN capítulo de una historia narrada como una lista de "
    "escenas. Cada escena es un plano que se ilustra con una imagen y se narra con voz en off.\n"
    "- narration: lo que dice la voz, en el idioma de la historia, de 20 a 45 palabras, en prosa "
    "fluida que enlace con la escena anterior. Sin acotaciones ni nombres de quien habla.\n"
    "- visual: descripción de la imagen EN INGLÉS para un modelo de imagen: sujeto, acción, lugar, "
    "encuadre (wide shot, close-up...), luz y ambiente. Nombra a los personajes por su nombre. "
    "Sin texto en pantalla ni logotipos.\n"
    "- characters: nombres exactos de los personajes de la lista que aparecen en la imagen.\n"
    "Respeta la longitud pedida en palabras de narración y continúa la historia donde la dejó el "
    "capítulo anterior, sin repetirlo."
)

OUTLINE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "logline": {"type": "string"},
        "chapters": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"title": {"type": "string"}, "summary": {"type": "string"}},
                "required": ["title", "summary"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["title", "logline", "chapters"],
    "additionalProperties": False,
}

CHAPTER_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "scenes": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "narration": {"type": "string"},
                    "visual": {"type": "string"},
                    "characters": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["narration", "visual", "characters"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["scenes"],
    "additionalProperties": False,
}


def story_chapter_count(minutes: int) -> int:
    """~2,5 min por capítulo: 25 min -> 10 capítulos, 3 min -> 2."""
    return max(1, min(12, math.ceil(minutes / 2.5)))


def words_per_chapter(minutes: int, chapters: int) -> int:
    total = minutes * WORDS_PER_MINUTE
    return max(60, min(900, round(total / max(1, chapters))))


def _characters_block(characters: list[dict]) -> str:
    if not characters:
        return "Personajes: los que necesite la historia (sin nombres de personas reales famosas)."
    lines = [f"- {c['name']}: {c.get('description') or 'sin descripción'}" for c in characters]
    return "Personajes (usa estos nombres exactos):\n" + "\n".join(lines)


def outline_user_prompt(
    idea: str, minutes: int, chapters: int, style: str | None, characters: list[dict], lang: str | None = None
) -> str:
    return (
        f"{language_line(lang)}\n"
        f"Duración total: {minutes} minutos de narración.\n"
        f"Número de capítulos: {chapters}.\n"
        f"Estilo visual: {style or 'libre'}.\n"
        f"{_characters_block(characters)}\n\n"
        f"<idea>\n{idea.strip()}\n</idea>"
    )


def chapter_user_prompt(
    title: str,
    logline: str,
    chapters: list[dict],
    index: int,
    words: int,
    style: str | None,
    characters: list[dict],
    lang: str | None = None,
) -> str:
    plan = "\n".join(
        f"{'>> ' if i == index else ''}{i + 1}. {c['title']}: {c['summary']}" for i, c in enumerate(chapters)
    )
    scenes = max(2, round(words / 32))
    return (
        f"{language_line(lang)}\n"
        f"Historia: {title}\n{logline}\n\n"
        f"Plan de capítulos (escribe SOLO el marcado con >>):\n{plan}\n\n"
        f"Escribe el capítulo {index + 1} con unas {words} palabras de narración en total, "
        f"repartidas en unas {scenes} escenas.\n"
        f"Estilo visual: {style or 'libre'}.\n"
        f"{_characters_block(characters)}"
    )


def parse_json_object(text: str) -> dict[str, Any]:
    """Lee el JSON de la IA; tolera texto alrededor o bloques ```json."""
    try:
        data = json.loads(text)
        return data if isinstance(data, dict) else {}
    except ValueError:
        pass
    match = re.search(r"\{.*\}", text, re.S)
    if not match:
        return {}
    try:
        data = json.loads(match.group(0))
        return data if isinstance(data, dict) else {}
    except ValueError:
        return {}

