// Comunidad (plantillas y bocetos), recompensas y retos. Toda la lógica de créditos
// vive en funciones de Supabase (004_community.sql); aquí solo se llaman.
import { supabase, type Profile } from "./supabase";

export type TemplateKind = "image" | "video" | "anime" | "sketch";

export type Template = {
  id: string;
  user_id: string;
  author_name: string;
  title: string;
  description: string;
  kind: TemplateKind;
  prompt: string;
  style: string | null;
  aspect: "1:1" | "9:16" | "16:9";
  preview_url: string;
  reference_url: string | null;
  tags: string[];
  status: "published" | "hidden";
  uses_count: number;
  likes_count: number;
  created_at: string;
};

export type Rewards = {
  daily_claimed: boolean;
  streak: number;
  first_creation_claimed: boolean;
  real_jobs_total: number;
  weekly_claimed: boolean;
  real_jobs_week: number;
  first_template_claimed: boolean;
  templates_published: number;
  earned_total: number;
};

export type Challenge = { id: string; title: string; theme: string; starts_at: string; ends_at: string; prizes: number[]; resolved: boolean };
export type Entry = { id: string; challenge_id: string; user_id: string; author_name: string; media_url: string; caption: string; votes_count: number; created_at: string };

const TPL_COLS = "id,user_id,author_name,title,description,kind,prompt,style,aspect,preview_url,reference_url,tags,status,uses_count,likes_count,created_at";

function db() {
  if (!supabase) throw new Error("Supabase no configurado");
  return supabase;
}

/** Huecos {así} que el usuario rellena al usar una plantilla. */
export function placeholders(prompt: string): string[] {
  return [...new Set([...prompt.matchAll(/\{([^{}]{1,30})\}/g)].map((m) => m[1].trim()).filter(Boolean))];
}

export function fillPrompt(prompt: string, values: Record<string, string>): string {
  return prompt.replace(/\{([^{}]{1,30})\}/g, (all, k: string) => values[k.trim()]?.trim() || k.trim());
}

export async function listTemplates(opts: { sort: "popular" | "new"; kind?: TemplateKind | ""; search?: string; mine?: boolean }): Promise<Template[]> {
  let q = db().from("templates").select(TPL_COLS);
  if (opts.mine) {
    const user = (await db().auth.getSession()).data.session?.user;
    if (!user) return [];
    q = q.eq("user_id", user.id);
  } else {
    q = q.eq("status", "published");
  }
  if (opts.kind) q = q.eq("kind", opts.kind);
  const s = opts.search?.trim().replace(/[%,()]/g, " ");
  if (s) q = q.or(`title.ilike.%${s}%,description.ilike.%${s}%`);
  q = opts.sort === "popular"
    ? q.order("uses_count", { ascending: false }).order("likes_count", { ascending: false }).order("created_at", { ascending: false })
    : q.order("created_at", { ascending: false });
  const { data, error } = await q.limit(60);
  if (error) throw error;
  return (data || []) as Template[];
}

export async function myLikedIds(): Promise<Set<string>> {
  const { data, error } = await db().from("template_likes").select("template_id");
  if (error) throw error;
  return new Set((data || []).map((r: { template_id: string }) => r.template_id));
}

export async function publishTemplate(t: Pick<Template, "title" | "description" | "kind" | "prompt" | "style" | "aspect" | "preview_url" | "reference_url" | "tags">): Promise<Template> {
  const { data, error } = await db().from("templates").insert(t).select(TPL_COLS).single();
  if (error) throw error;
  return data as Template;
}

export async function setTemplateStatus(id: string, status: "published" | "hidden") {
  const { error } = await db().from("templates").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

export async function deleteTemplate(id: string) {
  const { error } = await db().from("templates").delete().eq("id", id);
  if (error) throw error;
}

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db().rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const toggleLike = (id: string) => rpc<number>("toggle_template_like", { p_template: id });
export const recordTemplateUse = (id: string) => rpc<number>("use_template", { p_template: id });
export const moderateTemplate = (id: string, status: "published" | "hidden") => rpc<void>("moderate_template", { p_template: id, p_status: status });
export const myRewards = () => rpc<Rewards>("my_rewards");
export const claimReward = (reward: "daily" | "first_creation" | "weekly_creator" | "first_template") => rpc<Profile>("claim_reward", { p_reward: reward });

/** Sube una imagen (muestra o boceto) a Storage, en la carpeta del usuario. */
export async function uploadCommunityImage(file: Blob): Promise<string> {
  const user = (await db().auth.getSession()).data.session?.user;
  if (!user) throw new Error("No autenticado");
  const path = `${user.id}/${crypto.randomUUID()}.jpg`;
  const { error } = await db().storage.from("community").upload(path, file, { contentType: file.type || "image/jpeg" });
  if (error) throw error;
  return db().storage.from("community").getPublicUrl(path).data.publicUrl;
}

/** Reto abierto ahora (o el último si no hay ninguno abierto). */
export async function currentChallenge(): Promise<Challenge | null> {
  const { data, error } = await db().from("challenges").select("*").order("ends_at", { ascending: false }).limit(1);
  if (error) throw error;
  return ((data || [])[0] as Challenge) || null;
}

export async function listEntries(challengeId: string): Promise<Entry[]> {
  const { data, error } = await db().from("challenge_entries").select("*").eq("challenge_id", challengeId)
    .order("votes_count", { ascending: false }).order("created_at").limit(100);
  if (error) throw error;
  return (data || []) as Entry[];
}

export async function myVotes(): Promise<Set<string>> {
  const { data, error } = await db().from("challenge_votes").select("entry_id");
  if (error) throw error;
  return new Set((data || []).map((r: { entry_id: string }) => r.entry_id));
}

export const submitEntry = (challenge: string, media: string, caption: string) =>
  rpc<Entry>("submit_challenge_entry", { p_challenge: challenge, p_media: media, p_caption: caption });
export const toggleVote = (entry: string) => rpc<number>("toggle_challenge_vote", { p_entry: entry });
export const createChallenge = (title: string, theme: string, days: number) => rpc<Challenge>("create_challenge", { p_title: title, p_theme: theme, p_days: days });
export const resolveChallenge = (id: string) => rpc<{ place: number; author: string; votes: number; credits: number }[]>("resolve_challenge", { p_challenge: id });
export const removeEntry = (id: string) => rpc<void>("remove_challenge_entry", { p_entry: id });

/** Imagen local → JPG de 1280 px como máximo (para subir muestras y bocetos). */
export async function shrinkImage(file: File, max = 1280): Promise<Blob> {
  const img = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("err.readImage"))), "image/jpeg", 0.9));
}

/** Imágenes creadas en «Crear imagen» (historial del dispositivo) para elegir como muestra. */
export function myRecentImages(): { url: string; prompt: string }[] {
  try {
    const list = JSON.parse(localStorage.getItem("somber-image-history") || "[]") as { urls: string[]; prompt: string }[];
    return list.flatMap((c) => c.urls.map((url) => ({ url, prompt: c.prompt }))).slice(0, 24);
  } catch { return []; }
}
