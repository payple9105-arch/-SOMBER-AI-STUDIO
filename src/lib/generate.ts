// Generación de pago de una pieza (imagen, voz o vídeo) con el flujo de créditos:
// crear trabajo → cobrarlo → pedirlo a la API → consultar hasta que termine.
// Si algo falla, el crédito vuelve (la API devuelve los trabajos que ya reclamó).
import { chargeJob, getAccessToken, insertJob, refundJob, type Profile } from "./supabase";

export const API_URL = "https://somber-ai-studio-api.onrender.com";

export type PaidKind = "image" | "voice" | "i2v";
type FalKind = "image" | "image_ref" | "tts" | "i2v";

export type PaidResult = { url: string; profile?: Profile };

const ENDPOINT: Record<PaidKind, string> = { image: "/image", voice: "/voice", i2v: "/image-to-video" };
const REASON: Record<PaidKind, string> = { image: "story_image", voice: "story_voice", i2v: "story_video" };

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function apiDetail(r: Response): Promise<string> {
  try {
    const d = await r.json();
    const det = d?.detail;
    return typeof det === "string" ? det : det?.mensaje || `El servidor respondió ${r.status}.`;
  } catch {
    return `El servidor respondió ${r.status}.`;
  }
}

export async function apiPost<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const r = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await authHeaders()) },
    body: JSON.stringify(body),
    signal,
  });
  if (!r.ok) throw new Error(await apiDetail(r));
  return (await r.json()) as T;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("Cancelado", "AbortError")); }, { once: true });
  });

/**
 * Genera una pieza pagando 1 crédito. `body` es el cuerpo del endpoint sin job_id.
 * Devuelve la URL del resultado (imagen, audio o vídeo).
 */
export async function paidGenerate(
  kind: PaidKind,
  body: Record<string, unknown>,
  label: string,
  signal?: AbortSignal,
): Promise<PaidResult> {
  const job = await insertJob({ prompt: label.slice(0, 500) || kind, status: "queued", duration_sec: 0 });
  let profile: Profile | undefined;
  try {
    profile = await chargeJob(job.id, 1, REASON[kind]);
  } catch (e) {
    try { await refundJob(job.id, e instanceof Error ? e.message : "error"); } catch { /* nada que devolver */ }
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(msg.includes("insuficientes") ? "No te quedan créditos." : msg);
  }
  try {
    const start = await apiPost<{ request_id?: string; tipo?: FalKind }>(ENDPOINT[kind], { ...body, job_id: job.id }, signal);
    if (!start.request_id) throw new Error("La API no devolvió un identificador.");
    const falKind: FalKind = start.tipo || (kind === "voice" ? "tts" : kind);
    for (let i = 0; i < 180; i++) {
      await sleep(i < 3 ? 2000 : 4000, signal);
      const r = await fetch(
        `${API_URL}/jobs/${falKind}/${encodeURIComponent(start.request_id)}?job_id=${encodeURIComponent(job.id)}`,
        { headers: await authHeaders(), signal },
      );
      if (!r.ok) continue;
      const d = await r.json();
      const url: string | null = d.audio_url || d.video_url || d.image_url || null;
      const status = String(d.estado || "").toUpperCase();
      if (url) return { url, profile };
      if (["FAILED", "CANCELLED", "ERROR"].includes(status)) throw new Error(d.mensaje || "La generación falló.");
    }
    throw new Error("La generación tardó demasiado.");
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
