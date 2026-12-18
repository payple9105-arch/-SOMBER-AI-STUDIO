import hashlib
import hmac
import json
import os
import sys
import time
import logging
from collections import defaultdict, deque
from typing import Any, Literal

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from prompting import (  # noqa: E402
    ASSISTANT_SYSTEM,
    ENHANCER_SYSTEM,
    IMAGE_SIZES,
    build_generation_prompt,
    clean_chat_messages,
    fal_app_root,
    local_enhance,
)
import aitools  # noqa: E402
from story import (  # noqa: E402
    CHAPTER_SCHEMA,
    LANG_NAMES,
    OUTLINE_SCHEMA,
    STORY_CHAPTER_SYSTEM,
    STORY_OUTLINE_SYSTEM,
    chapter_user_prompt,
    outline_user_prompt,
    parse_json_object,
    story_chapter_count,
    words_per_chapter,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("somber-ai")

VERSION = "1.4.0"

app = FastAPI(
    title="SOMBER AI API",
    description="Servidor central de SOMBER AI STUDIO (beta)",
    version=VERSION,
)

_raw_origins = os.getenv("CORS_ORIGINS", "*")
if _raw_origins.strip() == "*":
    allow_origins = ["*"]
    allow_credentials = False
else:
    allow_origins = [o.strip() for o in _raw_origins.split(",") if o.strip()]
    allow_credentials = True

app.add_middleware(
    CORSMiddleware,
    allow_origins=allow_origins,
    allow_credentials=allow_credentials,
    allow_methods=["*"],
    allow_headers=["*"],
)

# --- Claves y modelos (todo configurable desde Render) ---------------------
FAL_KEY = os.getenv("FAL_KEY")
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY")
LLM_MODEL = os.getenv("LLM_MODEL", "claude-haiku-5-5")

MODELS: dict[str, str] = {
    "video": os.getenv("FAL_VIDEO_MODEL", "fal-ai/pixverse/v5.5/text-to-video"),
    "i2v": os.getenv("FAL_I2V_MODEL", "fal-ai/pixverse/v5.5/image-to-video"),
    "image": os.getenv("FAL_IMAGE_MODEL", "fal-ai/flux/schnell"),
    # Escenas con personajes: usa sus fotos como referencia para que salgan iguales.
    "image_ref": os.getenv("FAL_IMAGE_REF_MODEL", "fal-ai/flux-pro/kontext/multi"),
    # Narración en español.
    "tts": os.getenv("FAL_TTS_MODEL", "fal-ai/kokoro/spanish"),
    "tts_el": "fal-ai/elevenlabs/tts/multilingual-v2",
    # Creador de imágenes: editar con una instrucción y quitar el fondo.
    "image_edit": os.getenv("FAL_IMAGE_EDIT_MODEL", "fal-ai/flux-pro/kontext"),
    "bg": os.getenv("FAL_BG_MODEL", "fal-ai/birefnet/v2"),
    # Editor: subtítulos automáticos, música con IA y mejorar calidad.
    "stt": os.getenv("FAL_STT_MODEL", "fal-ai/whisper"),
    "music": os.getenv("FAL_MUSIC_MODEL", "fal-ai/stable-audio"),
    "upscale": os.getenv("FAL_UPSCALE_MODEL", "fal-ai/esrgan"),
    "avatar": os.getenv("FAL_AVATAR_MODEL", "fal-ai/kling-video/v1/standard/ai-avatar"),
    "dub": os.getenv("FAL_DUB_MODEL", "fal-ai/elevenlabs/dubbing"),
}
FAL_MODEL = MODELS["video"]  # compatibilidad
HTTP_TIMEOUT = 60.0
MAX_IMAGE_DATA = 10 * 1024 * 1024  # ~10 MB en base64

# --- Supabase: créditos comprobados en el servidor --------------------------
# URL y clave publicable son públicas (las usa también la web).
# SUPABASE_SERVICE_ROLE_KEY es SECRETA: solo como variable de entorno en Render.
SUPABASE_URL = os.getenv("SUPABASE_URL", "https://gdamdrgrtcncuwzmqiub.supabase.co").rstrip("/")
SUPABASE_PUBLIC_KEY = os.getenv("SUPABASE_ANON_KEY", "sb_publishable_0ODE0mJrtEqhIKqtwLWjXQ_ISMdhq1v")
SUPABASE_SERVICE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
UUID_PATTERN = r"^[0-9a-fA-F-]{36}$"

RATE_LIMIT = int(os.getenv("RATE_LIMIT_PER_HOUR", "20"))
CHAT_RATE_LIMIT = int(os.getenv("CHAT_RATE_LIMIT_PER_HOUR", "60"))
# Una historia de 25 min son ~120 escenas (imagen + voz). Cada una cuesta créditos,
# así que el límite por hora de historias es más alto que el de generación suelta.
STORY_RATE_LIMIT = int(os.getenv("STORY_RATE_LIMIT_PER_HOUR", "600"))
STORY_LLM_RATE_LIMIT = int(os.getenv("STORY_LLM_RATE_LIMIT_PER_HOUR", "40"))
IMAGE_RATE_LIMIT = int(os.getenv("IMAGE_RATE_LIMIT_PER_HOUR", "120"))
LangCode = Literal["es", "en", "pt", "fr", "de", "it"]
# Voz -> (tipo de trabajo, modelo de fal.ai). Kokoro para casi todo; alemán con ElevenLabs.
TTS_VOICES: dict[str, tuple[str, str]] = {
    **{v: ("tts", "fal-ai/kokoro/spanish") for v in ("ef_dora", "em_alex", "em_santa")},
    **{v: ("tts", "fal-ai/kokoro/american-english") for v in ("af_heart", "am_michael", "am_onyx")},
    **{v: ("tts", "fal-ai/kokoro/brazilian-portuguese") for v in ("pf_dora", "pm_alex", "pm_santa")},
    **{v: ("tts", "fal-ai/kokoro/french") for v in ("ff_siwis",)},
    **{v: ("tts", "fal-ai/kokoro/italian") for v in ("if_sara", "im_nicola")},
    **{v: ("tts_el", "fal-ai/elevenlabs/tts/multilingual-v2") for v in ("Sarah", "Daniel", "George")},
}
_hits: dict[str, deque[float]] = defaultdict(deque)

JobKind = Literal["video", "i2v", "image", "image_ref", "tts", "tts_el", "image_edit", "bg", "stt", "music", "upscale", "avatar", "dub"]


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client:
        return request.client.host or "unknown"
    return "unknown"


def _check_rate_limit(ip: str, bucket: str = "gen", limit: int | None = None) -> None:
    limit = RATE_LIMIT if limit is None else limit
    now = time.time()
    q = _hits[f"{bucket}:{ip}"]
    while q and now - q[0] > 3600.0:
        q.popleft()
    if len(q) >= limit:
        raise HTTPException(status_code=429, detail=f"Límite de {limit} usos por hora. Inténtalo más tarde.")
    q.append(now)


def _require_fal() -> None:
    if not FAL_KEY:
        raise HTTPException(
            status_code=503,
            detail="FAL_KEY no está configurada. Añade la variable secreta en Render.",
        )


def _fal_headers() -> dict[str, str]:
    return {
        "Authorization": f"Key {FAL_KEY}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }


async def _fal_submit(kind: JobKind, payload: dict[str, Any], model: str | None = None) -> dict[str, Any]:
    _require_fal()
    url = f"https://queue.fal.run/{model or MODELS[kind]}"
    try:
        async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
            response = await client.post(url, headers=_fal_headers(), json=payload)
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail="fal.ai tardó demasiado en responder.")
    except httpx.HTTPError:
        logger.exception("Error de conexión con fal.ai")
        raise HTTPException(status_code=502, detail="No se pudo conectar con el servicio de generación.")
    if response.status_code >= 400:
        logger.error("fal.ai rechazó %s: %s", kind, response.text[:1000])
        raise HTTPException(
            status_code=502,
            detail={"mensaje": "fal.ai rechazó la solicitud.", "estado": response.status_code, "respuesta": response.text[:1000]},
        )
    data = response.json()
    request_id = data.get("request_id")
    if not request_id:
        raise HTTPException(status_code=502, detail="fal.ai no devolvió un identificador de solicitud.")
    return {
        "estado": "procesando",
        "tipo": kind,
        "request_id": request_id,
        "mensaje": "La solicitud de generación se ha enviado.",
    }


def _extract_media(data: dict[str, Any]) -> tuple[str | None, str | None]:
    video = data.get("video")
    video_url = video.get("url") if isinstance(video, dict) else None
    image_url = None
    images = data.get("images")
    if isinstance(images, list) and images and isinstance(images[0], dict):
        image_url = images[0].get("url")
    elif isinstance(data.get("image"), dict):
        image_url = data["image"].get("url")
    return video_url, image_url


def _extract_audio(data: dict[str, Any]) -> str | None:
    for key in ("audio", "audio_file"):
        audio = data.get(key)
        if isinstance(audio, dict) and audio.get("url"):
            return audio["url"]
    return None


def _extract_captions(data: dict[str, Any]) -> list[dict[str, Any]] | None:
    """Whisper: trozos con [inicio, fin] en segundos → [{start, end, text}]."""
    chunks = data.get("chunks")
    if not isinstance(chunks, list):
        return None
    out = []
    for c in chunks:
        if not isinstance(c, dict):
            continue
        text = str(c.get("text", "")).strip()
        ts = c.get("timestamp")
        start, end = (ts[0], ts[1]) if isinstance(ts, (list, tuple)) and len(ts) == 2 else (c.get("start"), c.get("end"))
        if not text or start is None:
            continue
        start = float(start)
        end = float(end) if end is not None else start + 3.0
        out.append({"start": round(start, 2), "end": round(max(end, start + 0.3), 2), "text": text[:300]})
    return out


async def _fal_status(kind: JobKind, request_id: str) -> dict[str, Any]:
    _require_fal()
    if not request_id.strip():
        raise HTTPException(status_code=400, detail="El identificador de la solicitud está vacío.")
    root = f"https://queue.fal.run/{fal_app_root(MODELS[kind])}/requests/{request_id}"
    headers = {"Authorization": f"Key {FAL_KEY}", "Accept": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=HTTP_TIMEOUT) as client:
            status_response = await client.get(f"{root}/status", headers=headers)
            if status_response.status_code >= 400:
                raise HTTPException(status_code=502, detail="No se pudo consultar el estado en fal.ai.")
            status_data = status_response.json()
            status = status_data.get("status", "UNKNOWN")
            result: dict[str, Any] = {"request_id": request_id, "tipo": kind, "estado": status}
            if status == "COMPLETED":
                result_response = await client.get(root, headers=headers)
                if result_response.status_code >= 400:
                    # fal devuelve 4xx/5xx aquí cuando la generación falló dentro del modelo
                    result["estado"] = "FAILED"
                    result["mensaje"] = result_response.text[:500] or "La generación falló."
                    return result
                result_data = result_response.json()
                video_url, image_url = _extract_media(result_data)
                result["video_url"] = video_url
                result["image_url"] = image_url
                result["audio_url"] = _extract_audio(result_data)
                captions = _extract_captions(result_data)
                if captions is not None:
                    result["captions"] = captions
                    result["text"] = str(result_data.get("text", ""))[:20000]
                images = result_data.get("images")
                if isinstance(images, list):
                    result["image_urls"] = [i["url"] for i in images if isinstance(i, dict) and i.get("url")]
            elif status in {"FAILED", "CANCELLED"}:
                result["mensaje"] = "La generación no terminó correctamente."
            return result
    except HTTPException:
        raise
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail="La consulta a fal.ai tardó demasiado.")
    except httpx.HTTPError:
        logger.exception("Error de conexión al consultar fal.ai")
        raise HTTPException(status_code=502, detail="No se pudo conectar con fal.ai.")


async def _current_user(http_request: Request) -> str:
    """Valida el token de sesión de Supabase y devuelve el id del usuario."""
    auth = http_request.headers.get("authorization", "")
    if not auth.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Inicia sesión para generar.")
    token = auth[7:].strip()
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            r = await client.get(
                f"{SUPABASE_URL}/auth/v1/user",
                headers={"apikey": SUPABASE_PUBLIC_KEY, "Authorization": f"Bearer {token}"},
            )
    except httpx.HTTPError:
        logger.exception("No se pudo validar la sesión en Supabase")
        raise HTTPException(status_code=502, detail="No se pudo validar tu sesión. Inténtalo de nuevo.")
    if r.status_code != 200:
        raise HTTPException(status_code=401, detail="Tu sesión ha caducado. Vuelve a entrar.")
    user_id = (r.json() or {}).get("id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Sesión no válida.")
    return str(user_id)


def _service_headers() -> dict[str, str]:
    key = SUPABASE_SERVICE_KEY or ""
    headers = {"apikey": key, "Content-Type": "application/json"}
    # Las claves nuevas (sb_secret_...) van solo en "apikey"; las antiguas son JWT.
    if not key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {key}"
    return headers


async def _rpc(name: str, args: dict[str, Any]) -> Any:
    """Llama a una función de Supabase con la clave de servicio."""
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            r = await client.post(f"{SUPABASE_URL}/rest/v1/rpc/{name}", headers=_service_headers(), json=args)
    except httpx.HTTPError:
        logger.exception("Error de conexión con Supabase (%s)", name)
        raise HTTPException(status_code=502, detail="No se pudo comprobar tus créditos. Inténtalo de nuevo.")
    if r.status_code >= 400:
        logger.error("Supabase %s respondió %s: %s", name, r.status_code, r.text[:500])
        raise HTTPException(status_code=502, detail="No se pudo comprobar tus créditos. Inténtalo de nuevo.")
    return r.json() if r.content else None


async def _safe_refund(user_id: str, job_id: str, request_id: str | None, error: str) -> bool:
    try:
        return bool(
            await _rpc(
                "server_refund_job",
                {"p_user_id": user_id, "p_job_id": job_id, "p_request_id": request_id, "p_error": error[:500]},
            )
        )
    except HTTPException:
        logger.error("No se pudo devolver el crédito del trabajo %s", job_id)
        return False


async def _paid_submit(
    http_request: Request,
    job_id: str,
    kind: JobKind,
    payload: dict[str, Any],
    model: str | None = None,
    min_credits: int | None = None,
    prepare: Any = None,
) -> dict[str, Any]:
    """Comprueba sesión y pago en Supabase, envía a fal.ai y devuelve el crédito si falla."""
    _require_fal()
    if not SUPABASE_SERVICE_KEY:
        raise HTTPException(
            status_code=503,
            detail="SUPABASE_SERVICE_ROLE_KEY no está configurada en Render: no se pueden comprobar créditos.",
        )
    user_id = await _current_user(http_request)
    # El trabajo tiene que estar cobrado y no usado antes. Esto lo decide Supabase.
    if min_credits is None:
        claimed = await _rpc("server_claim_job", {"p_user_id": user_id, "p_job_id": job_id})
    else:
        # Trabajos caros: el precio lo calcula el servidor, no la app.
        claimed = await _rpc("server_claim_job_min", {"p_user_id": user_id, "p_job_id": job_id, "p_min": min_credits})
    if claimed is not True:
        detail = "Este trabajo no está pagado o ya se usó."
        if min_credits is not None:
            detail = "Este trabajo no está pagado, no cubre el precio o ya se usó."
        raise HTTPException(status_code=402, detail=detail)
    try:
        if prepare is not None:
            payload = await prepare(payload)
        result = await _fal_submit(kind, payload, model)
    except HTTPException as exc:
        await _safe_refund(user_id, job_id, None, str(exc.detail))
        raise
    except Exception:
        logger.exception("Error inesperado al iniciar la generación")
        await _safe_refund(user_id, job_id, None, "error interno")
        raise HTTPException(status_code=500, detail="Se produjo un error interno al generar.")
    try:
        await _rpc(
            "server_set_request",
            {"p_user_id": user_id, "p_job_id": job_id, "p_request_id": result["request_id"]},
        )
    except HTTPException:
        logger.error("No se pudo guardar el request_id del trabajo %s", job_id)
    return result


async def _status_with_refund(
    http_request: Request, kind: JobKind, request_id: str, job_id: str | None
) -> dict[str, Any]:
    """Estado en fal.ai. Si fal confirma el fallo, el servidor devuelve el crédito (una vez)."""
    result = await _fal_status(kind, request_id)
    if result.get("estado") in {"FAILED", "CANCELLED"} and job_id and SUPABASE_SERVICE_KEY:
        try:
            user_id = await _current_user(http_request)
        except HTTPException:
            result["reembolsado"] = False
        else:
            result["reembolsado"] = await _safe_refund(user_id, job_id, request_id, f"fal.ai: {result['estado']}")
    return result


async def _llm(
    system: str,
    messages: list[dict],
    max_tokens: int = 800,
    schema: dict[str, Any] | None = None,
    timeout: float = HTTP_TIMEOUT,
) -> str:
    if not ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="ANTHROPIC_API_KEY no está configurada. Añádela en Render para activar el asistente.",
        )
    try:
        body: dict[str, Any] = {"model": LLM_MODEL, "max_tokens": max_tokens, "system": system, "messages": messages}
        if schema is not None:
            # Salida estructurada: la respuesta es JSON válido con este esquema.
            body["output_config"] = {"format": {"type": "json_schema", "schema": schema}}
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "x-api-key": ANTHROPIC_API_KEY,
                    "anthropic-version": "2023-06-01",
                    "content-type": "application/json",
                },
                json=body,
            )
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail="El asistente tardó demasiado en responder.")
    except httpx.HTTPError:
        logger.exception("Error de conexión con el modelo de lenguaje")
        raise HTTPException(status_code=502, detail="No se pudo conectar con el asistente.")
    if response.status_code >= 400:
        logger.error("Error del modelo de lenguaje: %s", response.text[:1000])
        raise HTTPException(status_code=502, detail="El asistente no pudo responder ahora.")
    data = response.json()
    if data.get("stop_reason") == "refusal":
        raise HTTPException(status_code=422, detail="La IA no puede ayudar con esa idea. Prueba a reformularla.")
    if data.get("stop_reason") == "max_tokens" and schema is not None:
        raise HTTPException(status_code=502, detail="La respuesta de la IA quedó incompleta. Inténtalo de nuevo.")
    text = "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text").strip()
    if not text:
        raise HTTPException(status_code=502, detail="El asistente devolvió una respuesta vacía.")
    return text


# --- Esquemas ---------------------------------------------------------------
class GenerateRequest(BaseModel):
    text: str = Field(..., min_length=3, max_length=2000)
    aspect: str = Field(default="9:16")
    duration_sec: int = Field(default=5, ge=5, le=15)
    style: str | None = Field(default=None, max_length=60)
    anime: bool = False
    job_id: str = Field(..., pattern=UUID_PATTERN)


class ImageToVideoRequest(GenerateRequest):
    image: str = Field(..., description="URL https o data URI (data:image/...;base64,...)")


class ImageRequest(BaseModel):
    text: str = Field(..., min_length=3, max_length=2000)
    aspect: str = Field(default="9:16")
    style: str | None = Field(default=None, max_length=60)
    anime: bool = True
    job_id: str = Field(..., pattern=UUID_PATTERN)
    # Fotos de personajes (https) para mantenerlos iguales en todas las escenas.
    reference_urls: list[str] = Field(default_factory=list, max_length=4)
    story: bool = False
    # Creador de imágenes: varias variantes de una vez (1 crédito).
    num_images: int = Field(default=1, ge=1, le=4)
    creator: bool = False


class ImageEditRequest(BaseModel):
    image: str = Field(..., max_length=1000)
    prompt: str = Field(..., min_length=3, max_length=1000)
    job_id: str = Field(..., pattern=UUID_PATTERN)


class BackgroundRequest(BaseModel):
    image: str = Field(..., max_length=1000)
    job_id: str = Field(..., pattern=UUID_PATTERN)


class CaptionsRequest(BaseModel):
    audio: str = Field(..., max_length=1000)
    lang: str | None = Field(default=None, pattern=r"^[a-z]{2,3}$")
    job_id: str = Field(..., pattern=UUID_PATTERN)


class MusicRequest(BaseModel):
    prompt: str = Field(..., min_length=3, max_length=500)
    seconds: int = Field(default=30, ge=5, le=47)
    job_id: str = Field(..., pattern=UUID_PATTERN)


class UpscaleRequest(BaseModel):
    image: str = Field(..., max_length=1000)
    anime: bool = False
    job_id: str = Field(..., pattern=UUID_PATTERN)


class VoiceRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1500)
    voice: str = Field(default="ef_dora")
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    job_id: str = Field(..., pattern=UUID_PATTERN)
    lang: LangCode | None = None


class StoryCharacter(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    description: str = Field(default="", max_length=1000)


class OutlineRequest(BaseModel):
    idea: str = Field(..., min_length=10, max_length=4000)
    minutes: int = Field(default=3, ge=1, le=25)
    style: str | None = Field(default=None, max_length=60)
    characters: list[StoryCharacter] = Field(default_factory=list, max_length=12)
    lang: LangCode = "es"


class ChapterOutline(BaseModel):
    title: str = Field(..., max_length=200)
    summary: str = Field(..., max_length=2000)


class ChapterRequest(BaseModel):
    title: str = Field(..., max_length=200)
    logline: str = Field(default="", max_length=2000)
    chapters: list[ChapterOutline] = Field(..., min_length=1, max_length=12)
    index: int = Field(..., ge=0, le=11)
    words: int = Field(default=450, ge=60, le=900)
    style: str | None = Field(default=None, max_length=60)
    characters: list[StoryCharacter] = Field(default_factory=list, max_length=12)
    lang: LangCode = "es"


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(..., max_length=4000)


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(..., min_length=1, max_length=40)
    lang: LangCode | None = None


class EnhanceRequest(BaseModel):
    text: str = Field(..., min_length=3, max_length=2000)
    kind: Literal["video", "anime", "image"] = "video"
    style: str | None = Field(default=None, max_length=60)


ALLOWED_ASPECTS = {"9:16", "16:9", "1:1"}


def _check_aspect(aspect: str) -> None:
    if aspect not in ALLOWED_ASPECTS:
        raise HTTPException(status_code=400, detail="El formato debe ser 9:16, 16:9 o 1:1.")


def _video_payload(req: GenerateRequest) -> dict[str, Any]:
    return {
        "prompt": build_generation_prompt(req.text, req.style, "anime" if req.anime else "video"),
        "aspect_ratio": req.aspect,
        "duration": str(req.duration_sec),
        "resolution": "720p",
        "generate_audio": False,
        "enable_safety_checker": True,
    }


# --- Rutas ------------------------------------------------------------------
@app.get("/")
async def home():
    return {"nombre": "SOMBER AI", "estado": "servidor_activo", "version": VERSION, "beta": True}


@app.get("/health")
async def health():
    return {
        "estado": "activo",
        "servicio": "SOMBER AI",
        "version": VERSION,
        "fal_configurado": bool(FAL_KEY),
        "asistente_configurado": bool(ANTHROPIC_API_KEY),
        "historias": True,
        "creditos_configurados": bool(SUPABASE_SERVICE_KEY),
        "pagos_configurados": bool(STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET and SUPABASE_SERVICE_KEY),
        "rate_limit_por_hora": RATE_LIMIT,
    }


@app.get("/models")
async def models():
    return {
        "modelos": [
            {"id": MODELS["video"], "tipo": "text-to-video", "descripcion": "Vídeo a partir de texto"},
            {"id": MODELS["i2v"], "tipo": "image-to-video", "descripcion": "Anima una imagen"},
            {"id": MODELS["image"], "tipo": "text-to-image", "descripcion": "Imágenes y personajes anime"},
            {"id": LLM_MODEL, "tipo": "chat", "descripcion": "Asistente creativo y mejora de prompts"},
        ]
    }


@app.post("/generate")
async def generate_video(request: GenerateRequest, http_request: Request):
    _check_rate_limit(_client_ip(http_request))
    _check_aspect(request.aspect)
    return await _paid_submit(http_request, request.job_id, "video", _video_payload(request))


@app.post("/image-to-video")
async def image_to_video(request: ImageToVideoRequest, http_request: Request):
    _check_rate_limit(_client_ip(http_request))
    _check_aspect(request.aspect)
    image = request.image.strip()
    if not (image.startswith("https://") or image.startswith("data:image/")):
        raise HTTPException(status_code=400, detail="La imagen debe ser una URL https o un data URI de imagen.")
    if len(image) > MAX_IMAGE_DATA:
        raise HTTPException(status_code=413, detail="La imagen es demasiado grande (máx. ~7 MB).")
    payload = _video_payload(request)
    payload.pop("aspect_ratio", None)  # el formato lo marca la propia imagen
    payload["image_url"] = image
    return await _paid_submit(http_request, request.job_id, "i2v", payload)


def _story_rate_limit(http_request: Request, story: bool, creator: bool = False) -> None:
    if story:
        _check_rate_limit(_client_ip(http_request), "story", STORY_RATE_LIMIT)
    elif creator:
        _check_rate_limit(_client_ip(http_request), "image", IMAGE_RATE_LIMIT)
    else:
        _check_rate_limit(_client_ip(http_request))


def _https_image(url: str) -> str:
    url = url.strip()
    if not url.startswith("https://"):
        raise HTTPException(status_code=400, detail="La imagen debe ser una URL https.")
    return url


def _https_url(url: str) -> str:
    url = url.strip()
    if not url.startswith("https://"):
        raise HTTPException(status_code=400, detail="El archivo debe ser una URL https.")
    return url


@app.post("/image")
async def generate_image(request: ImageRequest, http_request: Request):
    _story_rate_limit(http_request, request.story, request.creator)
    _check_aspect(request.aspect)
    prompt = build_generation_prompt(request.text, request.style, "anime_image" if request.anime else "image")
    refs = [u.strip() for u in request.reference_urls if u.strip()]
    if refs:
        if any(not u.startswith("https://") or len(u) > 1000 for u in refs):
            raise HTTPException(status_code=400, detail="Las fotos de personajes deben ser URLs https.")
        payload: dict[str, Any] = {
            "prompt": prompt,
            "image_urls": refs,
            "aspect_ratio": request.aspect,
            "num_images": 1,
            "output_format": "jpeg",
            "safety_tolerance": "2",
        }
        return await _paid_submit(http_request, request.job_id, "image_ref", payload)
    payload = {
        "prompt": prompt,
        "image_size": IMAGE_SIZES[request.aspect],
        "num_images": request.num_images,
        "enable_safety_checker": True,
    }
    return await _paid_submit(http_request, request.job_id, "image", payload)


@app.post("/image/edit")
async def edit_image(request: ImageEditRequest, http_request: Request):
    """Cambia una imagen con una instrucción («ponle un sombrero», «hazlo de noche»)."""
    _check_rate_limit(_client_ip(http_request), "image", IMAGE_RATE_LIMIT)
    payload = {
        "prompt": request.prompt.strip(),
        "image_url": _https_image(request.image),
        "num_images": 1,
        "output_format": "jpeg",
        "safety_tolerance": "2",
    }
    return await _paid_submit(http_request, request.job_id, "image_edit", payload)


@app.post("/image/remove-background")
async def remove_background(request: BackgroundRequest, http_request: Request):
    """Quita el fondo y devuelve un PNG transparente."""
    _check_rate_limit(_client_ip(http_request), "image", IMAGE_RATE_LIMIT)
    payload = {"image_url": _https_image(request.image), "output_format": "png"}
    return await _paid_submit(http_request, request.job_id, "bg", payload)


@app.post("/captions")
async def auto_captions(request: CaptionsRequest, http_request: Request):
    """Subtítulos automáticos: transcribe el audio con marcas de tiempo."""
    _check_rate_limit(_client_ip(http_request), "image", IMAGE_RATE_LIMIT)
    payload: dict[str, Any] = {"audio_url": _https_url(request.audio), "task": "transcribe", "chunk_level": "segment"}
    if request.lang:
        payload["language"] = request.lang
    return await _paid_submit(http_request, request.job_id, "stt", payload)


@app.post("/music")
async def generate_music(request: MusicRequest, http_request: Request):
    """Música de fondo a partir de una descripción (hasta 47 s)."""
    _check_rate_limit(_client_ip(http_request), "image", IMAGE_RATE_LIMIT)
    payload = {"prompt": request.prompt.strip(), "seconds_total": request.seconds}
    return await _paid_submit(http_request, request.job_id, "music", payload)


@app.post("/image/upscale")
async def upscale_image(request: UpscaleRequest, http_request: Request):
    """Mejorar calidad: dobla la resolución de una imagen."""
    _check_rate_limit(_client_ip(http_request), "image", IMAGE_RATE_LIMIT)
    payload = {
        "image_url": _https_image(request.image),
        "scale": 2,
        "model": "RealESRGAN_x4plus_anime_6B" if request.anime else "RealESRGAN_x4plus",
        "output_format": "png",
    }
    return await _paid_submit(http_request, request.job_id, "upscale", payload)


@app.post("/voice")
async def generate_voice(request: VoiceRequest, http_request: Request):
    """Narración de una escena (texto a voz en español)."""
    _check_rate_limit(_client_ip(http_request), "story", STORY_RATE_LIMIT)
    if request.voice not in TTS_VOICES:
        raise HTTPException(status_code=400, detail="Voz no disponible.")
    kind, model = TTS_VOICES[request.voice]
    if kind == "tts_el":
        # ElevenLabs acepta velocidad 0,7–1,2.
        payload = {"text": request.text.strip(), "voice": request.voice, "speed": max(0.7, min(1.2, request.speed))}
    else:
        payload = {"prompt": request.text.strip(), "voice": request.voice, "speed": request.speed}
    return await _paid_submit(http_request, request.job_id, kind, payload, model)


@app.post("/story/outline")
async def story_outline(request: OutlineRequest, http_request: Request):
    """Divide la idea en capítulos (guion largo, paso 1)."""
    user_id = await _current_user(http_request)
    _check_rate_limit(user_id, "story_llm", STORY_LLM_RATE_LIMIT)
    n = story_chapter_count(request.minutes)
    text = await _llm(
        STORY_OUTLINE_SYSTEM,
        [{"role": "user", "content": outline_user_prompt(request.idea, request.minutes, n, request.style, [c.model_dump() for c in request.characters], request.lang)}],
        max_tokens=4000,
        schema=OUTLINE_SCHEMA,
        timeout=120.0,
    )
    data = parse_json_object(text)
    chapters = [c for c in data.get("chapters", []) if isinstance(c, dict) and c.get("title")][:12]
    if not chapters:
        raise HTTPException(status_code=502, detail="La IA no devolvió capítulos. Inténtalo de nuevo.")
    return {
        "title": str(data.get("title", "Historia"))[:120],
        "logline": str(data.get("logline", ""))[:2000],
        "chapters": [{"title": str(c["title"])[:200], "summary": str(c.get("summary", ""))[:2000]} for c in chapters],
        "words_per_chapter": words_per_chapter(request.minutes, len(chapters)),
    }


@app.post("/story/chapter")
async def story_chapter(request: ChapterRequest, http_request: Request):
    """Escribe las escenas de un capítulo: narración + descripción visual + personajes."""
    user_id = await _current_user(http_request)
    _check_rate_limit(user_id, "story_llm", STORY_LLM_RATE_LIMIT)
    if request.index >= len(request.chapters):
        raise HTTPException(status_code=400, detail="Capítulo fuera de rango.")
    text = await _llm(
        STORY_CHAPTER_SYSTEM,
        [{"role": "user", "content": chapter_user_prompt(
            request.title, request.logline, [c.model_dump() for c in request.chapters], request.index,
            request.words, request.style, [c.model_dump() for c in request.characters], request.lang,
        )}],
        max_tokens=8000,
        schema=CHAPTER_SCHEMA,
        timeout=180.0,
    )
    names = {c.name.strip().lower(): c.name for c in request.characters}
    scenes = []
    for sc in parse_json_object(text).get("scenes", []):
        if not isinstance(sc, dict) or not str(sc.get("narration", "")).strip():
            continue
        chars = [names[n.strip().lower()] for n in sc.get("characters", []) if isinstance(n, str) and n.strip().lower() in names]
        scenes.append({
            "narration": str(sc["narration"]).strip()[:1500],
            "visual": str(sc.get("visual", "")).strip()[:1500],
            "characters": chars,
        })
    if not scenes:
        raise HTTPException(status_code=502, detail="La IA no devolvió escenas. Inténtalo de nuevo.")
    return {"index": request.index, "scenes": scenes[:60]}


@app.get("/jobs/{kind}/{request_id}")
async def job_status(kind: JobKind, request_id: str, http_request: Request, job_id: str | None = None):
    return await _status_with_refund(http_request, kind, request_id, job_id)


@app.get("/generate/{request_id}")
async def get_video_status(request_id: str, http_request: Request, job_id: str | None = None):
    return await _status_with_refund(http_request, "video", request_id, job_id)


@app.post("/chat")
async def chat(request: ChatRequest, http_request: Request):
    _check_rate_limit(_client_ip(http_request), "chat", CHAT_RATE_LIMIT)
    messages = clean_chat_messages([m.model_dump() for m in request.messages])
    if not messages:
        raise HTTPException(status_code=400, detail="Escribe un mensaje.")
    system = ASSISTANT_SYSTEM
    if request.lang:
        name = LANG_NAMES[request.lang]
        system += f" El usuario tiene la app en {name}: responde en {name} salvo que te escriba en otro idioma."
    reply = await _llm(system, messages)
    return {"reply": reply}


@app.post("/enhance")
async def enhance(request: EnhanceRequest, http_request: Request):
    _check_rate_limit(_client_ip(http_request), "chat", CHAT_RATE_LIMIT)
    if ANTHROPIC_API_KEY:
        tipo = {"video": "vídeo", "anime": "vídeo anime", "image": "imagen anime"}[request.kind]
        estilo = f" Estilo elegido: {request.style}." if request.style else ""
        try:
            prompt = await _llm(
                ENHANCER_SYSTEM,
                [{"role": "user", "content": f"Tipo: {tipo}.{estilo}\nIdea: {request.text}"}],
                max_tokens=300,
            )
            return {"prompt": prompt.strip().strip('"'), "fuente": "ia"}
        except HTTPException:
            logger.warning("Fallo el mejorador con IA; se usa el local")
    return {"prompt": local_enhance(request.text, request.kind, request.style), "fuente": "local"}


# --- Paquete IA: avatar que habla, doblaje y clips automáticos --------------
class AvatarRequest(BaseModel):
    image: str = Field(..., max_length=1000)
    text: str = Field(..., min_length=2, max_length=aitools.AVATAR_MAX_CHARS)
    voice: str = Field(default="ef_dora")
    job_id: str = Field(..., pattern=UUID_PATTERN)


class DubRequest(BaseModel):
    video: str = Field(..., max_length=1000)
    target_lang: str = Field(..., pattern=r"^[a-z]{2}$")
    job_id: str = Field(..., pattern=UUID_PATTERN)


class ClipSegment(BaseModel):
    start: float = Field(..., ge=0, le=36000)
    end: float = Field(..., ge=0, le=36000)
    text: str = Field(..., max_length=500)


class ClipsRequest(BaseModel):
    segments: list[ClipSegment] = Field(..., min_length=1, max_length=800)
    count: int = Field(default=3, ge=1, le=5)
    seconds: int = Field(default=30, ge=10, le=90)
    lang: LangCode = "es"


MEDIA_PREFIX = f"{SUPABASE_URL}/storage/v1/object/public/media/"


async def _fal_run(model: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Llamada directa (sin cola) para pasos rápidos, como la voz del avatar."""
    _require_fal()
    try:
        async with httpx.AsyncClient(timeout=90.0) as client:
            r = await client.post(f"https://fal.run/{model}", headers=_fal_headers(), json=payload)
    except httpx.HTTPError:
        raise HTTPException(status_code=502, detail="No se pudo crear la voz del avatar.")
    if r.status_code >= 400:
        logger.error("fal.ai rechazó la voz: %s", r.text[:500])
        raise HTTPException(status_code=502, detail="No se pudo crear la voz del avatar.")
    return r.json()


async def _video_duration(url: str) -> float | None:
    """Duración de un MP4/MOV del bucket 'media' leyendo solo sus cabeceras."""
    async with httpx.AsyncClient(timeout=30.0, follow_redirects=False) as client:
        head = await client.head(url)
        if head.status_code >= 400:
            return None
        size = int(head.headers.get("content-length") or 0)
        if size <= 0:
            return None

        async def read(a: int, b: int) -> bytes:
            r = await client.get(url, headers={"Range": f"bytes={a}-{b}"})
            if r.status_code not in (200, 206):
                return b""
            # Si el servidor ignora el rango devuelve el archivo entero: recortamos.
            return r.content if r.status_code == 206 else r.content[a : b + 1]

        return await aitools.mp4_duration(read, size)


@app.get("/costs")
async def ai_costs():
    return aitools.costs()


@app.post("/avatar")
async def talking_avatar(request: AvatarRequest, http_request: Request):
    """Avatar que habla: una foto dice el texto con la voz elegida."""
    _check_rate_limit(_client_ip(http_request), "image", IMAGE_RATE_LIMIT)
    if request.voice not in TTS_VOICES:
        raise HTTPException(status_code=400, detail="Voz no disponible.")
    image = _https_image(request.image)
    text = request.text.strip()
    if len(text) < 2:
        raise HTTPException(status_code=400, detail="Escribe lo que dirá el avatar.")
    tts_kind, tts_model = TTS_VOICES[request.voice]

    async def with_voice(payload: dict[str, Any]) -> dict[str, Any]:
        if tts_kind == "tts_el":
            voice = await _fal_run(tts_model, {"text": text, "voice": request.voice})
        else:
            voice = await _fal_run(tts_model, {"prompt": text, "voice": request.voice, "speed": 1.0})
        audio = _extract_audio(voice)
        if not audio:
            raise HTTPException(status_code=502, detail="No se pudo crear la voz del avatar.")
        return {**payload, "audio_url": audio}

    payload = {"image_url": image, "prompt": "La persona habla a cámara con naturalidad."}
    return await _paid_submit(
        http_request, request.job_id, "avatar", payload,
        min_credits=aitools.avatar_credits(text), prepare=with_voice,
    )


@app.post("/dub")
async def dub_video(request: DubRequest, http_request: Request):
    """Doblaje: traduce la voz de un vídeo a otro idioma manteniendo el timbre."""
    _check_rate_limit(_client_ip(http_request), "image", IMAGE_RATE_LIMIT)
    if request.target_lang not in aitools.DUB_LANGS:
        raise HTTPException(status_code=400, detail="Idioma no disponible para doblaje.")
    if not request.video.startswith(MEDIA_PREFIX) or ".." in request.video:
        raise HTTPException(status_code=400, detail="Sube el vídeo desde la app para doblarlo.")
    try:
        seconds = await _video_duration(request.video)
    except httpx.HTTPError:
        seconds = None
    if not seconds:
        raise HTTPException(status_code=400, detail="No se pudo leer el vídeo. Usa un MP4 o MOV.")
    if seconds > aitools.DUB_MAX_SEC + 1:
        raise HTTPException(status_code=400, detail="El vídeo es demasiado largo para doblarlo (máximo 2 minutos).")
    payload = {"video_url": request.video, "target_lang": request.target_lang}
    return await _paid_submit(
        http_request, request.job_id, "dub", payload, min_credits=aitools.dub_credits(seconds)
    )


@app.post("/clips/suggest")
async def suggest_clips(request: ClipsRequest, http_request: Request):
    """Clips automáticos: elige los mejores momentos de la transcripción."""
    _check_rate_limit(_client_ip(http_request), "chat", CHAT_RATE_LIMIT)
    segments = [
        {"start": s.start, "end": max(s.end, s.start + 0.3), "text": s.text.strip()}
        for s in sorted(request.segments, key=lambda x: x.start)
        if s.text.strip()
    ]
    if not segments:
        raise HTTPException(status_code=400, detail="No hay texto para elegir clips.")
    if sum(len(s["text"]) for s in segments) > 60000:
        raise HTTPException(status_code=400, detail="La transcripción es demasiado larga.")
    clips: list[dict[str, Any]] = []
    if ANTHROPIC_API_KEY:
        try:
            reply = await _llm(
                aitools.CLIPS_SYSTEM,
                [{"role": "user", "content": aitools.clips_prompt(segments, request.count, request.seconds, LANG_NAMES[request.lang])}],
                max_tokens=1200,
            )
            clips = aitools.parse_clips(reply, segments, request.count, request.seconds)
        except HTTPException:
            logger.warning("Fallo la IA de clips; se usa la elección local")
    fuente = "ia" if clips else "local"
    if not clips:
        clips = aitools.fallback_clips(segments, request.count, request.seconds)
    return {"clips": clips, "fuente": fuente}


# --- Pagos con Stripe ------------------------------------------------------
# Suscripción mensual: cada cuota pagada (también la primera) suma los créditos del plan.
# Claves SECRETAS solo en Render: STRIPE_SECRET_KEY y STRIPE_WEBHOOK_SECRET.
STRIPE_SECRET_KEY = os.getenv("STRIPE_SECRET_KEY")
STRIPE_WEBHOOK_SECRET = os.getenv("STRIPE_WEBHOOK_SECRET")
STRIPE_CURRENCY = os.getenv("STRIPE_CURRENCY", "usd").lower()
STRIPE_API = "https://api.stripe.com/v1"
APP_URL = os.getenv("APP_URL", "https://payple9105-arch.github.io/-SOMBER-AI-STUDIO/")
# plan -> (precio en céntimos al mes, créditos al mes)
PLANS: dict[str, tuple[int, int]] = {"Basico": (499, 100), "Pro": (999, 500), "Ultra": (1999, 1000)}
PlanName = Literal["Basico", "Pro", "Ultra"]


class CheckoutRequest(BaseModel):
    plan: PlanName
    lang: LangCode | None = None


def _require_stripe() -> None:
    if not (STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET and SUPABASE_SERVICE_KEY):
        raise HTTPException(status_code=503, detail="Los pagos todavía no están activados.")


async def _stripe(method: str, path: str, data: dict[str, str] | None = None) -> dict[str, Any]:
    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            r = await client.request(
                method, f"{STRIPE_API}{path}", data=data, headers={"Authorization": f"Bearer {STRIPE_SECRET_KEY}"}
            )
    except httpx.HTTPError:
        logger.exception("No se pudo conectar con Stripe (%s)", path)
        raise HTTPException(status_code=502, detail="No se pudo conectar con el sistema de pago. Inténtalo de nuevo.")
    if r.status_code >= 400:
        logger.error("Stripe %s respondió %s: %s", path, r.status_code, r.text[:500])
        raise HTTPException(status_code=502, detail="El sistema de pago no respondió bien. Inténtalo de nuevo.")
    return r.json()


async def _profile_field(user_id: str, field: str) -> Any:
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            r = await client.get(
                f"{SUPABASE_URL}/rest/v1/profiles",
                params={"id": f"eq.{user_id}", "select": field},
                headers=_service_headers(),
            )
        rows = r.json() if r.status_code == 200 else []
    except (httpx.HTTPError, ValueError):
        logger.exception("No se pudo leer el perfil")
        rows = []
    return rows[0].get(field) if rows else None


def _app_return(query: str) -> str:
    sep = "&" if "?" in APP_URL else "?"
    return f"{APP_URL}{sep}{query}"


@app.post("/billing/checkout")
async def billing_checkout(request: CheckoutRequest, http_request: Request):
    _require_stripe()
    _check_rate_limit(_client_ip(http_request), "billing", 20)
    user_id = await _current_user(http_request)
    price, credits = PLANS[request.plan]
    data = {
        "mode": "subscription",
        "success_url": _app_return("pago=ok"),
        "cancel_url": _app_return("pago=cancelado"),
        "client_reference_id": user_id,
        "allow_promotion_codes": "true",
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": STRIPE_CURRENCY,
        "line_items[0][price_data][unit_amount]": str(price),
        "line_items[0][price_data][recurring][interval]": "month",
        "line_items[0][price_data][product_data][name]": f"SOMBER AI {request.plan} · {credits} créditos al mes",
        "metadata[user_id]": user_id,
        "metadata[plan]": request.plan,
        "subscription_data[metadata][user_id]": user_id,
        "subscription_data[metadata][plan]": request.plan,
    }
    if request.lang:
        data["locale"] = request.lang
    customer = await _profile_field(user_id, "stripe_customer_id")
    if customer:
        data["customer"] = customer
    session = await _stripe("POST", "/checkout/sessions", data)
    if not session.get("url"):
        raise HTTPException(status_code=502, detail="El sistema de pago no respondió bien. Inténtalo de nuevo.")
    return {"url": session["url"]}


@app.post("/billing/portal")
async def billing_portal(http_request: Request):
    """Página de Stripe para cambiar la tarjeta, ver facturas o cancelar."""
    _require_stripe()
    _check_rate_limit(_client_ip(http_request), "billing", 20)
    user_id = await _current_user(http_request)
    customer = await _profile_field(user_id, "stripe_customer_id")
    if not customer:
        raise HTTPException(status_code=404, detail="Todavía no tienes ninguna suscripción.")
    session = await _stripe("POST", "/billing_portal/sessions", {"customer": customer, "return_url": APP_URL})
    return {"url": session.get("url")}


def _verify_stripe_signature(payload: bytes, header: str, secret: str, tolerance: int = 300) -> bool:
    parts: dict[str, list[str]] = defaultdict(list)
    for item in header.split(","):
        key, _, value = item.strip().partition("=")
        parts[key].append(value)
    try:
        ts = int(parts["t"][0])
    except (IndexError, ValueError):
        return False
    if abs(time.time() - ts) > tolerance:
        return False
    expected = hmac.new(secret.encode(), f"{ts}.".encode() + payload, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected, sig) for sig in parts["v1"])


def _invoice_metadata(invoice: dict[str, Any]) -> dict[str, Any]:
    """Los datos de la suscripción vienen en sitios distintos según la versión de la API de Stripe."""
    candidates = [
        ((invoice.get("parent") or {}).get("subscription_details") or {}).get("metadata"),
        (invoice.get("subscription_details") or {}).get("metadata"),
    ]
    for line in ((invoice.get("lines") or {}).get("data") or []):
        candidates.append(line.get("metadata"))
        candidates.append(((line.get("parent") or {}).get("subscription_item_details") or {}).get("metadata"))
    for meta in candidates:
        if meta and meta.get("user_id") and meta.get("plan"):
            return meta
    return {}


def _period_end(invoice: dict[str, Any]) -> str | None:
    for line in ((invoice.get("lines") or {}).get("data") or []):
        end = (line.get("period") or {}).get("end")
        if end:
            return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(int(end)))
    return None


@app.post("/billing/webhook")
async def billing_webhook(http_request: Request):
    if not (STRIPE_WEBHOOK_SECRET and SUPABASE_SERVICE_KEY):
        raise HTTPException(status_code=503, detail="Pagos no activados.")
    payload = await http_request.body()
    if not _verify_stripe_signature(payload, http_request.headers.get("stripe-signature", ""), STRIPE_WEBHOOK_SECRET):
        raise HTTPException(status_code=400, detail="Firma no válida.")
    try:
        event = json.loads(payload)
    except ValueError:
        raise HTTPException(status_code=400, detail="Aviso no válido.")
    kind = event.get("type")
    obj = (event.get("data") or {}).get("object") or {}
    event_id = str(event.get("id") or "")

    if kind == "checkout.session.completed":
        user_id = obj.get("client_reference_id") or (obj.get("metadata") or {}).get("user_id")
        if user_id and obj.get("customer"):
            await _rpc("server_set_stripe_customer", {"p_user_id": user_id, "p_customer": obj["customer"]})
    elif kind in ("invoice.paid", "invoice.payment_succeeded"):
        meta = _invoice_metadata(obj)
        plan = meta.get("plan")
        if plan in PLANS and (obj.get("amount_paid") or 0) > 0:
            # Un mismo pago puede llegar como invoice.paid y como invoice.payment_succeeded:
            # se usa el id de la factura para no sumar los créditos dos veces.
            await _rpc(
                "server_apply_payment",
                {
                    "p_user_id": meta["user_id"],
                    "p_plan": plan,
                    "p_credits": PLANS[plan][1],
                    "p_event_id": f"invoice:{obj.get('id') or event_id}",
                    "p_amount": obj.get("amount_paid"),
                    "p_customer": obj.get("customer"),
                    "p_period_end": _period_end(obj),
                },
            )
        elif not meta:
            logger.warning("Factura %s sin datos de usuario; se ignora", obj.get("id"))
    elif kind == "customer.subscription.deleted":
        user_id = (obj.get("metadata") or {}).get("user_id")
        if user_id:
            await _rpc("server_end_subscription", {"p_user_id": user_id, "p_event_id": event_id})
    return {"recibido": True}


# --- Borrar la cuenta (derecho de supresión, RGPD) ------------------------
USER_BUCKETS = ("characters", "community", "uploads", "media")


async def _delete_user_files(client: httpx.AsyncClient, user_id: str) -> None:
    for bucket in USER_BUCKETS:
        for _ in range(20):  # de 1000 en 1000
            r = await client.post(
                f"{SUPABASE_URL}/storage/v1/object/list/{bucket}",
                headers=_service_headers(),
                json={"prefix": user_id, "limit": 1000, "offset": 0},
            )
            items = r.json() if r.status_code == 200 else []
            names = [f"{user_id}/{i['name']}" for i in items if isinstance(i, dict) and i.get("name")]
            if not names:
                break
            await client.request(
                "DELETE", f"{SUPABASE_URL}/storage/v1/object/{bucket}", headers=_service_headers(), json={"prefixes": names}
            )


@app.delete("/account")
async def delete_account(http_request: Request):
    if not SUPABASE_SERVICE_KEY:
        raise HTTPException(status_code=503, detail="No se puede borrar la cuenta ahora mismo. Escríbenos a soporte.")
    _check_rate_limit(_client_ip(http_request), "billing", 20)
    user_id = await _current_user(http_request)
    customer = await _profile_field(user_id, "stripe_customer_id")
    if customer and STRIPE_SECRET_KEY:
        subs = await _stripe("GET", f"/subscriptions?customer={customer}&status=active&limit=10")
        for sub in subs.get("data") or []:
            await _stripe("DELETE", f"/subscriptions/{sub['id']}")
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            await _delete_user_files(client, user_id)
            r = await client.delete(f"{SUPABASE_URL}/auth/v1/admin/users/{user_id}", headers=_service_headers())
    except httpx.HTTPError:
        logger.exception("No se pudo borrar la cuenta %s", user_id)
        raise HTTPException(status_code=502, detail="No se pudo borrar la cuenta. Inténtalo de nuevo.")
    if r.status_code >= 400:
        logger.error("Supabase no borró la cuenta %s: %s %s", user_id, r.status_code, r.text[:300])
        raise HTTPException(status_code=502, detail="No se pudo borrar la cuenta. Inténtalo de nuevo.")
    return {"borrada": True}
