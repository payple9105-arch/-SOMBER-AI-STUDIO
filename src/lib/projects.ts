// Proyectos del editor en la nube (Supabase): guardar, abrir, listar y borrar.
// Los archivos importados del dispositivo (blob:) se suben al bucket "media" al guardar.
import { supabase } from "./supabase";
import type { Project } from "../editor/model";

export type CloudProject = { id: string; name: string; cover: string | null; updated_at: string };

const uid = () => (crypto.randomUUID?.() ?? String(Math.random()).slice(2));

function extFor(type: string, name: string): string {
  const fromName = /\.([a-z0-9]{2,5})$/i.exec(name)?.[1];
  if (fromName) return fromName.toLowerCase();
  const sub = type.split("/")[1] || "bin";
  return sub === "quicktime" ? "mov" : sub === "mpeg" ? "mp3" : sub.split(";")[0];
}

async function userId(): Promise<string> {
  if (!supabase) throw new Error("err.unavailable");
  const id = (await supabase.auth.getSession()).data.session?.user.id;
  if (!id) throw new Error("err.login");
  return id;
}

/** Sube un archivo a un bucket propio del usuario y devuelve su enlace público. */
export async function uploadToBucket(bucket: "media" | "uploads", blob: Blob, name = ""): Promise<string> {
  if (!supabase) throw new Error("err.unavailable");
  const me = await userId();
  const path = `${me}/${uid()}.${extFor(blob.type, name)}`;
  const { error } = await supabase.storage.from(bucket).upload(path, blob, { contentType: blob.type || undefined });
  if (error) throw error;
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

/** Sube a la nube los archivos locales (blob:) del proyecto y devuelve el proyecto con enlaces https. */
export async function uploadLocalMedia(p: Project, onProgress?: (done: number, total: number) => void): Promise<Project> {
  if (!supabase) throw new Error("err.unavailable");
  const me = await userId();
  const names = new Map<string, string>();
  for (const c of p.clips) names.set(c.src, c.name);
  for (const a of p.audios) names.set(a.src, a.name);
  for (const o of p.overlays || []) if (o.kind === "video" || o.kind === "image") names.set(o.content, o.name);
  const local = [...names.keys()].filter((s) => s.startsWith("blob:"));
  const done = new Map<string, string>();
  let n = 0;
  onProgress?.(0, local.length);
  for (const src of local) {
    const blob = await (await fetch(src)).blob();
    const path = `${me}/${uid()}.${extFor(blob.type, names.get(src) || "")}`;
    const { error } = await supabase.storage.from("media").upload(path, blob, { contentType: blob.type || undefined });
    if (error) throw error;
    done.set(src, supabase.storage.from("media").getPublicUrl(path).data.publicUrl);
    onProgress?.(++n, local.length);
  }
  const swap = (s: string) => done.get(s) ?? s;
  return {
    ...p, clips: p.clips.map((c) => ({ ...c, src: swap(c.src) })), audios: p.audios.map((a) => ({ ...a, src: swap(a.src) })),
    overlays: (p.overlays || []).map((o) => (o.kind === "video" || o.kind === "image" ? { ...o, content: swap(o.content) } : o)),
  };
}

export async function saveProject(id: string | null, name: string, p: Project): Promise<string> {
  if (!supabase) throw new Error("err.unavailable");
  await userId();
  const cover = p.clips.find((c) => c.kind === "image")?.src ?? null;
  const row = { name: name.trim().slice(0, 80) || "Proyecto", data: p, cover };
  if (id) {
    const { data, error } = await supabase.from("editor_projects").update(row).eq("id", id).select("id").maybeSingle();
    if (error) throw error;
    if (data) return data.id as string;
  }
  const { data, error } = await supabase.from("editor_projects").insert(row).select("id").single();
  if (error) throw error;
  return data.id as string;
}

export async function listProjects(): Promise<CloudProject[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from("editor_projects").select("id,name,cover,updated_at").order("updated_at", { ascending: false }).limit(50);
  if (error) throw error;
  return (data || []) as CloudProject[];
}

export async function openProject(id: string): Promise<{ name: string; data: Project }> {
  if (!supabase) throw new Error("err.unavailable");
  const { data, error } = await supabase.from("editor_projects").select("name,data").eq("id", id).single();
  if (error) throw error;
  return data as { name: string; data: Project };
}

export async function deleteProject(id: string): Promise<void> {
  if (!supabase) throw new Error("err.unavailable");
  const { error } = await supabase.from("editor_projects").delete().eq("id", id);
  if (error) throw error;
}
