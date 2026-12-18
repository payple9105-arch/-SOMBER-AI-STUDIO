import { friendlyError, type T } from "../i18n";
import type { Key } from "../i18n/es";
import { ApiError } from "../lib/generate";

// Mensajes de las funciones de Supabase (en español) → texto en el idioma del usuario.
const KNOWN: [RegExp, Key][] = [
  [/Ya reclamado/i, "act.err.claimed"],
  [/Mision no completada/i, "act.err.notDone"],
  [/no está abierto/i, "act.err.closed"],
  [/votarte a ti mismo/i, "act.err.selfVote"],
  [/Solo la cuenta creadora/i, "act.err.onlyCreator"],
  [/No autenticado/i, "err.login"],
  [/no encontrad/i, "act.err.notFound"],
  [/Imagen no válida|https/i, "act.err.badImage"],
  [/projects_limit/i, "ed.err.limit"],
  [/no cubre el precio/i, "ai.err.price"],
  [/demasiado largo para doblarlo/i, "ai.dubTooLong"],
  [/Usa un MP4 o MOV/i, "ai.dubFormat"],
  [/voz del avatar/i, "ai.err.voice"],
  [/exceeded the maximum allowed size|Payload too large|413/i, "ed.err.tooBig"],
  [/mime type .* is not supported/i, "ed.badFile"],
  [/violates check constraint|value too long/i, "act.err.invalid"],
];

export function communityError(t: T, e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/^(err|view)\.[\w.]+$/.test(msg)) return t(msg as Key, { status: "" });
  for (const [re, key] of KNOWN) if (re.test(msg)) return t(key);
  return friendlyError(t, e instanceof ApiError ? e.status : null, msg);
}
