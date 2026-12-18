// La app instalada en el móvil: service worker, avisos al terminar y detección de iPhone.

export const isStandalone = () =>
  typeof window !== "undefined" &&
  (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

export const isIOS = () =>
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

export const canNotify = () => typeof window !== "undefined" && "Notification" in window;
export const notifyPermission = (): NotificationPermission | "unsupported" => (canNotify() ? Notification.permission : "unsupported");

/** Pide permiso para avisar. Debe llamarse desde un toque del usuario. */
export async function askNotify(): Promise<boolean> {
  if (!canNotify()) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  try { return (await Notification.requestPermission()) === "granted"; } catch { return false; }
}

/** Aviso del sistema (solo si el usuario dio permiso). En iPhone requiere la app instalada. */
export async function notifyDone(title: string, body: string) {
  if (!canNotify() || Notification.permission !== "granted") return;
  const icon = `${import.meta.env.BASE_URL}icon-192.png`;
  try {
    const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
    if (reg) { await reg.showNotification(title, { body, icon, badge: icon, tag: "somber-ready" }); return; }
    new Notification(title, { body, icon });
  } catch { /* sin aviso: la bandeja ya lo muestra */ }
}

export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => {});
  });
}

// Android / ordenador con Chrome: guardamos el aviso de instalación para usarlo con nuestro botón.
type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let deferred: BIPEvent | null = null;
const subs = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as BIPEvent; subs.forEach((f) => f()); });
  window.addEventListener("appinstalled", () => { deferred = null; subs.forEach((f) => f()); });
}
export const canPromptInstall = () => !!deferred;
export function onInstallChange(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const e = deferred; deferred = null;
  await e.prompt();
  const { outcome } = await e.userChoice;
  subs.forEach((f) => f());
  return outcome === "accepted";
}
