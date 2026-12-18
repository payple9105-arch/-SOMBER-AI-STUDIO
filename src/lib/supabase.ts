import { createClient, type Session, type User } from "@supabase/supabase-js";

// Proyecto Supabase "somber-ai-studio". Ambos valores son públicos por diseño
// (van en el JS de la web); la seguridad está en RLS (supabase/001_schema.sql).
// Se pueden sobrescribir con VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY.
const DEFAULT_URL = "https://gdamdrgrtcncuwzmqiub.supabase.co";
const DEFAULT_KEY = "sb_publishable_0ODE0mJrtEqhIKqtwLWjXQ_ISMdhq1v";

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || DEFAULT_URL;
const anon = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || DEFAULT_KEY;

export const supabaseConfigured = Boolean(url && anon && !url.includes("TU_PROYECTO"));

export const supabase = supabaseConfigured
  ? createClient(url!, anon!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export type Profile = {
  id: string;
  email: string | null;
  display_name: string | null;
  plan: string;
  credits: number;
  is_creator: boolean;
  stripe_customer_id?: string | null;
  plan_renews_at?: string | null;
};

export type JobRow = {
  id: string;
  prompt: string;
  style: string | null;
  aspect: string | null;
  status: string;
  video_url: string | null;
  provider_request_id: string | null;
  created_at: string;
  kind?: string | null;
  params?: Record<string, unknown>;
  result_urls?: string[];
  favorite?: boolean;
};

/** Token de sesión para llamar a la API de SOMBER (que lo valida en Supabase). */
export async function getAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function fetchProfile(userId: string): Promise<Profile | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from("profiles").select("*").eq("id", userId).maybeSingle();
  if (error) throw error;
  return data as Profile | null;
}

/** Cobra un trabajo propio (una sola vez). Los creadores no pagan. */
export async function chargeJob(jobId: string, amount: number, reason = "generate") {
  if (!supabase) throw new Error("Supabase no configurado");
  const { data, error } = await supabase.rpc("charge_job", {
    p_job_id: jobId,
    p_amount: amount,
    p_reason: reason,
  });
  if (error) throw error;
  return data as Profile;
}

/** Marca el trabajo como fallido y devuelve lo cobrado (una sola vez). */
export async function refundJob(jobId: string, errorMessage?: string) {
  if (!supabase) throw new Error("Supabase no configurado");
  const { data, error } = await supabase.rpc("refund_job", {
    p_job_id: jobId,
    p_error: errorMessage ?? null,
  });
  if (error) throw error;
  return data as Profile;
}

export async function insertJob(input: {
  prompt: string;
  style?: string;
  aspect?: string;
  duration_sec?: number;
  status?: string;
  kind?: string;
  params?: Record<string, unknown>;
}) {
  if (!supabase) throw new Error("Supabase no configurado");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("No autenticado");
  const { data, error } = await supabase
    .from("jobs")
    .insert({
      user_id: user.id,
      prompt: input.prompt,
      style: input.style ?? null,
      aspect: input.aspect ?? "9:16",
      duration_sec: input.duration_sec ?? 5,
      status: input.status ?? "queued",
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.params ? { params: input.params } : {}),
    })
    .select("*")
    .single();
  if (error) throw error;
  return data as JobRow;
}

export async function updateJob(
  id: string,
  patch: Partial<{ status: string; video_url: string | null; error_message: string | null; result_urls: string[]; favorite: boolean; hidden: boolean }>
) {
  if (!supabase) throw new Error("Supabase no configurado");
  const { data, error } = await supabase
    .from("jobs")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("*")
    .single();
  if (error) throw error;
  return data as JobRow;
}

export async function listMyJobs(limit = 20): Promise<JobRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("jobs")
    .select("id,prompt,style,aspect,status,video_url,provider_request_id,created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data || []) as JobRow[];
}

// ── Biblioteca ───────────────────────────────────────────────────────────

/** Lo que no se muestra en la biblioteca: piezas internas de otras herramientas. */
const LIB_HIDDEN_KINDS = "(story_scene,captions)";
export type LibFilter = "all" | "video" | "image" | "audio" | "fav";
const KIND_GROUPS: Record<Exclude<LibFilter, "all" | "fav">, string[]> = {
  video: ["video", "anime", "i2v", "avatar", "dub"],
  image: ["image", "anime_image", "edit", "bg", "upscale"],
  audio: ["voice", "music"],
};

/** Creaciones terminadas del usuario, de la más nueva a la más antigua. */
export async function listLibrary(filter: LibFilter, before?: string, limit = 24): Promise<JobRow[]> {
  if (!supabase) return [];
  let q = supabase
    .from("jobs")
    .select("id,prompt,style,aspect,status,video_url,provider_request_id,created_at,kind,params,result_urls,favorite")
    .eq("hidden", false)
    .not("video_url", "is", null)
    .or(`kind.is.null,kind.not.in.${LIB_HIDDEN_KINDS}`)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (filter === "fav") q = q.eq("favorite", true);
  else if (filter !== "all") q = q.in("kind", KIND_GROUPS[filter]);
  if (before) q = q.lt("created_at", before);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []) as JobRow[];
}

export type { Session, User };

// ── Historias largas ─────────────────────────────────────────────────────

export type Character = {
  id: string;
  name: string;
  description: string;
  photo_url: string | null;
};

export type Story = {
  id: string;
  title: string;
  idea: string;
  minutes: number;
  style: string;
  aspect: "16:9" | "9:16" | "1:1";
  voice: string;
  character_ids: string[];
  outline: Record<string, unknown>;
  updated_at: string;
};

export type Motion = "zoom_in" | "zoom_out" | "pan_left" | "pan_right" | "still";

export type Scene = {
  id: string;
  story_id: string;
  idx: number;
  chapter: number;
  narration: string;
  visual: string;
  character_ids: string[];
  motion: Motion;
  image_url: string | null;
  audio_url: string | null;
  video_url: string | null;
  duration_sec: number | null;
};

function db() {
  if (!supabase) throw new Error("Supabase no configurado");
  return supabase;
}

export async function listCharacters(): Promise<Character[]> {
  const { data, error } = await db().from("characters").select("id,name,description,photo_url").order("created_at");
  if (error) throw error;
  return (data || []) as Character[];
}

export async function saveCharacter(c: { id?: string; name: string; description: string; photo_url: string | null }) {
  const row = { name: c.name, description: c.description, photo_url: c.photo_url, updated_at: new Date().toISOString() };
  const q = c.id ? db().from("characters").update(row).eq("id", c.id) : db().from("characters").insert(row);
  const { data, error } = await q.select("id,name,description,photo_url").single();
  if (error) throw error;
  return data as Character;
}

export async function deleteCharacter(id: string) {
  const { error } = await db().from("characters").delete().eq("id", id);
  if (error) throw error;
}

/** Sube la foto de un personaje a Storage (carpeta del usuario) y devuelve su URL pública. */
export async function uploadCharacterPhoto(file: Blob, ext: string): Promise<string> {
  const { data: { user } } = await db().auth.getUser();
  if (!user) throw new Error("No autenticado");
  const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
  const { error } = await db().storage.from("characters").upload(path, file, { contentType: file.type || "image/jpeg" });
  if (error) throw error;
  return db().storage.from("characters").getPublicUrl(path).data.publicUrl;
}

const STORY_COLS = "id,title,idea,minutes,style,aspect,voice,character_ids,outline,updated_at";
const SCENE_COLS = "id,story_id,idx,chapter,narration,visual,character_ids,motion,image_url,audio_url,video_url,duration_sec";

export async function listStories(): Promise<Story[]> {
  const { data, error } = await db().from("stories").select(STORY_COLS).order("updated_at", { ascending: false }).limit(50);
  if (error) throw error;
  return (data || []) as Story[];
}

export async function createStory(s: Partial<Omit<Story, "id" | "updated_at">>): Promise<Story> {
  const { data, error } = await db().from("stories").insert(s).select(STORY_COLS).single();
  if (error) throw error;
  return data as Story;
}

export async function updateStory(id: string, patch: Partial<Omit<Story, "id" | "updated_at">>): Promise<Story> {
  const { data, error } = await db().from("stories")
    .update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).select(STORY_COLS).single();
  if (error) throw error;
  return data as Story;
}

export async function deleteStory(id: string) {
  const { error } = await db().from("stories").delete().eq("id", id);
  if (error) throw error;
}

export async function listScenes(storyId: string): Promise<Scene[]> {
  const { data, error } = await db().from("story_scenes").select(SCENE_COLS).eq("story_id", storyId).order("idx");
  if (error) throw error;
  return (data || []) as Scene[];
}

/** Sustituye todas las escenas de la historia (al escribir o pegar un guion nuevo). */
export async function replaceScenes(
  storyId: string,
  scenes: { narration: string; visual: string; chapter: number; character_ids: string[] }[],
): Promise<Scene[]> {
  const del = await db().from("story_scenes").delete().eq("story_id", storyId);
  if (del.error) throw del.error;
  const motions: Motion[] = ["zoom_in", "pan_right", "zoom_out", "pan_left"];
  const rows = scenes.map((s, i) => ({ ...s, story_id: storyId, idx: i, motion: motions[i % motions.length] }));
  const out: Scene[] = [];
  for (let i = 0; i < rows.length; i += 100) {
    const { data, error } = await db().from("story_scenes").insert(rows.slice(i, i + 100)).select(SCENE_COLS);
    if (error) throw error;
    out.push(...((data || []) as Scene[]));
  }
  return out.sort((a, b) => a.idx - b.idx);
}

export async function updateScene(
  id: string,
  patch: Partial<Pick<Scene, "narration" | "visual" | "character_ids" | "motion" | "image_url" | "audio_url" | "video_url" | "duration_sec">>,
): Promise<Scene> {
  const { data, error } = await db().from("story_scenes")
    .update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).select(SCENE_COLS).single();
  if (error) throw error;
  return data as Scene;
}
