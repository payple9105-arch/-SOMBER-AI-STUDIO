// Cola de creaciones: todo lo que se está generando, visible desde cualquier pantalla.
// Se guarda en el navegador para seguir esperando aunque se recargue la página.
import { useSyncExternalStore } from "react";

export type QTask = {
  id: string; // id del trabajo en Supabase
  kind: string; // video, anime, i2v, image, voice, music, avatar, dub…
  label: string;
  status: "running" | "done" | "failed";
  startedAt: number;
  url?: string;
  error?: string;
  // Para reanudar la espera tras recargar:
  falKind?: string;
  rid?: string;
};

const KEY = "somber-queue";
const MAX_AGE = 45 * 60 * 1000;
export const MAX_RUNNING = 3;

function load(): QTask[] {
  try {
    const l = JSON.parse(localStorage.getItem(KEY) || "[]") as QTask[];
    return Array.isArray(l) ? l.filter((x) => x && x.id && Date.now() - x.startedAt < MAX_AGE).slice(0, 20) : [];
  } catch { return []; }
}

let tasks: QTask[] = load();
const listeners = new Set<() => void>();

function emit() {
  try { localStorage.setItem(KEY, JSON.stringify(tasks)); } catch { /* sin espacio */ }
  for (const l of listeners) l();
}

export function addTask(t: Omit<QTask, "status" | "startedAt">) {
  const task: QTask = { ...t, status: "running", startedAt: Date.now() };
  tasks = [task, ...tasks.filter((x) => x.id !== t.id)].slice(0, 20);
  emit();
}
export function patchTask(id: string, patch: Partial<QTask>) {
  if (!tasks.some((x) => x.id === id)) return;
  tasks = tasks.map((x) => (x.id === id ? { ...x, ...patch } : x));
  emit();
}
export function removeTask(id: string) { tasks = tasks.filter((x) => x.id !== id); emit(); }
export function clearFinished() { tasks = tasks.filter((x) => x.status === "running"); emit(); }
export const runningCount = () => tasks.filter((x) => x.status === "running").length;
export const getTasks = () => tasks;

export function useQueue(): QTask[] {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => tasks,
    () => tasks,
  );
}
