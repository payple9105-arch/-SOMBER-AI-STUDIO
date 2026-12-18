// Escaparate de la portada: vídeos reales creados con la app (tabla showcase_items, 010_showcase.sql).
// Cualquiera puede verlos; solo una cuenta de creador puede añadirlos o quitarlos.
import { supabase } from "./supabase";
import { uploadToBucket } from "./projects";
import type { Key } from "../i18n/es";

export type ShowcaseItem = {
  id: string; video_url: string; poster_url: string | null; prompt: string;
  mode: "video" | "image" | "story"; slot: string | null; position: number; published: boolean; job_id: string | null;
};

/** Los vídeos de muestra que se crean con un toque desde el panel. Texto para la IA en inglés
 *  (da mejores resultados); el que ve la gente está traducido en real.<slot>. */
export const CURATED: readonly { slot: string; caption: Key; prompt: string; style: string; anime?: boolean }[] = [
  { slot: "s1", caption: "real.s1", style: "Cyberpunk", prompt: "A rider on a motorbike speeds through a neon-lit cyberpunk city at night in heavy rain, reflections on wet asphalt, tracking shot, cinematic lighting" },
  { slot: "s2", caption: "real.s2", style: "Anime", anime: true, prompt: "Anime hero with spiky dark hair powering up, blue lightning swirling around his body, debris floating, dramatic low angle, epic shonen style" },
  { slot: "s3", caption: "real.s3", style: "Cinemático", prompt: "Slow aerial drone shot over a white Mediterranean village on a cliff at golden sunset, calm turquoise sea, warm light" },
  { slot: "s4", caption: "real.s4", style: "Cinemático", prompt: "An astronaut walks slowly through a field of glowing bioluminescent flowers on an alien planet, two moons in a purple sky, wide cinematic shot" },
  { slot: "s5", caption: "real.s5", style: "Documental", prompt: "Macro slow motion shot of a hummingbird hovering and drinking from a bright red flower, wings blurred, soft bokeh background, nature documentary" },
  { slot: "s6", caption: "real.s6", style: "Cinemático", prompt: "A giant whale swims gracefully through the clouds above a modern city at dawn, soft pink light, people on rooftops looking up, magical realism" },
  { slot: "s7", caption: "real.s7", style: "Anime", anime: true, prompt: "Hand-drawn anime girl rides a bicycle down a sunny hill towards the sea, summer clouds, wind in her hair, gentle watercolor anime style" },
  { slot: "s8", caption: "real.s8", style: "Noir", prompt: "Film noir detective in a trench coat and hat stands under a flickering streetlamp in the rain at night, black and white, smoke and shadows" },
  { slot: "s9", caption: "real.s9", style: "Documental", prompt: "A chef flambés a pan in a busy restaurant kitchen, tall flames, warm light, steam, close-up, documentary style" },
  { slot: "s10", caption: "real.s10", style: "Cinemático", prompt: "A surfer rides inside a huge turquoise wave barrel in slow motion, water spray glittering in the sun, cinematic" },
  { slot: "s11", caption: "real.s11", style: "Documental", prompt: "A red fox runs through a snowy forest at golden hour, snow flying from its paws, tracking shot, nature documentary" },
  { slot: "s12", caption: "real.s12", style: "Cinemático", prompt: "Camera slowly pushes in towards an ancient stone temple hidden in a misty jungle, god rays through the trees, birds flying, epic adventure" },
];
export const CAPTION: Record<string, Key> = Object.fromEntries(CURATED.map((c) => [c.slot, c.caption]));

const COLS = "id,video_url,poster_url,prompt,mode,slot,position,published,job_id";

let cache: Promise<ShowcaseItem[]> | null = null;
/** Lo publicado, en orden. Se pide una sola vez por visita (lo usan la portada y Explorar). */
export function listShowcase(fresh = false): Promise<ShowcaseItem[]> {
  if (!supabase) return Promise.resolve([]);
  if (!cache || fresh) {
    const db = supabase;
    cache = (async () => {
      const { data, error } = await db.from("showcase_items").select(COLS)
        .order("position", { ascending: true }).order("created_at", { ascending: false }).limit(40);
      if (error) throw error;
      return (data || []) as ShowcaseItem[];
    })().catch(() => []);
  }
  return cache;
}

export async function setShowcasePublished(id: string, published: boolean) {
  if (!supabase) return;
  const { error } = await supabase.from("showcase_items").update({ published }).eq("id", id);
  if (error) throw error;
  cache = null;
}

export async function removeShowcase(id: string) {
  if (!supabase) return;
  const { error } = await supabase.from("showcase_items").delete().eq("id", id);
  if (error) throw error;
  cache = null;
}

export type CuratedJob = { id: string; slot: string; status: string; video_url: string | null; created_at: string };
/** Mis trabajos lanzados desde el panel (llevan params.showcase = slot). */
export async function curatedJobs(): Promise<CuratedJob[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from("jobs").select("id,status,video_url,created_at,params")
    .not("params->>showcase", "is", null).order("created_at", { ascending: false }).limit(60);
  if (error) throw error;
  return (data || []).map((r: { id: string; status: string; video_url: string | null; created_at: string; params: { showcase?: string } }) =>
    ({ id: r.id, slot: r.params?.showcase || "", status: r.status, video_url: r.video_url, created_at: r.created_at }));
}

/** Primer fotograma (a 0,8 s) como JPEG, para que la tarjeta no salga negra mientras carga. */
async function posterFrom(blob: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(blob);
  try {
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
    await new Promise<void>((ok, ko) => { v.onloadeddata = () => ok(); v.onerror = () => ko(new Error("video")); });
    v.currentTime = Math.min(0.8, (v.duration || 1) / 2);
    await new Promise<void>((ok) => { v.onseeked = () => ok(); });
    const w = Math.min(960, v.videoWidth || 960), h = Math.round(w * (v.videoHeight / v.videoWidth || 9 / 16));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d")!.drawImage(v, 0, 0, w, h);
    return await new Promise((ok) => c.toBlob((b) => ok(b), "image/jpeg", 0.82));
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}

/** Copia el vídeo a nuestro almacenamiento (los enlaces de la IA caducan) y lo pone en la portada. */
export async function publishShowcase(input: { url: string; prompt: string; slot?: string; jobId?: string; position?: number }) {
  if (!supabase) throw new Error("err.unavailable");
  let video_url = input.url, poster_url: string | null = null;
  try {
    const r = await fetch(input.url);
    if (!r.ok) throw new Error(String(r.status));
    const blob = await r.blob();
    video_url = await uploadToBucket("media", blob.type ? blob : new Blob([blob], { type: "video/mp4" }), "showcase.mp4");
    const poster = await posterFrom(blob);
    if (poster) poster_url = await uploadToBucket("media", poster, "poster.jpg");
  } catch { /* si no se puede copiar, se usa el enlace original */ }
  const { error } = await supabase.from("showcase_items").insert({
    video_url, poster_url, prompt: input.prompt.slice(0, 500), mode: "video",
    slot: input.slot ?? null, job_id: input.jobId ?? null, position: input.position ?? 100,
  });
  if (error && !String(error.message).includes("duplicate")) throw error;
  cache = null;
}
