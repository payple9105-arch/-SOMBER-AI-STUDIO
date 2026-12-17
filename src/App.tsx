import { useEffect, useRef, useState } from "react";
import {
  LayoutGrid, MessageSquare, Clapperboard, Image as ImageIcon, Sparkles, Scissors, Music, Brush,
  FolderOpen, Cloud, CreditCard, User, Send, Upload, Download, Search, RotateCcw, BookOpen, ImagePlus, Users, Gift,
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
  ["Proyectos", "Mis proyectos"],
  ["Nube", "Nube"],
  ["Planes", "Planes y créditos"],
  ["Cuenta", "Cuenta"],
] as const;

const ICONS: Record<string, LucideIcon> = {
  Inicio: LayoutGrid, Asistente: MessageSquare, "Crear video": Clapperboard, Imagenes: ImagePlus, "Imagen a Video": ImageIcon,
  Anime: Brush, Historias: BookOpen, Comunidad: Users, Actividades: Gift, Editor: Scissors, Voces: Music, Proyectos: FolderOpen, Nube: Cloud,
  Planes: CreditCard, Cuenta: User,
};

type Screen = (typeof NAV)[number][0] | "Entrar" | "Soporte" | "Términos" | "Privacidad" | "Pago";

const base = import.meta.env.BASE_URL;
const COVERS = [`${base}gallery/hero.jpg`, `${base}gallery/neon.jpg`, `${base}gallery/mesa.jpg`, `${base}gallery/portrait.jpg`];
const STYLES = [["Cinemático","cinematico"],["Anime","anime"],["Cyberpunk","cyberpunk"],["Documental","documental"],["Noir","noir"]] as const;
const ANIME_STYLES = [["Shonen épico","shonen"],["Ghibli suave","ghibli"],["Noir urbano","noir"],["Mecha nocturno","mecha"],["Romance pastel","romance"]] as const;
const TOOLS = ["Asistente", "Crear video", "Imagenes", "Imagen a Video", "Anime", "Historias", "Comunidad", "Actividades", "Editor"] as const;

const FILTERS: Record<string, string> = {
  Glow: "drop-shadow(0 0 12px rgba(139,124,255,.6))", Blur: "blur(2px)",
  Neon: "hue-rotate(40deg) saturate(1.6)", "B/N": "grayscale(1)",
};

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
  const [sessionEmail, setSessionEmail] = useState("");
  const [files, setFiles] = useState<{ id: string; name: string; type: string; url: string }[]>([]);
  const [planActivo, setPlanActivo] = useState("Basico");
  const [planElegido, setPlanElegido] = useState("Pro");
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [apiOk, setApiOk] = useState<boolean | null>(null);
  const pollRef = useRef<number | null>(null);
  const [voice, setVoice] = useState("Femenina");
  const [animeOut, setAnimeOut] = useState<"Video" | "Imagen">("Video");
  const [i2vImage, setI2vImage] = useState("");
  const [enhancing, setEnhancing] = useState(false);
  const [adjust, setAdjust] = useState({ brillo: 100, contraste: 100, saturacion: 100 });
  const [effect, setEffect] = useState("");
  const [query, setQuery] = useState("");
  const [imagePreset, setImagePreset] = useState<ImagePreset | null>(null);

  const go = (target: Screen) => { setNotice(""); setScreen(target); };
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
    setPlanActivo(localStorage.getItem("somber-plan-activa") || "Basico");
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

  const editorFilter = `brightness(${adjust.brillo}%) contrast(${adjust.contraste}%) saturate(${adjust.saturacion}%) ${FILTERS[effect] || ""}`.trim();
  const editorVideo = result?.video_url || files.find((f) => f.type.startsWith("video/"))?.url || "";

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
          <div className="brand-row"><span className="logo-mark">S</span><strong>Somber AI Studio</strong></div>
          <div className="login-lang">{langPicker("lang-login")}</div>
          <h1>{modeAuth === "login" ? t("auth.login") : t("auth.register")}</h1>
          <label>{t("auth.email")}<input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required /></label>
          <label>{t("auth.password")}<input value={password} onChange={(e) => setPassword(e.target.value)} type="password" minLength={8} required /></label>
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
          <span className="logo-mark">S</span>
          <strong>Somber<small>AI Studio</small></strong>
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
            <small>{t("side.plan", { plan: profile?.plan || planActivo, credits: creditsLabel })}</small>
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
              <div className="hero">
                <img className="hero-img" src={COVERS[3]} alt="" />
                <div className="hero-copy">
                  <h1>{t("home.title")}</h1>
                  <p>{t("home.text")}</p>
                  <div className="hero-actions">
                    <button className="btn lg" onClick={() => setScreen("Crear video")}>{t("home.create")}</button>
                    <button className="btn-quiet lg" onClick={() => setScreen("Asistente")}>{t("home.talk")}</button>
                  </div>
                </div>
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
                      <span className="tool-ico">{I ? <I size={20} strokeWidth={1.7} aria-hidden /> : null}</span>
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
                      <img src={`${base}gallery/${file}.jpg`} alt="" onError={(e) => { (e.target as HTMLImageElement).style.opacity = "0.3"; }} />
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
                  <video className="preview" controls src={result.video_url} />
                ) : (
                  <div className={busy ? "preview empty working" : "preview empty"}>{busy ? t("create.working") : t("create.resultHere")}</div>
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
            <div className="editor">
              <div className="editor-top">
                <div>
                  <h1>{t("nav.Editor")}</h1>
                  <p className="muted">{t("editor.sub")}</p>
                </div>
                <div className="editor-actions">
                  <button className="ghost sm" onClick={() => { setAdjust({ brillo: 100, contraste: 100, saturacion: 100 }); setEffect(""); }}><RotateCcw size={14} aria-hidden /> {t("editor.reset")}</button>
                  {editorVideo ? (
                    <a className="btn" href={editorVideo} download="somber-video.mp4" target="_blank" rel="noreferrer"><Download size={16} aria-hidden /> {t("editor.download")}</a>
                  ) : (
                    <button className="btn" disabled><Download size={16} aria-hidden /> {t("editor.download")}</button>
                  )}
                </div>
              </div>
              <div className="editor-body">
                <div className="editor-lib">
                  <div className="row-between">
                    <p className="label">{t("editor.files")}</p>
                    <label className="btn tiny">{t("editor.import")}
                      <input hidden type="file" accept="video/*,image/*,audio/*" onChange={(e)=>{const f=e.target.files?.[0];e.target.value="";if(f)saveDeviceFile(f);}} />
                    </label>
                  </div>
                  <div className="lib-list">
                    {files.map((f)=>(
                      <button key={f.id} type="button" className="lib-item" onClick={() => { if (f.type.startsWith("video/")) setApiResult({ video_url: f.url }); }}>{f.name}</button>
                    ))}
                    {files.length===0 ? <p className="muted small">{t("editor.emptyLib")}</p> : null}
                  </div>
                </div>
                <div className="editor-stage">
                  {editorVideo ? (
                    <video className="preview" controls src={editorVideo} style={{ filter: editorFilter }} />
                  ) : (
                    <div className="preview empty">{t("editor.empty")}</div>
                  )}
                  <p className="muted small">{t("editor.note")}</p>
                </div>
                <div className="editor-props">
                  <p className="label">{t("editor.adjust")}</p>
                  {([["brillo","editor.brightness"],["contraste","editor.contrast"],["saturacion","editor.saturation"]] as const).map(([k, l]) => (
                    <label key={k}>{t(l)} <span>{adjust[k]}%</span>
                      <input type="range" min={0} max={200} value={adjust[k]} onChange={(e) => setAdjust((a) => ({ ...a, [k]: Number(e.target.value) }))} />
                    </label>
                  ))}
                  <p className="label">{t("editor.effects")}</p>
                  <div className="chips">{Object.keys(FILTERS).map((x)=>(
                      <button key={x} type="button" className={effect===x?"on":""} onClick={() => setEffect((c) => (c === x ? "" : x))}>{x === "B/N" ? t("editor.bw") : x}</button>
                    ))}</div>
                </div>
              </div>
            </div>
          ) : null}

          {screen === "Imagenes" ? (
            <ImageCreator
              loggedIn={!!sessionEmail && supabaseConfigured}
              onLogin={() => setScreen("Entrar")}
              onProfile={setProfile}
              onAnimate={(url) => { setI2vImage(url); setApiResult(null); setPrompt(""); go("Imagen a Video"); }}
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
            />
          ) : null}

          {screen === "Voces" ? (
            <div className="card narrow-card">
              <h1>{t("nav.Voces")}</h1>
              <p className="muted">{t("voices.sub")}</p>
              <p className="label">{t("voices.ai")}</p>
              <div className="voice-grid">
                {([["Masculina","voices.male"],["Femenina","voices.female"],["Clonada","voices.cloned"],["Robot","voices.robot"]] as const).map(([v, k])=>(
                  <button key={v} type="button" className={voice===v?"voice on":"voice"} onClick={()=>setVoice(v)}>
                    <Music size={18} aria-hidden />{t(k)}
                  </button>
                ))}
              </div>
              <p className="label">{t("voices.music")}</p>
              <div className="chips">{["Épica","Chill","Cyber","Ambient"].map((m)=>(
                  <button key={m} type="button">{m === "Épica" ? t("voices.epic") : m}</button>
                ))}</div>
              <button className="btn wide" disabled>{t("voices.soon")}</button>
            </div>
          ) : null}

          {screen === "Proyectos" ? (
            <>
              <div className="row-between">
                <h1>{t("nav.Proyectos")}</h1>
                <button className="btn" onClick={() => setScreen("Crear video")}>{t("projects.new")}</button>
              </div>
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
                    <button className={name === planActivo ? "btn-quiet wide" : "btn wide"} onClick={() => {
                      setPlanElegido(name);
                      localStorage.setItem("somber-plan-activa", name);
                      setPlanActivo(name);
                      setNotice(t("plans.chosen", { name }));
                    }}>{name === planActivo ? t("plans.current") : t("plans.choose", { name })}</button>
                  </article>
                ))}
              </div>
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
                  <span className="pill">{profile?.plan || planActivo}</span>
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
              {sessionEmail ? (
                <button className="btn wide" onClick={() => void handleLogout()}>{t("account.logout")}</button>
              ) : (
                <button className="btn wide" onClick={() => setScreen("Entrar")}>{t("auth.login")}</button>
              )}
              <div className="links">
                <button className="link" onClick={() => setScreen("Proyectos")}>{t("account.myProjects")}</button>
                <button className="link" onClick={() => setScreen("Términos")}>{t("account.terms")}</button>
                <button className="link" onClick={() => setScreen("Privacidad")}>{t("account.privacy")}</button>
                <button className="link" onClick={() => setScreen("Soporte")}>{t("account.support")}</button>
              </div>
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

          {screen === "Términos" || screen === "Privacidad" ? (
            <div className="card narrow-card">
              <h1>{screen === "Términos" ? t("legal.terms") : t("account.privacy")}</h1>
              <p className="muted">{t("legal.beta")}</p>
              <p>{screen === "Términos" ? t("legal.termsText") : t("legal.privacyText")}</p>
              <button className="btn" onClick={() => setScreen("Inicio")}>{t("common.back")}</button>
            </div>
          ) : null}
        </section>
      </div>

      <nav className="mobile">
        {([["Inicio","nav.Inicio"],["Asistente","mnav.Asistente"],["Crear video","mnav.Crear video"],["Imagenes","mnav.Imagenes"],["Historias","mnav.Historias"],["Cuenta","nav.Cuenta"]] as const).map(([id,label])=>(
          <button key={id} className={screen===id?"on":""} onClick={()=>go(id)}>
            {(() => { const I = ICONS[id]; return I ? <I size={20} strokeWidth={1.8} aria-hidden /> : null; })()}
            <span>{t(label)}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
