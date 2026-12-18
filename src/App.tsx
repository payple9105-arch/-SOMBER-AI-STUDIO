import { useEffect, useRef, useState } from "react";
import {
  LayoutGrid, MessageSquare, Clapperboard, Image as ImageIcon, Sparkles, Scissors, Music, Brush,
  FolderOpen, Cloud, CreditCard, User, Send, Upload, Search, RotateCcw, BookOpen, ImagePlus, Users, Gift, Plus, Shuffle, X, ArrowRight, Wand2,
  type LucideIcon,
} from "lucide-react";
import {
  supabase, supabaseConfigured, fetchProfile, chargeJob, refundJob, getAccessToken,
  insertJob, updateJob, listMyJobs, type Profile, type JobRow,
} from "./lib/supabase";
import StoryStudio from "./stories/StoryStudio";
import ImageCreator, { type ImagePreset } from "./images/ImageCreator";
import Community from "./community/Community";
import Activities from "./community/Activities";
import VideoEditor, { type InboxItem } from "./editor/VideoEditor";
import VoiceMusic from "./editor/VoiceMusic";
import AiStudio from "./ai/AiStudio";
import { CreditBurst, ExampleIdeas, GenLoader, LogoMark, Wordmark } from "./Brand";
import { apiPost, ApiError } from "./lib/generate";
import { listProjects, type CloudProject } from "./lib/projects";
import { legalDoc, LEGAL_EMAIL, LEGAL_UPDATED, type LegalKind } from "./legal";
import { LANG_CODES, LANGS, friendlyError, useI18n, type Lang, type T } from "./i18n";
import type { Key } from "./i18n/es";

type ApiResult = { estado?: string; mensaje?: string; request_id?: string; video_url?: string | null; image_url?: string | null };
type JobKind = "video" | "i2v" | "image";
type CreateKind = "video" | "anime" | "anime_image" | "i2v";
type ChatMsg = { role: "user" | "assistant"; content: string };

const API_URL = "https://somber-ai-studio-api.onrender.com";
const CREDIT_COST = 1;
const RATE_KEY = "somber-gen-ts";
const RATE_MAX = 20;
const RATE_WINDOW = 60 * 60 * 1000;

const NAV = [
  ["Inicio", "Inicio"],
  ["Asistente", "Asistente IA"],
  ["Crear video", "Crear video"],
  ["Imagenes", "Crear imagen"],
  ["Imagen a Video", "Imagen a video"],
  ["Anime", "Anime Studio"],
  ["Historias", "Historias largas"],
  ["Comunidad", "Comunidad"],
  ["Actividades", "Actividades"],
  ["Editor", "Editor"],
  ["Voces", "Voces y música"],
  ["IA", "Estudio IA"],
  ["Proyectos", "Mis proyectos"],
  ["Nube", "Nube"],
  ["Planes", "Planes y créditos"],
  ["Cuenta", "Cuenta"],
] as const;

const ICONS: Record<string, LucideIcon> = {
  Inicio: LayoutGrid, Asistente: MessageSquare, "Crear video": Clapperboard, Imagenes: ImagePlus, "Imagen a Video": ImageIcon,
  Anime: Brush, Historias: BookOpen, Comunidad: Users, Actividades: Gift, Editor: Scissors, Voces: Music, IA: Wand2, Proyectos: FolderOpen, Nube: Cloud,
  Planes: CreditCard, Cuenta: User,
};

type Screen = (typeof NAV)[number][0] | "Entrar" | "Soporte" | "Términos" | "Privacidad" | "Cookies" | "Pago";

const base = import.meta.env.BASE_URL;
const COVERS = [`${base}gallery/hero.jpg`, `${base}gallery/neon.jpg`, `${base}gallery/mesa.jpg`, `${base}gallery/portrait.jpg`];
const STYLES = [["Cinemático","cinematico"],["Anime","anime"],["Cyberpunk","cyberpunk"],["Documental","documental"],["Noir","noir"]] as const;
const ANIME_STYLES = [["Shonen épico","shonen"],["Ghibli suave","ghibli"],["Noir urbano","noir"],["Mecha nocturno","mecha"],["Romance pastel","romance"]] as const;
const TOOLS = ["IA", "Asistente", "Crear video", "Imagenes", "Imagen a Video", "Anime", "Historias", "Comunidad", "Editor", "Voces"] as const;

type LaunchMode = "video" | "image" | "story";
const LAUNCH_MODES: readonly LaunchMode[] = ["video", "image", "story"];
const styleImg = (file: string) => `${base}gallery/styles/${file}.jpg`;
const EXAMPLES: readonly { file: string; mode: LaunchMode; key: Key }[] = [
  { file: "cyberpunk", mode: "video", key: "ex.1" },
  { file: "ghibli", mode: "image", key: "ex.2" },
  { file: "shonen", mode: "video", key: "ex.3" },
  { file: "noir", mode: "story", key: "ex.4" },
  { file: "cinematico", mode: "video", key: "ex.5" },
  { file: "mecha", mode: "image", key: "ex.6" },
  { file: "romance", mode: "story", key: "ex.7" },
  { file: "documental", mode: "video", key: "ex.8" },
];
const VIDEO_EXAMPLES = [
  { file: "cyberpunk", key: "ex.1" }, { file: "cinematico", key: "ex.5" }, { file: "documental", key: "ex.8" },
] as const satisfies readonly { file: string; key: Key }[];
const ANIME_EXAMPLES = [
  { file: "shonen", key: "ex.3" }, { file: "mecha", key: "ex.6" }, { file: "ghibli", key: "ex.2" },
] as const satisfies readonly { file: string; key: Key }[];
const WALL_A = ["cinematico", "anime", "cyberpunk", "ghibli", "noir"].map(styleImg);
const WALL_B = ["mecha", "shonen", "romance", "acuarela", "documental"].map(styleImg);
const TOOL_THUMBS: Record<string, string> = {
  Asistente: `${base}gallery/hero.jpg`, "Crear video": styleImg("cinematico"), Imagenes: styleImg("acuarela"),
  "Imagen a Video": `${base}gallery/mesa.jpg`, Anime: styleImg("shonen"), Historias: styleImg("ghibli"),
  Comunidad: styleImg("romance"), Actividades: `${base}gallery/neon.jpg`, Editor: styleImg("documental"), Voces: styleImg("noir"), IA: `${base}gallery/portrait.jpg`,
};
const TOOL_BADGE: Record<string, "new" | "popular"> = { IA: "new", Editor: "new", Comunidad: "new", Imagenes: "popular", Historias: "popular" };
const SHEET: readonly { id: Screen; label: Key }[] = [
  { id: "Crear video", label: "launch.video" }, { id: "Imagenes", label: "launch.image" }, { id: "Historias", label: "launch.story" },
  { id: "Anime", label: "nav.Anime" }, { id: "Editor", label: "nav.Editor" }, { id: "IA", label: "nav.IA" },
];

const GREETING = "__greeting__";

const isImageUrl = (u?: string | null) => !!u && /\.(png|jpe?g|webp|gif)(\?|$)/i.test(u);

function extractPrompt(text: string) {
  const m = text.match(/PROMPT:\s*(.+)/i);
  return m ? m[1].trim().replace(/^["'`*]+|["'`*]+$/g, "") : "";
}

async function apiError(r: Response, t: T) {
  let raw = t("err.server", { status: r.status });
  try {
    const d = await r.json();
    const det = d?.detail;
    raw = typeof det === "string" ? det : det?.mensaje || raw;
  } catch { /* sin cuerpo */ }
  return friendlyError(t, r.status, raw);
}

// Reduce la foto a 1280 px como máximo para que viaje rápido al servidor.
function imageToDataUrl(file: File, errorText: string, max = 1280): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.9));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(errorText)); };
    img.src = url;
  });
}

function canGenerateLocal() {
  try {
    const list: number[] = JSON.parse(localStorage.getItem(RATE_KEY) || "[]");
    return list.filter((t) => Date.now() - t < RATE_WINDOW).length < RATE_MAX;
  } catch { return true; }
}
function markGenerateLocal() {
  try {
    const list: number[] = JSON.parse(localStorage.getItem(RATE_KEY) || "[]");
    const now = Date.now();
    localStorage.setItem(RATE_KEY, JSON.stringify([...list.filter((t) => now - t < RATE_WINDOW), now]));
  } catch {}
}

export default function App() {
  const { t, lang, setLang } = useI18n();
  const [screen, setScreen] = useState<Screen>("Inicio");
  const [prompt, setPrompt] = useState("");
  const [format, setFormat] = useState("9:16");
  const [seconds, setSeconds] = useState("5s");
  const [look, setLook] = useState("Cinemático");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setApiResult] = useState<ApiResult | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [modeAuth, setModeAuth] = useState<"login" | "register">("login");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [burst, setBurst] = useState<{ id: number; amount: number } | null>(null);
  const lastCredits = useRef<{ user: string; n: number } | null>(null);
  // Confeti cuando suben los créditos del mismo usuario (premio de un reto,
  // compra, regalo). No salta al entrar ni al cambiar de cuenta.
  useEffect(() => {
    if (!profile || profile.is_creator) { lastCredits.current = null; return; }
    const prev = lastCredits.current;
    if (prev && prev.user === profile.id && profile.credits > prev.n) setBurst({ id: Date.now(), amount: profile.credits - prev.n });
    lastCredits.current = { user: profile.id, n: profile.credits };
  }, [profile]);
  const [sessionEmail, setSessionEmail] = useState("");
  const [files, setFiles] = useState<{ id: string; name: string; type: string; url: string }[]>([]);
  const [planActivo, setPlanActivo] = useState("Gratis");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [billingBusy, setBillingBusy] = useState("");
  const [legalBack, setLegalBack] = useState<Screen>("Inicio");
  const [cookieOk, setCookieOk] = useState(() => { try { return localStorage.getItem("somber-cookies-ok") === "1"; } catch { return true; } });
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [apiOk, setApiOk] = useState<boolean | null>(null);
  const pollRef = useRef<number | null>(null);
  const [animeOut, setAnimeOut] = useState<"Video" | "Imagen">("Video");
  const [i2vImage, setI2vImage] = useState("");
  const [enhancing, setEnhancing] = useState(false);
  const [query, setQuery] = useState("");
  const [imagePreset, setImagePreset] = useState<ImagePreset | null>(null);
  const [editorInbox, setEditorInbox] = useState<InboxItem[]>([]);
  const sendToEditor = (item: InboxItem) => { setEditorInbox((l) => [...l, item]); go("Editor"); };

  const go = (target: Screen) => { setNotice(""); setSheetOpen(false); setScreen(target); };
  const [launchMode, setLaunchMode] = useState<LaunchMode>("video");
  const [launchText, setLaunchText] = useState("");
  const [launchHint, setLaunchHint] = useState(false);
  const [storyIdea, setStoryIdea] = useState<{ key: number; text: string } | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [cloudProjects, setCloudProjects] = useState<CloudProject[] | null>(null);
  const [openEdit, setOpenEdit] = useState<{ key: number; id: string } | null>(null);
  const launchRef = useRef<HTMLTextAreaElement>(null);
  const launch = () => {
    const text = launchText.trim();
    if (!text) { setLaunchHint(true); launchRef.current?.focus(); return; }
    setLaunchHint(false);
    if (launchMode === "video") { setPrompt(text); go("Crear video"); }
    else if (launchMode === "image") { setImagePreset({ key: Date.now(), prompt: text, style: null, aspect: "1:1", sketch: null }); go("Imagenes"); }
    else { setStoryIdea({ key: Date.now(), text }); go("Historias"); }
  };
  const surprise = () => {
    const pool = EXAMPLES.filter((e) => e.mode === launchMode && t(e.key) !== launchText);
    const pick = pool[Math.floor(Math.random() * pool.length)];
    if (pick) { setLaunchText(t(pick.key)); setLaunchHint(false); }
  };
  const pickExample = (e: (typeof EXAMPLES)[number]) => {
    setLaunchMode(e.mode); setLaunchText(t(e.key)); setLaunchHint(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
    launchRef.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (screen !== "Proyectos" || !sessionEmail) return;
    let live = true;
    listProjects().then((l) => { if (live) setCloudProjects(l); }).catch(() => { if (live) setCloudProjects([]); });
    return () => { live = false; };
  }, [screen, sessionEmail]);
  useEffect(() => {
    if (!sheetOpen) return;
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") setSheetOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sheetOpen]);
  const [chat, setChat] = useState<ChatMsg[]>([
    { role: "assistant", content: GREETING },
  ]);
  const [chatInput, setChatInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [chat, chatBusy]);

  useEffect(() => {
    if (screen === "Anime") setLook((c) => (ANIME_STYLES.some(([n]) => n === c) ? c : "Shonen épico"));
    if (screen === "Crear video") setLook((c) => (STYLES.some(([n]) => n === c) ? c : "Cinemático"));
  }, [screen]);

  useEffect(() => {
    // Vuelta desde la página de pago de Stripe.
    const pago = new URLSearchParams(window.location.search).get("pago");
    if (pago) {
      setScreen("Planes");
      setNotice(t(pago === "ok" ? "plans.paidOk" : "plans.paidCancel"));
      window.history.replaceState(null, "", window.location.pathname);
      if (pago === "ok") [4000, 10000, 20000].forEach((ms) => window.setTimeout(() => { void refreshProfile(); }, ms));
    }
    const request = indexedDB.open("somber-studio", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files", { keyPath: "id" });
    request.onsuccess = () => {
      const read = request.result.transaction("files").objectStore("files").getAll();
      read.onsuccess = () => {
        const rows = read.result as { id: string; name: string; type: string; blob: Blob }[];
        setFiles(rows.map((row) => ({ id: row.id, name: row.name, type: row.type, url: URL.createObjectURL(row.blob) })));
      };
    };
    fetch(`${API_URL}/health`).then((r) => r.json()).then((d) => setApiOk(!!d?.fal_configurado || d?.estado === "activo")).catch(() => setApiOk(false));
    if (!supabase) return;
    supabase.auth.getSession().then(async ({ data }) => {
      const user = data.session?.user;
      if (!user) return;
      setSessionEmail(user.email || "");
      try {
        const p = await fetchProfile(user.id);
        setProfile(p);
        if (p?.plan) setPlanActivo(p.plan);
        setJobs(await listMyJobs(20));
      } catch (e) { console.error(e); }
    });
    const { data: sub } = supabase.auth.onAuthStateChange(async (_e, session) => {
      const user = session?.user;
      if (!user) { setSessionEmail(""); setProfile(null); setJobs([]); return; }
      setSessionEmail(user.email || "");
      try {
        const p = await fetchProfile(user.id);
        setProfile(p);
        if (p?.plan) setPlanActivo(p.plan);
        setJobs(await listMyJobs(20));
      } catch (e) { console.error(e); }
    });
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
      sub.subscription.unsubscribe();
    };
  }, []);

  function saveDeviceFile(file: File) {
    if (file.size > 18 * 1024 * 1024) { setNotice(t("err.fileTooBig")); return; }
    const id = crypto.randomUUID();
    const request = indexedDB.open("somber-studio", 1);
    request.onsuccess = () => {
      const tx = request.result.transaction("files", "readwrite");
      tx.objectStore("files").put({ id, name: file.name, type: file.type, blob: file });
      tx.oncomplete = () => setFiles((c) => [{ id, name: file.name, type: file.type, url: URL.createObjectURL(file) }, ...c]);
    };
  }

  async function authHeaders(): Promise<Record<string, string>> {
    const token = await getAccessToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  async function pollJob(kind: JobKind, requestId: string, jobDbId?: string) {
    try {
      const qs = jobDbId ? `?job_id=${encodeURIComponent(jobDbId)}` : "";
      const r = await fetch(`${API_URL}/jobs/${kind}/${encodeURIComponent(requestId)}${qs}`, { headers: await authHeaders() });
      if (!r.ok) return;
      const data = await r.json();
      const status = (data.estado || data.status || "").toLowerCase();
      const video: string | null = data.video_url || null;
      const image: string | null = data.image_url || null;
      if (status === "completed" || video || image) {
        setApiResult((prev) => ({ ...(prev || {}), estado: "completed", video_url: video, image_url: image, mensaje: "OK" }));
        if (jobDbId && supabaseConfigured) {
          try { await updateJob(jobDbId, { status: "completed", video_url: video || image || null }); setJobs(await listMyJobs(20)); } catch {}
        }
        if (pollRef.current) { window.clearInterval(pollRef.current); pollRef.current = null; }
        setBusy(false);
        setNotice(image ? t("create.imageReady") : video ? t("create.videoReady") : t("create.done"));
      } else if (status === "failed" || status === "cancelled" || status === "error") {
        setApiResult((prev) => ({ ...(prev || {}), estado: "error", mensaje: data.detail || data.mensaje || t("err.failed") }));
        if (jobDbId && supabaseConfigured) {
          try {
            // El servidor ya devolvió el crédito al confirmar el fallo; esto solo refresca.
            setProfile(await refundJob(jobDbId, String(data.detail || data.mensaje || "error")));
            setJobs(await listMyJobs(20));
          } catch {}
        }
        if (pollRef.current) { window.clearInterval(pollRef.current); pollRef.current = null; }
        setBusy(false);
        setNotice(t("create.failed"));
      }
    } catch {}
  }

  async function handleEnhance(kind: "video" | "anime" | "image") {
    if (prompt.trim().length < 3) { setNotice(t("create.needIdea")); return; }
    setEnhancing(true); setNotice("");
    try {
      const r = await fetch(`${API_URL}/enhance`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: prompt.trim(), kind, style: look, lang }),
      });
      if (!r.ok) throw new Error(await apiError(r, t));
      const d = await r.json();
      if (d.prompt) setPrompt(String(d.prompt).slice(0, 2000));
      setNotice(d.fuente === "ia" ? t("create.enhancedAI") : t("create.enhanced"));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : t("create.enhanceFail"));
    } finally { setEnhancing(false); }
  }

  async function sendChat(text?: string) {
    const content = (text ?? chatInput).trim();
    if (!content || chatBusy) return;
    const next: ChatMsg[] = [...chat, { role: "user", content }];
    setChat(next); setChatInput(""); setChatBusy(true);
    try {
      const r = await fetch(`${API_URL}/chat`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next.slice(1).slice(-20), lang }),
      });
      if (!r.ok) throw new Error(await apiError(r, t));
      const d = await r.json();
      setChat((c) => [...c, { role: "assistant", content: String(d.reply || "…") }]);
    } catch (e) {
      setChat((c) => [...c, { role: "assistant", content: `⚠️ ${e instanceof Error ? e.message : t("chat.fail")}` }]);
    } finally { setChatBusy(false); }
  }

  function applyPrompt(p: string, target: Screen) {
    setPrompt(p.slice(0, 2000)); setNotice(t("create.fromAssistant")); setScreen(target);
  }

  async function handleI2vFile(file: File) {
    saveDeviceFile(file);
    try { setI2vImage(await imageToDataUrl(file, t("err.readImage"))); }
    catch (e) { setNotice(e instanceof Error ? e.message : t("err.readImage")); }
  }

  async function handleCreate(kind: CreateKind) {
    if (prompt.trim().length < 8) { setNotice(t("create.longer")); return; }
    if (kind === "i2v" && !i2vImage) { setNotice(t("create.needImage")); return; }
    if (!canGenerateLocal()) { setNotice(t("create.localLimit", { n: RATE_MAX })); return; }
    if (supabaseConfigured && !sessionEmail) { setNotice(t("create.loginToGen")); setScreen("Entrar"); return; }
    setNotice(""); setApiResult(null); setBusy(true);
    const text = prompt.trim();
    const duration = parseInt(seconds, 10) || 5;
    const jobKind: JobKind = kind === "i2v" ? "i2v" : kind === "anime_image" ? "image" : "video";
    const endpoint = kind === "i2v" ? "/image-to-video" : kind === "anime_image" ? "/image" : "/generate";
    const body =
      kind === "anime_image" ? { text, style: look, aspect: format, anime: true }
      : kind === "i2v" ? { text, style: look, aspect: format, duration_sec: duration, anime: look === "Anime", image: i2vImage }
      : { text, style: look, aspect: format, duration_sec: duration, anime: kind === "anime" };
    const reason = { video: "generate_video", anime: "generate_anime", anime_image: "generate_image", i2v: "generate_i2v" }[kind];
    let jobDbId: string | undefined;
    try {
      // 1) Crear el trabajo y cobrarlo en Supabase. El servidor lo comprobará.
      if (supabaseConfigured && sessionEmail) {
        try {
          const row = await insertJob({
            prompt: text, style: look, aspect: format,
            duration_sec: kind === "anime_image" ? 0 : duration, status: "queued",
          });
          jobDbId = row.id;
          setProfile(await chargeJob(row.id, CREDIT_COST, reason));
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          if (jobDbId) { try { await refundJob(jobDbId, msg); } catch {} }
          setBusy(false);
          setNotice(friendlyError(t, null, msg));
          return;
        }
      }
      // 2) Generar. Si la API falla, ella misma devuelve el crédito; refundJob solo refresca.
      const response = await fetch(`${API_URL}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await authHeaders()) },
        body: JSON.stringify({ ...body, job_id: jobDbId }),
      });
      if (!response.ok) {
        const msg = await apiError(response, t);
        if (jobDbId) { try { setProfile(await refundJob(jobDbId, msg)); } catch {} }
        setNotice(msg);
        setBusy(false); return;
      }
      const data = (await response.json()) as ApiResult;
      setApiResult(data);
      markGenerateLocal();
      if (jobDbId) {
        try { setJobs(await listMyJobs(20)); } catch (e) { console.error(e); }
      }
      if (data.request_id) {
        const rid = data.request_id;
        setNotice(kind === "anime_image" ? t("create.drawing") : t("create.wait"));
        if (pollRef.current) window.clearInterval(pollRef.current);
        pollRef.current = window.setInterval(() => void pollJob(jobKind, rid, jobDbId), kind === "anime_image" ? 2500 : 4000);
        void pollJob(jobKind, rid, jobDbId);
      } else {
        setBusy(false);
        setNotice(data.estado === "error" ? t("create.notProcessed") : t("create.received"));
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : t("err.connect");
      if (jobDbId) { try { setProfile(await refundJob(jobDbId, msg)); } catch {} }
      setNotice(msg);
      setBusy(false);
    }
  }

  async function handleAuth(event: React.FormEvent) {
    event.preventDefault();
    if (!email.includes("@") || password.length < 8) { setNotice(t("auth.invalidForm")); return; }
    if (modeAuth === "register" && !acceptTerms) { setNotice(t("auth.needAccept")); return; }
    if (!supabase) { setSessionEmail(email); setNotice(t("auth.local")); setScreen("Inicio"); return; }
    setBusy(true); setNotice("");
    // Si Supabase no responde, avisamos en vez de dejar el botón colgado.
    const withTimeout = <T,>(p: Promise<T>) => Promise.race([
      p,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(t("auth.timeout"))), 20000)),
    ]);
    try {
      if (modeAuth === "register") {
        const { data, error } = await withTimeout(supabase.auth.signUp({
          email, password,
          options: { emailRedirectTo: window.location.origin + window.location.pathname },
        }));
        if (error) throw error;
        if (data.user && (data.user.identities?.length ?? 0) === 0) {
          setNotice(t("auth.exists"));
        } else if (data.session && data.user) {
          setSessionEmail(data.user.email || email);
          try { setProfile(await fetchProfile(data.user.id)); } catch {}
          setNotice(t("auth.created"));
          setScreen("Inicio");
        } else {
          setNotice(t("auth.checkEmail"));
          setModeAuth("login");
        }
      } else {
        const { data, error } = await withTimeout(supabase.auth.signInWithPassword({ email, password }));
        if (error) throw error;
        setSessionEmail(data.user?.email || email);
        if (data.user) {
          setProfile(await fetchProfile(data.user.id));
          setJobs(await listMyJobs(20));
        }
        setScreen("Inicio");
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : t("auth.failed");
      const known: Record<string, Key> = {
        "Invalid login credentials": "auth.badCredentials",
        "Email not confirmed": "auth.notConfirmed",
        "User already registered": "auth.exists",
      };
      setNotice(known[msg] ? t(known[msg]) : msg);
    } finally { setBusy(false); }
  }

  async function refreshProfile() {
    if (!supabase) return;
    const { data } = await supabase.auth.getSession();
    const user = data.session?.user;
    if (!user) return;
    try { const p = await fetchProfile(user.id); setProfile(p); if (p?.plan) setPlanActivo(p.plan); } catch { /* ignorar */ }
  }

  function openLegal(target: "Términos" | "Privacidad" | "Cookies") { setLegalBack(screen); setScreen(target); }

  async function startCheckout(plan: string) {
    if (!sessionEmail) { setNotice(t("plans.loginFirst")); setModeAuth("register"); setScreen("Entrar"); return; }
    setBillingBusy(plan); setNotice(t("plans.paying"));
    try {
      const r = await apiPost<{ url: string }>("/billing/checkout", { plan, lang });
      window.location.href = r.url;
    } catch (e) {
      setBillingBusy("");
      setNotice(e instanceof ApiError && e.status === 503 ? t("plans.notReady") : friendlyError(t, e instanceof ApiError ? e.status : null, e instanceof Error ? e.message : String(e)));
    }
  }

  async function openPortal() {
    setBillingBusy("portal");
    try {
      const r = await apiPost<{ url: string }>("/billing/portal", {});
      window.location.href = r.url;
    } catch (e) {
      setBillingBusy("");
      setNotice(friendlyError(t, e instanceof ApiError ? e.status : null, e instanceof Error ? e.message : String(e)));
    }
  }

  async function deleteAccount() {
    if (!window.confirm(t("account.deleteConfirm"))) return;
    setBillingBusy("delete"); setNotice(t("account.deleting"));
    try {
      const token = await getAccessToken();
      const r = await fetch(`${API_URL}/account`, { method: "DELETE", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!r.ok) throw new ApiError((await r.json().catch(() => ({})))?.detail || "err.server", r.status);
      if (supabase) await supabase.auth.signOut().catch(() => undefined);
      try { localStorage.removeItem("somber-editor-project"); } catch { /* ignorar */ }
      setSessionEmail(""); setProfile(null); setJobs([]); setScreen("Cuenta");
      setNotice(t("account.deleted"));
    } catch (e) {
      setNotice(friendlyError(t, e instanceof ApiError ? e.status : null, e instanceof Error ? e.message : String(e)));
    } finally { setBillingBusy(""); }
  }

  async function handleLogout() {
    if (supabase) await supabase.auth.signOut();
    setSessionEmail(""); setProfile(null); setJobs([]); setScreen("Inicio");
  }

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim().toLowerCase();
    if (!q) return;
    const hit = NAV.find(([id, label]) => id.toLowerCase().includes(q) || label.toLowerCase().includes(q) || t(`nav.${id}` as Key).toLowerCase().includes(q));
    if (hit) { go(hit[0]); setQuery(""); }
    else setNotice(t("search.none", { q: query.trim() }));
  }


  const planLabel = (p: string) => (p === "Gratis" ? t("plans.free") : p);
  const creditsLabel = profile ? (profile.is_creator ? "∞" : String(profile.credits)) : sessionEmail ? "…" : "—";
  const displayName = sessionEmail ? sessionEmail.split("@")[0] : t("common.guest");
  const langPicker = (id: string) => (
    <select id={id} className="lang-select" value={lang} aria-label={t("top.language")} onChange={(e) => setLang(e.target.value as Lang)}>
      {LANG_CODES.map((l) => <option key={l} value={l}>{LANGS[l]["lang.name"]}</option>)}
    </select>
  );

  if (screen === "Entrar") {
    return (
      <div className="app center-screen">
        <form className="login" onSubmit={(e) => void handleAuth(e)}>
          <div className="brand-row"><LogoMark size={40} /><Wordmark /></div>
          <div className="login-lang">{langPicker("lang-login")}</div>
          <h1>{modeAuth === "login" ? t("auth.login") : t("auth.register")}</h1>
          <label>{t("auth.email")}<input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required /></label>
          <label>{t("auth.password")}<input value={password} onChange={(e) => setPassword(e.target.value)} type="password" minLength={8} required /></label>
          {modeAuth === "register" ? (
            <div className="accept">
              <label className="check"><input type="checkbox" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} required />
                <span>{t("auth.accept")}</span></label>
              <span className="accept-links">
                <button type="button" className="link" onClick={() => openLegal("Términos")}>{t("auth.readTerms")}</button>
                <button type="button" className="link" onClick={() => openLegal("Privacidad")}>{t("auth.readPrivacy")}</button>
              </span>
            </div>
          ) : null}
          {notice ? <p className="notice">{notice}</p> : null}
          <button className="btn wide" disabled={busy}>{busy ? t("auth.wait") : modeAuth === "login" ? t("common.login") : t("auth.submitRegister")}</button>
          <button type="button" className="link" onClick={() => { setModeAuth((m) => (m === "login" ? "register" : "login")); setNotice(""); }}>
            {modeAuth === "login" ? t("auth.toRegister") : t("auth.toLogin")}
          </button>
          <button type="button" className="link" onClick={() => { setNotice(""); setScreen("Inicio"); }}>{t("common.backArrow")}</button>
        </form>
      </div>
    );
  }

  return (
    <div className="app">
      <aside className="side">
        <button className="brand" onClick={() => setScreen("Inicio")}>
          <LogoMark />
          <Wordmark />
        </button>
        <nav>
          {NAV.map(([id]) => (
            <button key={id} className={screen === id || (id === "Planes" && screen === "Pago") ? "on" : ""} onClick={() => go(id)}>
              {(() => { const I = ICONS[id]; return I ? <I size={17} strokeWidth={1.8} aria-hidden /> : null; })()}
              <span>{t(`nav.${id}` as Key)}</span>
            </button>
          ))}
        </nav>
        <div className="side-user">
          <div className="avatar">{displayName.slice(0, 1).toUpperCase()}</div>
          <div>
            <strong>{displayName}</strong>
            <small>{t("side.plan", { plan: planLabel(profile?.plan || planActivo), credits: creditsLabel })}</small>
          </div>
        </div>
        <button className="btn side-cta" onClick={() => setScreen(sessionEmail ? "Planes" : "Entrar")}>
          {sessionEmail ? t("side.upgrade") : t("common.login")}
        </button>
      </aside>

      <div className="main">
        <header className="top">
          <form className="search" onSubmit={handleSearch} role="search">
            <Search size={16} aria-hidden />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("top.search")} aria-label={t("top.search")} />
          </form>
          <div className="top-right">
            <span className={apiOk ? "pill live" : "pill"}>{apiOk === null ? t("top.connecting") : apiOk ? t("top.serverOn") : t("top.serverOff")}</span>
            <span className="pill">{t("common.credits", { n: creditsLabel })}</span>
            {langPicker("lang-top")}
            <button className="ghost" onClick={() => setScreen(sessionEmail ? "Cuenta" : "Entrar")}>
              {sessionEmail ? displayName : t("common.login")}
            </button>
          </div>
        </header>

        <section className="view">
          {screen === "Inicio" ? (
            <div className="home">
              <div className="launch">
                <div className="launch-wall" aria-hidden>
                  {[WALL_A, WALL_B].map((row, r) => (
                    <div key={r} className={`wall-row r${r}`}>
                      {[...row, ...row].map((src, i) => <img key={i} src={src} alt="" loading={i < 5 ? "eager" : "lazy"} />)}
                    </div>
                  ))}
                </div>
                <div className="launch-copy">
                  <h1>{t("home.title")}</h1>
                  <form className="launch-bar" onSubmit={(e) => { e.preventDefault(); launch(); }}>
                    <label htmlFor="launch-text" className="launch-label">{t("launch.label")}</label>
                    <div className="launch-tabs" role="tablist" aria-label={t("launch.label")}>
                      {LAUNCH_MODES.map((m) => (
                        <button key={m} type="button" role="tab" aria-selected={launchMode === m}
                          className={launchMode === m ? "on" : ""} onClick={() => { setLaunchMode(m); launchRef.current?.focus(); }}>
                          {t(`launch.${m}` as Key)}
                        </button>
                      ))}
                    </div>
                    <textarea id="launch-text" ref={launchRef} rows={2} value={launchText}
                      placeholder={t(`launch.ph.${launchMode}` as Key)}
                      onChange={(e) => { setLaunchText(e.target.value); if (launchHint) setLaunchHint(false); }}
                      onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); launch(); } }} />
                    <div className="launch-actions">
                      <button type="button" className="ghost sm" onClick={surprise}><Shuffle size={15} aria-hidden />{t("launch.surprise")}</button>
                      <button type="submit" className="btn">{t("launch.go")}<ArrowRight size={17} aria-hidden /></button>
                    </div>
                    {launchHint ? <p className="launch-hint" role="status">{t("launch.empty")}</p> : null}
                  </form>
                </div>
              </div>
              <div className="explore-head">
                <h2>{t("home.explore")}</h2>
                <p className="muted">{t("home.exploreSub")}</p>
              </div>
              <div className="explore">
                {EXAMPLES.map((e) => (
                  <button key={e.key} className="example" onClick={() => pickExample(e)}>
                    <img src={styleImg(e.file)} alt="" loading="lazy" />
                    <span className="example-mode">{t(`launch.${e.mode}` as Key)}</span>
                    <span className="example-text">{t(e.key)}</span>
                    <span className="example-use">{t("launch.use")}</span>
                  </button>
                ))}
              </div>
              <button className="earn-banner card" onClick={() => go("Actividades")}>
                <Gift size={22} aria-hidden />
                <span><strong>{t("home.earnTitle")}</strong><small>{t("home.earnText")}</small></span>
                <span className="btn tiny">{t("home.earnCta")}</span>
              </button>
              <h2>{t("home.tools")}</h2>
              <div className="tools">
                {TOOLS.map((target) => {
                  const I = ICONS[target];
                  return (
                    <button key={target} className="tool-card" onClick={() => go(target as Screen)}>
                      <span className="tool-thumb">
                        <img src={TOOL_THUMBS[target]} alt="" loading="lazy" />
                        {TOOL_BADGE[target] ? <em className={`badge ${TOOL_BADGE[target]}`}>{t(TOOL_BADGE[target] === "new" ? "badge.new" : "badge.popular")}</em> : null}
                        <span className="tool-ico">{I ? <I size={18} strokeWidth={1.8} aria-hidden /> : null}</span>
                      </span>
                      <strong>{t(`nav.${target}` as Key)}</strong>
                      <small>{t(`tool.${target}` as Key)}</small>
                    </button>
                  );
                })}
              </div>
              {jobs.length > 0 ? (
                <>
                  <h2>{t("home.recent")}</h2>
                  <div className="grid4">
                    {jobs.slice(0, 4).map((j) => (
                      <article key={j.id} className="card">
                        {isImageUrl(j.video_url) ? <img src={j.video_url!} alt="" /> : j.video_url ? <video src={j.video_url} muted /> : <div className="thumb" />}
                        <div><strong>{j.prompt.slice(0, 40)}</strong><small>{j.status}</small></div>
                      </article>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {screen === "Crear video" || screen === "Anime" ? (
            <div className="create-layout">
              <div className="create-form card">
                <h1>{screen === "Anime" ? "Anime Studio" : t("create.titleVideo")}</h1>
                <p className="muted">{screen === "Anime" ? t("create.subAnime") : t("create.subVideo")}</p>
                {screen === "Anime" ? (
                  <div className="chips out-toggle">{(["Video", "Imagen"] as const).map((o) => (
                    <button key={o} type="button" className={animeOut === o ? "on" : ""} onClick={() => setAnimeOut(o)}>
                      {o === "Video" ? t("create.outAnimation") : t("create.outImage")}
                    </button>
                  ))}</div>
                ) : null}
                <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={screen === "Anime" ? t("create.phAnime") : t("create.phVideo")} maxLength={2000} />
                <div className="prompt-tools">
                  <button type="button" className="ghost sm" disabled={enhancing || busy} onClick={() => void handleEnhance(screen === "Anime" ? (animeOut === "Imagen" ? "image" : "anime") : "video")}>
                    {enhancing ? t("common.improving") : <><Sparkles size={14} aria-hidden /> {t("common.improveAI")}</>}
                  </button>
                  <button type="button" className="ghost sm" onClick={() => setScreen("Asistente")}><MessageSquare size={14} aria-hidden /> {t("create.askIdeas")}</button>
                  <span className="char-count">{prompt.length}/2000</span>
                </div>
                <p className="label">{t("common.style")}</p>
                <div className="styles">
                  {(screen === "Anime" ? ANIME_STYLES : STYLES).map(([name, file]) => (
                    <button key={name} type="button" className={look === name ? "style-card on" : "style-card"} onClick={() => setLook(name)}>
                      <img src={`${base}gallery/styles/${file}.jpg`} alt="" onError={(e) => { (e.target as HTMLImageElement).style.opacity = "0.3"; }} />
                      <span>{t(`style.${name}` as Key)}</span>
                    </button>
                  ))}
                </div>
                <div className="row3">
                  {screen === "Anime" && animeOut === "Imagen" ? null : (
                  <div>
                    <p className="label">{t("common.duration")}</p>
                    <div className="chips">{["5s", "10s"].map((s) => (
                      <button key={s} type="button" className={seconds === s ? "on" : ""} onClick={() => setSeconds(s)}>{s}</button>
                    ))}</div>
                  </div>
                  )}
                  <div>
                    <p className="label">{t("common.format")}</p>
                    <div className="chips">{["9:16", "16:9", "1:1"].map((f) => (
                      <button key={f} type="button" className={format === f ? "on" : ""} onClick={() => setFormat(f)}>{f}</button>
                    ))}</div>
                  </div>
                </div>
                <button className="btn wide lg" disabled={busy} onClick={() => void handleCreate(screen === "Anime" ? (animeOut === "Imagen" ? "anime_image" : "anime") : "video")}>
                  {busy ? t("common.generating") : screen === "Anime" ? (animeOut === "Imagen" ? t("create.genImage") : t("create.genAnimation")) : t("create.genVideo")}
                </button>
                {notice ? <p className="notice">{notice}</p> : null}
              </div>
              <div className="preview-pane card">
                <p className="label">{t("common.preview")}</p>
                {result?.image_url ? (
                  <>
                    <img className="preview" src={result.image_url} alt={t("create.result")} />
                    <button className="btn wide" style={{ marginTop: 10 }} onClick={() => { setI2vImage(result.image_url!); setScreen("Imagen a Video"); }}>{t("create.animateThis")}</button>
                  </>
                ) : result?.video_url ? (
                  <>
                    <video className="preview" controls src={result.video_url} />
                    <button className="btn wide" style={{ marginTop: 10 }} onClick={() => sendToEditor({ kind: "video", src: result.video_url!, name: prompt.slice(0, 30) || "video" })}><Scissors size={16} aria-hidden /> {t("ed.openInEditor")}</button>
                  </>
                ) : (
                  busy ? <div className="preview gen"><GenLoader title={screen === "Anime" ? (animeOut === "Imagen" ? t("brand.creatingImage") : t("brand.creatingAnime")) : t("brand.creatingVideo")} /></div>
                  : <ExampleIdeas key={screen} items={screen === "Anime" ? ANIME_EXAMPLES.map((e) => ({ img: styleImg(e.file), text: t(e.key) })) : VIDEO_EXAMPLES.map((e) => ({ img: styleImg(e.file), text: t(e.key) }))} onUse={setPrompt} />
                )}
              </div>
            </div>
          ) : null}

          {screen === "Imagen a Video" ? (
            <div className="create-layout">
              <div className="card create-form">
                <h1>{t("i2v.title")}</h1>
                <p className="muted">{t("i2v.sub")}</p>
                <label className="dropzone">
                  <Upload size={22} aria-hidden />
                  <span>{i2vImage ? t("i2v.ready") : t("i2v.choose")}</span>
                  <small>JPG, PNG, WEBP</small>
                  <input hidden type="file" accept="image/*" onChange={(e) => {
                    const f = e.target.files?.[0]; e.target.value = "";
                    if (f) void handleI2vFile(f);
                  }} />
                </label>
                <p className="label">{t("i2v.what")}</p>
                <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={t("i2v.ph")} maxLength={2000} />
                <div className="prompt-tools">
                  <button type="button" className="ghost sm" disabled={enhancing || busy} onClick={() => void handleEnhance(look === "Anime" ? "anime" : "video")}>
                    {enhancing ? t("common.improving") : <><Sparkles size={14} aria-hidden /> {t("common.improveAI")}</>}
                  </button>
                  <span className="char-count">{prompt.length}/2000</span>
                </div>
                <div className="row3">
                  <div>
                    <p className="label">{t("common.duration")}</p>
                    <div className="chips">{["5s","10s"].map((s)=>(
                      <button key={s} type="button" className={seconds===s?"on":""} onClick={()=>setSeconds(s)}>{s}</button>
                    ))}</div>
                  </div>
                  <div>
                    <p className="label">{t("common.style")}</p>
                    <div className="chips">{["Cine","Anime","Digital"].map((s)=>(
                      <button key={s} type="button" className={look===s?"on":""} onClick={()=>setLook(s)}>{t(`style.${s}` as Key)}</button>
                    ))}</div>
                  </div>
                </div>
                <button className="btn wide lg" disabled={busy} onClick={() => void handleCreate("i2v")}>{busy ? t("common.generating") : t("i2v.animate")}</button>
                {notice ? <p className="notice">{notice}</p> : null}
              </div>
              <div className="preview-pane card">
                <p className="label">{result?.video_url ? t("create.result") : t("i2v.selected")}</p>
                {result?.video_url ? (
                  <video className="preview" controls src={result.video_url} />
                ) : busy && i2vImage ? (
                  <div className="preview gen i2v-gen" style={{ backgroundImage: `url(${i2vImage})` }}><GenLoader title={t("brand.creatingVideo")} /></div>
                ) : i2vImage ? (
                  <img className="preview" src={i2vImage} alt="" />
                ) : (
                  <div className="preview empty">{t("common.noImage")}</div>
                )}
              </div>
            </div>
          ) : null}

          {screen === "Asistente" ? (
            <div className="card chat-card">
              <div className="row-between">
                <div>
                  <h1>{t("chat.title")}</h1>
                  <p className="muted">{t("chat.sub")}</p>
                </div>
                <button className="ghost sm" onClick={() => setChat((c) => c.slice(0, 1))}><RotateCcw size={14} aria-hidden /> {t("chat.new")}</button>
              </div>
              <div className="chat-log" aria-live="polite">
                {chat.map((m, i) => {
                  const p = m.role === "assistant" ? extractPrompt(m.content) : "";
                  return (
                    <div key={i} className={`bubble ${m.role}`}>
                      <p>{m.content === GREETING ? t("chat.greeting") : m.content}</p>
                      {p ? (
                        <div className="chips">
                          <button type="button" onClick={() => applyPrompt(p, "Crear video")}>{t("chat.useVideo")}</button>
                          <button type="button" onClick={() => { setAnimeOut("Video"); applyPrompt(p, "Anime"); }}>{t("chat.useAnime")}</button>
                          <button type="button" onClick={() => { setAnimeOut("Imagen"); applyPrompt(p, "Anime"); }}>{t("chat.useImage")}</button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                {chatBusy ? <div className="bubble assistant"><p>{t("chat.typing")}</p></div> : null}
                <div ref={chatEndRef} />
              </div>
              {chat.length <= 1 ? (
                <div className="chips">
                  {[t("chat.q1"), t("chat.q2"), t("chat.q3")].map((q) => (
                    <button key={q} type="button" onClick={() => void sendChat(q)}>{q}</button>
                  ))}
                </div>
              ) : null}
              <form className="chat-input" onSubmit={(e) => { e.preventDefault(); void sendChat(); }}>
                <input value={chatInput} onChange={(e) => setChatInput(e.target.value)} placeholder={t("chat.placeholder")} aria-label={t("chat.message")} maxLength={4000} />
                <button className="btn icon" disabled={chatBusy || !chatInput.trim()} aria-label={t("chat.send")}><Send size={18} aria-hidden /></button>
              </form>
            </div>
          ) : null}

          {screen === "Editor" ? (
            <VideoEditor
              loggedIn={!!sessionEmail && supabaseConfigured}
              onLogin={() => setScreen("Entrar")}
              onProfile={setProfile}
              inbox={editorInbox}
              onInboxDone={() => setEditorInbox([])}
              openRequest={openEdit}
              generated={jobs.filter((j) => j.video_url).map((j) => ({ url: j.video_url as string, name: j.prompt.slice(0, 30) }))}
            />
          ) : null}

          {screen === "Imagenes" ? (
            <ImageCreator
              loggedIn={!!sessionEmail && supabaseConfigured}
              onLogin={() => setScreen("Entrar")}
              onProfile={setProfile}
              onAnimate={(url) => { setI2vImage(url); setApiResult(null); setPrompt(""); go("Imagen a Video"); }}
              onEdit={(url) => sendToEditor({ kind: "image", src: url, name: "imagen" })}
              preset={imagePreset}
            />
          ) : null}

          {screen === "Comunidad" ? (
            <Community
              loggedIn={!!sessionEmail && supabaseConfigured}
              isCreator={!!profile?.is_creator}
              onLogin={() => setScreen("Entrar")}
              onUse={(tpl, text) => {
                if (tpl.kind === "image" || tpl.kind === "sketch") {
                  setImagePreset({ key: Date.now(), prompt: text, style: tpl.style, aspect: tpl.aspect, sketch: tpl.kind === "sketch" ? tpl.reference_url : null });
                  go("Imagenes");
                } else {
                  setPrompt(text.slice(0, 2000)); setFormat(tpl.aspect); setApiResult(null);
                  if (tpl.style) setLook(tpl.style);
                  if (tpl.kind === "anime") { setAnimeOut("Video"); go("Anime"); } else go("Crear video");
                  setNotice(t("com.applied", { title: tpl.title }));
                }
              }}
            />
          ) : null}

          {screen === "Actividades" ? (
            <Activities
              loggedIn={!!sessionEmail && supabaseConfigured}
              isCreator={!!profile?.is_creator}
              userId={profile?.id ?? null}
              onLogin={() => setScreen("Entrar")}
              onProfile={setProfile}
              go={(target) => go(target)}
            />
          ) : null}

          {screen === "Historias" ? (
            <StoryStudio
              loggedIn={!!sessionEmail && supabaseConfigured}
              isCreator={!!profile?.is_creator}
              credits={profile ? profile.credits : null}
              onLogin={() => setScreen("Entrar")}
              onProfile={setProfile}
              initialIdea={storyIdea}
            />
          ) : null}

          {screen === "IA" ? (
            <AiStudio
              loggedIn={!!sessionEmail && supabaseConfigured}
              onLogin={() => setScreen("Entrar")}
              onProfile={setProfile}
              toEditor={(items) => { setEditorInbox((l) => [...l, ...items]); go("Editor"); }}
            />
          ) : null}

          {screen === "Voces" ? (
            <VoiceMusic
              loggedIn={!!sessionEmail && supabaseConfigured}
              onLogin={() => setScreen("Entrar")}
              onProfile={setProfile}
              toEditor={sendToEditor}
            />
          ) : null}

          {screen === "Proyectos" ? (
            <>
              <div className="row-between">
                <h1>{t("nav.Proyectos")}</h1>
                <button className="btn" onClick={() => setScreen("Crear video")}>{t("projects.new")}</button>
              </div>
              {sessionEmail ? (
                <>
                  <h2>{t("projects.edits")}</h2>
                  {cloudProjects === null ? <p className="muted">{t("img.working")}</p> : cloudProjects.length === 0 ? <p className="muted">{t("ed.noProjects")}</p> : (
                    <div className="grid4">
                      {cloudProjects.map((p) => (
                        <button key={p.id} className="card project project-btn" onClick={() => { setOpenEdit({ key: Date.now(), id: p.id }); go("Editor"); }}>
                          {p.cover ? <img src={p.cover} alt="" /> : <div className="thumb" />}
                          <div><strong>{p.name}</strong><small>{new Date(p.updated_at).toLocaleDateString(lang)}</small></div>
                        </button>
                      ))}
                    </div>
                  )}
                  <h2>{t("projects.generated")}</h2>
                </>
              ) : null}
              <div className="grid4">
                {(jobs.length ? jobs.map((j)=>({id:j.id,title:j.prompt.slice(0,32),sub:j.status,src:j.video_url||""})) : [
                  {id:"1",title:t("projects.t1"),sub:t("projects.template"),src:COVERS[0]},
                  {id:"2",title:"Anime Hero",sub:t("projects.template"),src:COVERS[3]},
                  {id:"3",title:t("projects.t3"),sub:t("projects.template"),src:COVERS[1]},
                  {id:"4",title:t("projects.t4"),sub:t("projects.template"),src:COVERS[2]},
                ]).map((p)=>(
                  <article key={p.id} className="card project">
                    {isImageUrl(p.src) ? <img src={p.src} alt="" /> : p.src ? <video src={p.src} muted /> : <div className="thumb" />}
                    <div><strong>{p.title}</strong><small>{p.sub}</small></div>
                  </article>
                ))}
              </div>
            </>
          ) : null}

          {screen === "Nube" ? (
            <div className="card center-card">
              <h1>{t("nav.Nube")}</h1>
              <p className="muted">{t("cloud.sub")}</p>
              <div className="cloud-ico"><Cloud size={48} strokeWidth={1.4} aria-hidden /></div>
              <label className="btn lg">
                <Upload size={16} aria-hidden /> {t("cloud.upload")}
                <input hidden type="file" accept="video/*,image/*,audio/*" onChange={(e)=>{const f=e.target.files?.[0];e.target.value="";if(f)saveDeviceFile(f);}} />
              </label>
              <p className="muted small">{t("cloud.local")}</p>
              <div className="grid4" style={{marginTop:16}}>
                {files.map((f)=>(
                  <article key={f.id} className="card"><strong>{f.name}</strong><small>{f.type}</small></article>
                ))}
              </div>
            </div>
          ) : null}

          {screen === "Planes" || screen === "Pago" ? (
            <>
              <h1>{t("nav.Planes")}</h1>
              <p className="muted">{t("plans.sub")}</p>
              <div className="plans">
                {[
                  ["Basico","$4.99",t("plans.credits",{n:100}),t("plans.basic"),t("plans.emailSupport")],
                  ["Pro","$9.99",t("plans.credits",{n:500}),t("plans.all"),t("plans.prioritySupport")],
                  ["Ultra","$19.99",t("plans.credits",{n:"1,000"}),t("plans.premium"),t("plans.support247")],
                ].map(([name, price, a, b, c]) => (
                  <article key={name} className={name === "Pro" ? "card plan pop" : "card plan"}>
                    {name === "Pro" ? <span className="badge">{t("plans.popular")}</span> : null}
                    <h2>{name}</h2>
                    <p className="price">{price}<small>{t("plans.month")}</small></p>
                    <ul>
                      <li>{a}</li><li>{b}</li><li>{c}</li>
                    </ul>
                    {name === planActivo && profile?.stripe_customer_id ? (
                      <button className="btn-quiet wide" disabled={!!billingBusy} onClick={() => void openPortal()}>{t("plans.manage")}</button>
                    ) : (
                      <button className={name === planActivo ? "btn-quiet wide" : "btn wide"} disabled={!!billingBusy || (name === planActivo && !!profile?.is_creator)}
                        onClick={() => void startCheckout(name)}>{billingBusy === name ? t("plans.paying") : name === planActivo ? t("plans.current") : t("plans.choose", { name })}</button>
                    )}
                  </article>
                ))}
              </div>
              <p className="muted small">{t("plans.cancelAny")}</p>
              {notice ? <p className="notice">{notice}</p> : null}
            </>
          ) : null}

          {screen === "Cuenta" ? (
            <div className="card narrow-card">
              <h1>{t("account.title")}</h1>
              <div className="profile-row">
                <div className="avatar lg">{displayName.slice(0,1).toUpperCase()}</div>
                <div>
                  <strong>{displayName}</strong>
                  <p className="muted">{sessionEmail || t("account.noSession")}</p>
                  <span className="pill">{planLabel(profile?.plan || planActivo)}</span>
                  {profile?.plan_renews_at ? <p className="muted small">{t("plans.renews", { date: new Date(profile.plan_renews_at).toLocaleDateString(lang) })}</p> : null}
                </div>
              </div>
              <div className="stats3">
                <div><small>{t("account.projects")}</small><strong>{jobs.length}</strong></div>
                <div><small>{t("account.videos")}</small><strong>{jobs.filter((j)=>j.status==="completed").length}</strong></div>
                <div><small>{t("account.credits")}</small><strong>{creditsLabel}</strong></div>
              </div>
              <div className="settings">
                <h2>{t("account.settings")}</h2>
                <label className="settings-row" htmlFor="lang-settings">
                  <span><strong>{t("account.language")}</strong><small>{t("account.languageHelp")}</small></span>
                  {langPicker("lang-settings")}
                </label>
              </div>
              {notice && screen === "Cuenta" ? <p className="notice">{notice}</p> : null}
              {profile?.stripe_customer_id ? <button className="btn-quiet wide" disabled={!!billingBusy} onClick={() => void openPortal()}>{t("plans.manage")}</button> : null}
              {sessionEmail ? (
                <button className="btn wide" onClick={() => void handleLogout()}>{t("account.logout")}</button>
              ) : (
                <button className="btn wide" onClick={() => setScreen("Entrar")}>{t("auth.login")}</button>
              )}
              <div className="links">
                <button className="link" onClick={() => setScreen("Proyectos")}>{t("account.myProjects")}</button>
                <button className="link" onClick={() => openLegal("Términos")}>{t("account.terms")}</button>
                <button className="link" onClick={() => openLegal("Privacidad")}>{t("account.privacy")}</button>
                <button className="link" onClick={() => openLegal("Cookies")}>{t("account.cookies")}</button>
                <button className="link" onClick={() => setScreen("Soporte")}>{t("account.support")}</button>
              </div>
              {sessionEmail ? (
                <button className="link danger-link" disabled={billingBusy === "delete"} onClick={() => void deleteAccount()}>
                  {billingBusy === "delete" ? t("account.deleting") : t("account.delete")}</button>
              ) : null}
            </div>
          ) : null}

          {screen === "Soporte" ? (
            <div className="card narrow-card">
              <h1>{t("account.support")}</h1>
              <p className="muted">{t("support.text")}</p>
              <p><a className="link" href="mailto:payple9105@gmail.com">payple9105@gmail.com</a></p>
              <button className="btn" onClick={() => setScreen("Inicio")}>{t("common.back")}</button>
            </div>
          ) : null}

          {screen === "Términos" || screen === "Privacidad" || screen === "Cookies" ? (() => {
            const kind: LegalKind = screen === "Términos" ? "terms" : screen === "Privacidad" ? "privacy" : "cookies";
            const doc = legalDoc(kind, lang);
            return (
              <article className="card narrow-card legal">
                <h1>{doc.title}</h1>
                <p className="muted small">{t("legal.updated", { date: LEGAL_UPDATED })} · {t("legal.contact", { email: LEGAL_EMAIL })}</p>
                <p>{doc.intro}</p>
                {doc.sections.map(([h, ps]) => (
                  <section key={h}><h2>{h}</h2>{ps.map((x, i) => <p key={i}>{x}</p>)}</section>
                ))}
                <button className="btn" onClick={() => setScreen(legalBack === screen ? "Inicio" : legalBack)}>{t("common.back")}</button>
              </article>
            );
          })() : null}
        </section>
      </div>

      <CreditBurst burst={burst} />
      {!cookieOk ? (
        <div className="cookie-bar" role="region" aria-label={t("account.cookies")}>
          <p>{t("cookie.text")}</p>
          <div>
            <button className="link" onClick={() => openLegal("Cookies")}>{t("cookie.more")}</button>
            <button className="btn tiny" onClick={() => { setCookieOk(true); try { localStorage.setItem("somber-cookies-ok", "1"); } catch { /* ignorar */ } }}>{t("cookie.ok")}</button>
          </div>
        </div>
      ) : null}
      {sheetOpen ? (
        <div className="sheet-back" onClick={() => setSheetOpen(false)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <h2 id="sheet-title">{t("sheet.title")}</h2>
              <button className="sheet-close" aria-label="Cerrar" onClick={() => setSheetOpen(false)}><X size={20} aria-hidden /></button>
            </div>
            <div className="sheet-grid">
              {SHEET.map(({ id, label }) => {
                const I = ICONS[id];
                return (
                  <button key={id} onClick={() => go(id)}>
                    <img src={TOOL_THUMBS[id]} alt="" />
                    <span>{I ? <I size={18} strokeWidth={1.8} aria-hidden /> : null}{t(label)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
      <nav className="mobile">
        {([["Inicio","nav.Inicio"],["Asistente","mnav.Asistente"],["+","mnav.Crear"],["Comunidad","nav.Comunidad"],["Cuenta","nav.Cuenta"]] as const).map(([id,label])=>
          id === "+" ? (
            <button key={id} className="create-fab" aria-haspopup="dialog" aria-expanded={sheetOpen} onClick={()=>setSheetOpen((o)=>!o)}>
              <span className="fab"><Plus size={26} strokeWidth={2.4} aria-hidden /></span>
              <span>{t(label)}</span>
            </button>
          ) : (
            <button key={id} className={screen===id?"on":""} onClick={()=>go(id)}>
              {(() => { const I = ICONS[id]; return I ? <I size={20} strokeWidth={1.8} aria-hidden /> : null; })()}
              <span>{t(label)}</span>
            </button>
          ))}
      </nav>
    </div>
  );
}
