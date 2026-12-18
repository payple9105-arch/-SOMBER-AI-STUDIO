// Generación de pago de una pieza (imagen, voz o vídeo) con el flujo de créditos:
// crear trabajo → cobrarlo → pedirlo a la API → consultar hasta que termine.
// Si algo falla, el crédito vuelve (la API devuelve los trabajos que ya reclamó).
import { chargeJob, getAccessToken, insertJob, refundJob, type Profile } from "./supabase";

export const API_URL = "https://somber-ai-studio-api.onrender.com";

export type PaidKind = "image" | "voice" | "i2v" | "edit" | "bg" | "captions" | "music" | "upscale" | "avatar" | "dub";
type FalKind = "image" | "image_ref" | "tts" | "tts_el" | "i2v" | "image_edit" | "bg" | "stt" | "music" | "upscale" | "avatar" | "dub";
export type Caption = { start: number; end: number; text: string };

export type PaidResult = { url: string; urls: string[]; profile?: Profile; captions?: Caption[]; text?: string };

/** Error de la API con su código HTTP; `message` es una clave de traducción (err.*) o el texto del servidor. */
export class ApiError extends Error {
  constructor(message: string, public status: number | null = null) { super(message); }
}

const ENDPOINT: Record<PaidKind, string> = {
  image: "/image", voice: "/voice", i2v: "/image-to-video", edit: "/image/edit", bg: "/image/remove-background",
  captions: "/captions", music: "/music", upscale: "/image/upscale", avatar: "/avatar", dub: "/dub",
};
const REASON: Record<PaidKind, string> = {
  image: "image", voice: "voice", i2v: "image_to_video", edit: "image_edit", bg: "remove_background",
  captions: "captions", music: "music", upscale: "upscale", avatar: "avatar", dub: "dub",
};
const DEFAULT_FAL: Record<PaidKind, FalKind> = {
  image: "image", voice: "tts", i2v: "i2v", edit: "image_edit", bg: "bg", captions: "stt", music: "music", upscale: "upscale", avatar: "avatar", dub: "dub",
};

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function apiDetail(r: Response): Promise<string> {
  try {
    const d = await r.json();
    const det = d?.detail;
    return typeof det === "string" ? det : det?.mensaje || "err.server";
  } catch {
    return "err.server";
  }
}

export async function apiPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const r = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await authHeaders()) },
    body: JSON.stringify(body),
    signal,
  });
  if (!r.ok) throw new ApiError(await apiDetail(r), r.status);
  return (await r.json()) as T;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("Cancelado", "AbortError")); }, { once: true });
  });

/**
 * Genera una pieza pagando `amount` créditos (1 por defecto; el servidor comprueba el precio de lo caro). `body` es el cuerpo del endpoint sin job_id.
 * Devuelve la URL del resultado (imagen, audio o vídeo).
 */
export async function paidGenerate(
  kind: PaidKind,
  body: Record<string, unknown>,
  label: string,
  signal?: AbortSignal,
  amount = 1,
): Promise<PaidResult> {
  const job = await insertJob({ prompt: label.slice(0, 500) || kind, status: "queued", duration_sec: 0 });
  let profile: Profile | undefined;
  try {
    profile = await chargeJob(job.id, Math.max(1, Math.round(amount)), REASON[kind]);
  } catch (e) {
    try { await refundJob(job.id, e instanceof Error ? e.message : "error"); } catch { /* nada que devolver */ }
    const msg = e instanceof Error ? e.message : String(e);
    throw new ApiError(msg.includes("insuficientes") ? "err.noCredits" : msg);
  }
  try {
    const start = await apiPost<{ request_id?: string; tipo?: FalKind }>(ENDPOINT[kind], { ...body, job_id: job.id }, signal);
    if (!start.request_id) throw new ApiError("err.failed");
    const falKind: FalKind = start.tipo || DEFAULT_FAL[kind];
    // El avatar y el doblaje pueden tardar varios minutos.
    const rounds = kind === "avatar" || kind === "dub" ? 450 : 180;
    for (let i = 0; i < rounds; i++) {
      await sleep(i < 3 ? 2000 : 4000, signal);
      const r = await fetch(
        `${API_URL}/jobs/${falKind}/${encodeURIComponent(start.request_id)}?job_id=${encodeURIComponent(job.id)}`,
        { headers: await authHeaders(), signal },
      );
      if (!r.ok) continue;
      const d = await r.json();
      const url: string | null = d.audio_url || d.video_url || d.image_url || null;
      const status = String(d.estado || "").toUpperCase();
      const urls: string[] = Array.isArray(d.image_urls) && d.image_urls.length ? d.image_urls : url ? [url] : [];
      if (url) return { url, urls, profile };
      if (Array.isArray(d.captions)) return { url: "", urls: [], profile, captions: d.captions as Caption[], text: String(d.text || "") };
      if (["FAILED", "CANCELLED", "ERROR"].includes(status)) throw new ApiError("err.failed");
    }
    throw new ApiError("err.timeout");
  } catch (e) {
    // Si la API no llegó a reclamar el trabajo, esto devuelve el crédito; si lo reclamó,
    // el propio servidor lo devuelve al confirmar el fallo y esto no hace nada.
    try { profile = await refundJob(job.id, e instanceof Error ? e.message : "error"); } catch { /* ignorar */ }
    throw e;
  }
}

/** Ejecuta tareas con N a la vez (para generar decenas de escenas sin saturar). */
export async function runPool<T>(items: T[], size: number, worker: (item: T) => Promise<void>, signal?: AbortSignal) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length && !signal?.aborted) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(lanes);
}
