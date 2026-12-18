// Editor de vídeo con línea de tiempo (al estilo CapCut): clips, textos, música,
// locución, subtítulos automáticos, filtros, velocidad, dividir, reencuadre y exportar.
import { useEffect, useMemo, useRef, useState } from "react";
import { Captions, CloudUpload, Download, Film, FilePlus, FolderOpen, Image as ImageIcon, LayoutTemplate, Mic, Music, Pause, Play, Plus, Scissors, Sparkles, Trash2, Type, Upload, ArrowLeft, ArrowRight } from "lucide-react";
import { EditorEngine } from "./engine";
import {
  FILTER_PRESETS, MOTIONS, SIZE, TEMPLATES, TEXT_ANIMS, TEXT_STYLES, TRANSITIONS, applyTemplate, chunkCaption, clipLength, clipStart,
  extractAudio, newClip, splitAt, totalLength, uid,
  type AudioItem, type Aspect, type Clip, type Project, type Template, type TextItem,
} from "./model";
import { deleteProject, listProjects, openProject, saveProject, uploadLocalMedia, type CloudProject } from "../lib/projects";
import { paidGenerate } from "../lib/generate";
import { supabase, type Profile } from "../lib/supabase";
import { STORY_VOICES, LANG_CODES, LANGS, useI18n, voiceLang } from "../i18n";
import type { Key } from "../i18n/es";
import { communityError } from "../community/errors";
import { formatTime } from "../stories/player";
import { myRecentImages } from "../lib/community";

export type InboxItem = {
  kind: "video" | "image" | "music" | "voice"; src: string; name: string;
  trim?: [number, number]; // solo un tramo del vídeo (clips automáticos)
  captions?: { start: number; end: number; text: string }[]; // relativos al inicio del tramo
};
type Props = {
  loggedIn: boolean;
  onLogin: () => void;
  onProfile: (p: Profile) => void;
  inbox: InboxItem[];
  onInboxDone: () => void;
  generated: { url: string; name: string }[];
  openRequest?: { key: number; id: string } | null;
};
type Sel = { type: "clip" | "text" | "audio"; id: string } | null;

const STORAGE = "somber-editor-project";
const CLOUD = "somber-editor-cloud";
const TPL_ART: Record<Template["id"], string> = {
  viral: "linear-gradient(135deg,#ff4f8b,#8c7bff)", cine: "linear-gradient(135deg,#1d2b4a,#49d3e8)",
  vlog: "linear-gradient(135deg,#ffb26b,#ff6b8a)", memories: "linear-gradient(135deg,#c9a46a,#6b4f3a)",
  noir: "linear-gradient(135deg,#111,#8a8a8a)", energy: "linear-gradient(135deg,#00e0ff,#ffe14d)",
};

function loadCloud(): { id: string | null; name: string } {
  try { const c = JSON.parse(localStorage.getItem(CLOUD) || "null"); if (c && typeof c.name === "string") return { id: c.id ?? null, name: c.name }; } catch { /* nada */ }
  return { id: null, name: "" };
}
const EMPTY: Project = { aspect: "9:16", clips: [], texts: [], audios: [] };

function loadProject(): Project {
  try {
    const p = JSON.parse(localStorage.getItem(STORAGE) || "null") as Project | null;
    if (!p) return EMPTY;
    const keep = (s: string) => s.startsWith("https://");
    return { ...p, clips: p.clips.filter((c) => keep(c.src)), audios: p.audios.filter((a) => keep(a.src)) };
  } catch { return EMPTY; }
}

function mediaDuration(src: string, kind: "video" | "audio"): Promise<number> {
  return new Promise((resolve) => {
    const el = document.createElement(kind);
    el.preload = "metadata";
    el.onloadedmetadata = () => resolve(Number.isFinite(el.duration) ? el.duration : 5);
    el.onerror = () => resolve(5);
    el.src = src;
  });
}

async function uploadWav(blob: Blob): Promise<string> {
  if (!supabase) throw new Error("err.unavailable");
  const user = (await supabase.auth.getSession()).data.session?.user;
  if (!user) throw new Error("err.login");
  const path = `${user.id}/${uid()}.wav`;
  const { error } = await supabase.storage.from("uploads").upload(path, blob, { contentType: "audio/wav" });
  if (error) throw error;
  return supabase.storage.from("uploads").getPublicUrl(path).data.publicUrl;
}

export default function VideoEditor({ loggedIn, onLogin, onProfile, inbox, onInboxDone, generated, openRequest }: Props) {
  const { t, lang } = useI18n();
  const err = (e: unknown) => communityError(t, e);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<EditorEngine | null>(null);
  const [project, setProject] = useState<Project>(loadProject);
  const [sel, setSel] = useState<Sel>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [download, setDownload] = useState<{ url: string; name: string } | null>(null);
  const [dialog, setDialog] = useState<"" | "voice" | "music" | "projects">("");
  const [cloud, setCloud] = useState(loadCloud);
  const [projects, setProjects] = useState<CloudProject[] | null>(null);
  const [ttsText, setTtsText] = useState("");
  const [ttsVoice, setTtsVoice] = useState(STORY_VOICES[lang][0][0]);
  const [musicPrompt, setMusicPrompt] = useState("");
  const [musicSecs, setMusicSecs] = useState(30);
  const exportAbort = useRef<AbortController | null>(null);
  const recent = useMemo(() => myRecentImages(), []);
  const total = totalLength(project);

  // Motor
  useEffect(() => {
    if (!canvasRef.current) return;
    const e = new EditorEngine(canvasRef.current, project);
    e.setProject(project);
    e.onTick = (x) => setTime(x);
    e.onEnd = () => setPlaying(false);
    engineRef.current = e;
    return () => e.destroy();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    engineRef.current?.setProject(project);
    try {
      const keep = (s: string) => s.startsWith("https://");
      localStorage.setItem(STORAGE, JSON.stringify({ ...project, clips: project.clips.filter((c) => keep(c.src)), audios: project.audios.filter((a) => keep(a.src)) }));
    } catch { /* sin espacio */ }
  }, [project]);
  useEffect(() => () => { if (download) URL.revokeObjectURL(download.url); }, [download]);
  useEffect(() => { try { localStorage.setItem(CLOUD, JSON.stringify(cloud)); } catch { /* nada */ } }, [cloud]);

  // Lo que llega desde otras pantallas (música, voces, vídeos generados…)
  useEffect(() => {
    if (!inbox.length) return;
    void (async () => { for (const it of inbox) await addMedia(it.kind, it.src, it.name, it); onInboxDone(); })();
  }, [inbox]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (fn: (p: Project) => Project) => setProject((p) => fn(p));

  async function addMedia(kind: InboxItem["kind"] | "file", src: string, name: string, extra?: Pick<InboxItem, "trim" | "captions">) {
    if (kind === "video" || kind === "image") {
      const dur = kind === "video" ? await mediaDuration(src, "video") : 0;
      const c = newClip(kind, src, name, dur);
      if (kind === "video" && extra?.trim) {
        c.in = Math.max(0, Math.min(extra.trim[0], dur - 0.3));
        c.out = Math.max(c.in + 0.3, Math.min(extra.trim[1], dur));
      }
      update((p) => {
        const at = p.clips.reduce((n, x) => n + clipLength(x), 0);
        const caps: TextItem[] = (extra?.captions || []).flatMap((cap) =>
          chunkCaption({ id: uid(), text: cap.text, start: at + cap.start, end: at + cap.end, pos: "center", size: "m", style: "tiktok", color: "#ffffff", caption: true, anim: "pop" }));
        return { ...p, clips: [...p.clips, c], texts: [...p.texts, ...caps] };
      });
      setSel({ type: "clip", id: c.id });
    } else {
      const dur = await mediaDuration(src, "audio");
      const a: AudioItem = { id: uid(), kind: kind === "file" ? "file" : kind, src, name, start: kind === "voice" ? engineRef.current?.t ?? 0 : 0, in: 0, length: dur, srcDuration: dur, volume: kind === "music" ? 0.6 : 1, fade: kind === "music" };
      update((p) => ({ ...p, audios: [...p.audios, a] }));
      setSel({ type: "audio", id: a.id });
    }
  }

  // En orden: si no, una imagen (rápida) adelantaría a un vídeo (lento de leer).
  async function importFiles(files: File[]) {
    for (const f of files) {
      const kind = f.type.startsWith("video/") ? "video" : f.type.startsWith("image/") ? "image" : f.type.startsWith("audio/") ? "file" : null;
      if (!kind) { setNotice(t("ed.badFile")); continue; }
      await addMedia(kind, URL.createObjectURL(f), f.name);
    }
  }

  function togglePlay() {
    const e = engineRef.current; if (!e) return;
    if (e.playing) { e.pause(); setPlaying(false); } else { e.play(); setPlaying(true); }
  }
  function seek(x: number) { const c = Math.max(0, Math.min(x, total)); engineRef.current?.seek(c); setTime(c); }

  function split() {
    const next = splitAt(project, time);
    if (!next) { setNotice(t("ed.cantSplit")); return; }
    setProject(next); setNotice("");
  }

  function addText(caption = false, text = t("ed.newText"), start = time, end = time + 3) {
    const x: TextItem = { id: uid(), text, start, end: Math.max(start + 0.5, end), pos: caption ? "bottom" : "center", size: caption ? "s" : "l", style: caption ? "box" : "outline", color: "#ffffff", caption };
    update((p) => ({ ...p, texts: [...p.texts, x] }));
    if (!caption) setSel({ type: "text", id: x.id });
  }

  async function autoCaptions() {
    if (!loggedIn) { onLogin(); return; }
    const videos = project.clips.map((c, i) => ({ c, start: clipStart(project, i) })).filter((x) => x.c.kind === "video");
    if (!videos.length) { setNotice(t("ed.needVideo")); return; }
    setBusy("captions"); setNotice(t("ed.captionsWorking"));
    // Un vídeo partido en varios clips se transcribe una sola vez (1 crédito por vídeo)
    // y luego cada subtítulo se coloca en el clip que muestra ese momento.
    const bySrc = new Map<string, typeof videos>();
    for (const v of videos) bySrc.set(v.c.src, [...(bySrc.get(v.c.src) || []), v]);
    let added = 0;
    try {
      const all: TextItem[] = [];
      for (const [src, parts] of bySrc) {
        const from = Math.min(...parts.map((x) => x.c.in));
        const to = Math.max(...parts.map((x) => x.c.out));
        const wav = await extractAudio(src, from, to);
        if (!wav) continue;
        const url = await uploadWav(wav);
        const r = await paidGenerate("captions", { audio: url, lang }, `captions ${parts[0].c.name}`);
        if (r.profile) onProfile(r.profile);
        for (const cap of r.captions || []) {
          const a = from + cap.start, b = from + cap.end;
          for (const { c, start } of parts) {
            const s0 = Math.max(a, c.in), s1 = Math.min(b, c.out);
            if (s1 - s0 < 0.15) continue;
            all.push({ id: uid(), text: cap.text, start: start + (s0 - c.in) / c.speed, end: start + (s1 - c.in) / c.speed, pos: "bottom", size: "s", style: "box", color: "#ffffff", caption: true });
          }
        }
      }
      added = all.length;
      if (added) update((p) => ({ ...p, texts: [...p.texts.filter((x) => !x.caption), ...all] }));
      setNotice(added ? t("ed.captionsDone", { n: added }) : t("ed.captionsNone"));
    } catch (e) { setNotice(err(e)); } finally { setBusy(""); }
  }

  async function genVoice() {
    if (!loggedIn) { onLogin(); return; }
    if (!ttsText.trim()) return;
    setBusy("voice");
    try {
      const r = await paidGenerate("voice", { text: ttsText.trim(), voice: ttsVoice, lang: voiceLang(ttsVoice) }, ttsText.slice(0, 60));
      if (r.profile) onProfile(r.profile);
      await addMedia("voice", r.url, ttsText.slice(0, 30));
      setDialog(""); setTtsText("");
    } catch (e) { setNotice(err(e)); } finally { setBusy(""); }
  }

  async function genMusic() {
    if (!loggedIn) { onLogin(); return; }
    if (musicPrompt.trim().length < 3) return;
    setBusy("music");
    try {
      const r = await paidGenerate("music", { prompt: musicPrompt.trim(), seconds: musicSecs }, musicPrompt.slice(0, 60));
      if (r.profile) onProfile(r.profile);
      await addMedia("music", r.url, musicPrompt.slice(0, 30));
      setDialog("");
    } catch (e) { setNotice(err(e)); } finally { setBusy(""); }
  }

  function pickTemplate(tpl: Template) {
    update((p) => applyTemplate(p, tpl));
    setNotice(t("ed.tpl.applied", { name: t(`ed.tpl.${tpl.id}` as Key) }));
  }

  function tiktokCaptions() {
    if (!project.texts.some((x) => x.caption)) { setNotice(t("ed.needCaptions")); return; }
    update((p) => ({ ...p, texts: p.texts.flatMap((x) => (x.caption ? chunkCaption({ ...x, style: "tiktok", size: "m", pos: "center", anim: "pop" }) : [x])) }));
    setNotice(t("ed.tiktokDone"));
  }

  async function saveCloud() {
    if (!loggedIn) { onLogin(); return; }
    if (!project.clips.length && !project.audios.length) return;
    setBusy("save"); setNotice("");
    try {
      const ready = await uploadLocalMedia(project, (d, n) => { if (n) setNotice(t("ed.saving", { done: d, total: n })); });
      setProject(ready);
      const name = cloud.name.trim() || t("ed.untitled");
      const id = await saveProject(cloud.id, name, ready);
      setCloud({ id, name });
      setProjects(null);
      setNotice(t("ed.saved"));
    } catch (e) { setNotice(err(e)); } finally { setBusy(""); }
  }

  async function showProjects() {
    if (dialog === "projects") { setDialog(""); return; }
    if (!loggedIn) { onLogin(); return; }
    setDialog("projects");
    try { setProjects(await listProjects()); } catch (e) { setNotice(err(e)); setProjects([]); }
  }

  async function openCloud(id: string) {
    setBusy("open");
    try {
      const r = await openProject(id);
      engineRef.current?.pause(); setPlaying(false);
      setProject({ ...EMPTY, ...r.data }); setCloud({ id, name: r.name }); setSel(null); seek(0); setDialog(""); setNotice("");
    } catch (e) { setNotice(err(e)); } finally { setBusy(""); }
  }

  async function removeCloud(p: CloudProject) {
    if (!window.confirm(t("ed.confirmDelete", { name: p.name }))) return;
    try {
      await deleteProject(p.id);
      setProjects((l) => (l || []).filter((x) => x.id !== p.id));
      if (cloud.id === p.id) setCloud({ id: null, name: cloud.name });
    } catch (e) { setNotice(err(e)); }
  }

  // Abrir un proyecto pedido desde «Mis proyectos».
  useEffect(() => { if (openRequest && loggedIn) void openCloud(openRequest.id); }, [openRequest?.key, loggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  function newProject() {
    if ((project.clips.length || project.texts.length || project.audios.length) && !window.confirm(t("ed.confirmNew"))) return;
    engineRef.current?.pause(); setPlaying(false);
    setProject(EMPTY); setCloud({ id: null, name: "" }); setSel(null); seek(0); setNotice("");
  }

  async function doExport() {
    const e = engineRef.current; if (!e || !project.clips.length) return;
    setNotice(""); setDownload(null); setBusy("export"); setPlaying(true);
    const ctrl = new AbortController(); exportAbort.current = ctrl;
    try {
      const { blob, ext } = await e.record(ctrl.signal);
      setDownload({ url: URL.createObjectURL(blob), name: `somber-edit.${ext}` });
    } catch (x) {
      if ((x as Error).name !== "AbortError") setNotice(err(x));
    } finally { setBusy(""); setPlaying(false); }
  }

  const clip = sel?.type === "clip" ? project.clips.find((c) => c.id === sel.id) : undefined;
  const text = sel?.type === "text" ? project.texts.find((x) => x.id === sel.id) : undefined;
  const aud = sel?.type === "audio" ? project.audios.find((a) => a.id === sel.id) : undefined;
  const setClip = (patch: Partial<Clip>) => clip && update((p) => ({ ...p, clips: p.clips.map((c) => (c.id === clip.id ? { ...c, ...patch } : c)) }));
  const setText = (patch: Partial<TextItem>) => text && update((p) => ({ ...p, texts: p.texts.map((x) => (x.id === text.id ? { ...x, ...patch } : x)) }));
  const setAud = (patch: Partial<AudioItem>) => aud && update((p) => ({ ...p, audios: p.audios.map((a) => (a.id === aud.id ? { ...a, ...patch } : a)) }));
  const scale = Math.max(total, 10);
  const pct = (x: number) => `${(100 * x) / scale}%`;
  const [W, H] = SIZE[project.aspect];

  return (
    <div className="veditor">
      <div className="ve-top">
        <div>
          <h1>{t("nav.Editor")}</h1>
          <p className="muted">{t("ed.sub")}</p>
        </div>
        <div className="ve-top-actions">
          <input className="ve-name" value={cloud.name} maxLength={80} placeholder={t("ed.untitled")} aria-label={t("ed.projName")} onChange={(e) => setCloud((c) => ({ ...c, name: e.target.value }))} />
          <button className="ghost sm" onClick={newProject} disabled={!!busy}><FilePlus size={14} aria-hidden /> {t("ed.newProject")}</button>
          <button className="ghost sm" onClick={() => void showProjects()} aria-expanded={dialog === "projects"}><FolderOpen size={14} aria-hidden /> {t("ed.projects")}</button>
          <button className="ghost sm" onClick={() => void saveCloud()} disabled={!!busy || (!project.clips.length && !project.audios.length)}><CloudUpload size={14} aria-hidden /> {busy === "save" ? t("img.working") : t("ed.save")}</button>
          <div className="chips" role="radiogroup" aria-label={t("common.format")}>
            {(["9:16", "16:9", "1:1"] as Aspect[]).map((a) => <button key={a} className={project.aspect === a ? "on" : ""} onClick={() => update((p) => ({ ...p, aspect: a }))}>{a}</button>)}
          </div>
          {busy === "export" ? (
            <button className="ghost" onClick={() => exportAbort.current?.abort()}>{t("view.cancelRec", { time: formatTime(time) })}</button>
          ) : (
            <button className="btn" disabled={!project.clips.length || !!busy} onClick={() => void doExport()}><Download size={16} aria-hidden /> {t("ed.export")}</button>
          )}
          {download ? <a className="btn" href={download.url} download={download.name}>{t("view.download", { name: download.name })}</a> : null}
        </div>
      </div>
      {notice ? <p className="notice" role="status">{notice}</p> : null}
      {dialog === "projects" ? (
        <div className="card ve-projects">
          <p className="label">{t("ed.projects")}</p>
          {projects === null ? <p className="muted small">{t("img.working")}</p> : projects.length === 0 ? <p className="muted small">{t("ed.noProjects")}</p> : (
            <div className="ve-proj-list">
              {projects.map((p) => (
                <div key={p.id} className={`ve-proj${cloud.id === p.id ? " on" : ""}`}>
                  <button className="ve-proj-open" onClick={() => void openCloud(p.id)} disabled={busy === "open"}>
                    {p.cover ? <img src={p.cover} alt="" /> : <span className="ve-proj-ph"><Film size={18} aria-hidden /></span>}
                    <span><strong>{p.name}</strong><small>{new Date(p.updated_at).toLocaleString(lang)}</small></span>
                  </button>
                  <button className="ghost sm" aria-label={`${t("common.delete")}: ${p.name}`} onClick={() => void removeCloud(p)}><Trash2 size={14} aria-hidden /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      <div className="ve-body">
        <aside className="ve-lib card">
          <p className="label"><LayoutTemplate size={13} aria-hidden /> {t("ed.templates")}</p>
          <div className="ve-tpls">
            {TEMPLATES.map((tpl) => (
              <button key={tpl.id} className="ve-tpl" style={{ background: TPL_ART[tpl.id] }} onClick={() => pickTemplate(tpl)} disabled={!project.clips.length && !project.texts.length}>
                {t(`ed.tpl.${tpl.id}` as Key)}
              </button>
            ))}
          </div>
          <p className="muted small">{t("ed.tplHelp")}</p>
          <p className="label">{t("ed.media")}</p>
          <label className="btn-quiet sm upload-btn"><Upload size={14} aria-hidden /> {t("ed.import")}
            <input hidden type="file" accept="video/*,image/*,audio/*" multiple onChange={(e) => { void importFiles(Array.from(e.target.files || [])); e.target.value = ""; }} />
          </label>
          {generated.length ? (
            <>
              <p className="label"><Film size={13} aria-hidden /> {t("ed.generated")}</p>
              <div className="ve-lib-list">{generated.map((g) => <button key={g.url} className="lib-item" onClick={() => void addMedia(/\.(png|jpe?g|webp)(\?|$)/i.test(g.url) ? "image" : "video", g.url, g.name)}><Plus size={12} aria-hidden /> {g.name}</button>)}</div>
            </>
          ) : null}
          {recent.length ? (
            <>
              <p className="label"><ImageIcon size={13} aria-hidden /> {t("ed.yourImages")}</p>
              <div className="pick-grid">{recent.slice(0, 12).map((r) => <button key={r.url} onClick={() => void addMedia("image", r.url, r.prompt.slice(0, 30))}><img src={r.url} alt="" /></button>)}</div>
            </>
          ) : null}
          <p className="muted small">{t("ed.libHelp")}</p>
        </aside>

        <div className="ve-stage">
          <div className={`ve-canvas a${project.aspect.replace(":", "x")}`}>
            <canvas ref={canvasRef} width={W} height={H} />
            {!project.clips.length ? <div className="ve-empty">{t("ed.empty")}</div> : null}
          </div>
          <div className="ve-controls">
            <button className="btn icon" onClick={togglePlay} disabled={!project.clips.length || busy === "export"} aria-label={playing ? t("view.pause") : t("view.play")}>{playing ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}</button>
            <span className="muted small">{formatTime(time)} / {formatTime(total)}</span>
            <div className="ve-tools">
              <button className="ghost sm" onClick={split} disabled={!project.clips.length}><Scissors size={14} aria-hidden /> {t("ed.split")}</button>
              <button className="ghost sm" onClick={() => addText()}><Type size={14} aria-hidden /> {t("ed.text")}</button>
              <button className="ghost sm" onClick={() => void autoCaptions()} disabled={!!busy}><Captions size={14} aria-hidden /> {busy === "captions" ? t("img.working") : t("ed.captions")}</button>
              <button className="ghost sm" onClick={tiktokCaptions} disabled={!!busy}><Sparkles size={14} aria-hidden /> {t("ed.tiktokCaps")}</button>
              <button className="ghost sm" onClick={() => setDialog(dialog === "voice" ? "" : "voice")}><Mic size={14} aria-hidden /> {t("ed.voiceover")}</button>
              <button className="ghost sm" onClick={() => setDialog(dialog === "music" ? "" : "music")}><Music size={14} aria-hidden /> {t("ed.music")}</button>
            </div>
          </div>

          {dialog === "voice" ? (
            <div className="card ve-dialog">
              <p className="label">{t("ed.voiceoverTitle")}</p>
              <textarea value={ttsText} maxLength={1500} onChange={(e) => setTtsText(e.target.value)} placeholder={t("ed.voiceoverPh")} />
              <div className="row-between">
                <select value={ttsVoice} onChange={(e) => setTtsVoice(e.target.value)} aria-label={t("story.voice")}>
                  {[lang, ...LANG_CODES.filter((l) => l !== lang)].map((l) => <optgroup key={l} label={LANGS[l]["lang.name"]}>{STORY_VOICES[l].map(([v, k, n]) => <option key={v} value={v}>{`${n} (${t(k)})`}</option>)}</optgroup>)}
                </select>
                <button className="btn" disabled={busy === "voice" || !ttsText.trim()} onClick={() => void genVoice()}>{busy === "voice" ? t("img.working") : t("ed.addVoice")}</button>
              </div>
              <p className="muted small">{t("ed.voiceCost")}</p>
            </div>
          ) : null}
          {dialog === "music" ? (
            <div className="card ve-dialog">
              <p className="label">{t("ed.musicTitle")}</p>
              <input value={musicPrompt} maxLength={500} onChange={(e) => setMusicPrompt(e.target.value)} placeholder={t("ed.musicPh")} />
              <div className="chips">{t("ed.musicIdeas").split("|").map((m) => <button key={m} onClick={() => setMusicPrompt(m)}>{m}</button>)}</div>
              <div className="row-between">
                <label className="field inline">{t("common.duration")}: {musicSecs}s<input type="range" min={5} max={47} value={musicSecs} onChange={(e) => setMusicSecs(Number(e.target.value))} /></label>
                <button className="btn" disabled={busy === "music" || musicPrompt.trim().length < 3} onClick={() => void genMusic()}>{busy === "music" ? t("img.working") : t("ed.addMusic")}</button>
              </div>
              <p className="muted small">{t("ed.musicCost")}</p>
            </div>
          ) : null}

          <div className="ve-timeline card" aria-label={t("ed.timeline")}>
            <input className="ve-scrub" type="range" min={0} max={scale} step={0.05} value={Math.min(time, total)} onChange={(e) => seek(Number(e.target.value))} aria-label={t("view.position")} />
            <div className="ve-track" aria-label={t("ed.trackClips")}>
              {project.clips.map((c, i) => (
                <button key={c.id} className={`ve-item clip${sel?.id === c.id ? " on" : ""}`} style={{ left: pct(clipStart(project, i)), width: pct(clipLength(c)) }} onClick={() => { setSel({ type: "clip", id: c.id }); seek(clipStart(project, i)); }} title={c.name}>
                  {c.kind === "video" ? <Film size={12} aria-hidden /> : <ImageIcon size={12} aria-hidden />}<span>{c.name}</span>
                </button>
              ))}
            </div>
            <div className="ve-track" aria-label={t("ed.trackText")}>
              {project.texts.map((x) => (
                <button key={x.id} className={`ve-item text${x.caption ? " cap" : ""}${sel?.id === x.id ? " on" : ""}`} style={{ left: pct(x.start), width: pct(x.end - x.start) }} onClick={() => { setSel({ type: "text", id: x.id }); seek(x.start); }} title={x.text}><span>{x.text}</span></button>
              ))}
            </div>
            <div className="ve-track" aria-label={t("ed.trackAudio")}>
              {project.audios.map((a) => (
                <button key={a.id} className={`ve-item audio${sel?.id === a.id ? " on" : ""}`} style={{ left: pct(a.start), width: pct(a.length) }} onClick={() => setSel({ type: "audio", id: a.id })} title={a.name}>
                  {a.kind === "voice" ? <Mic size={12} aria-hidden /> : <Music size={12} aria-hidden />}<span>{a.name}</span>
                </button>
              ))}
            </div>
            <div className="ve-playhead" style={{ left: `calc(12px + (100% - 24px) * ${Math.min(time, scale) / scale})` }} />
          </div>
        </div>

        <aside className="ve-props card">
          {!sel || (!clip && !text && !aud) ? <p className="muted small">{t("ed.selectHelp")}</p> : null}
          {clip ? (
            <>
              <p className="label">{clip.kind === "video" ? t("ed.videoClip") : t("ed.imageClip")}</p>
              {clip.kind === "video" ? (
                <>
                  <label className="field">{t("ed.trimStart")}: {clip.in.toFixed(1)}s<input type="range" min={0} max={Math.max(0.1, clip.srcDuration)} step={0.1} value={clip.in} onChange={(e) => { const v = Math.min(Number(e.target.value), clip.out - 0.3); setClip({ in: Math.max(0, v) }); }} /></label>
                  <label className="field">{t("ed.trimEnd")}: {clip.out.toFixed(1)}s<input type="range" min={0} max={Math.max(0.1, clip.srcDuration)} step={0.1} value={clip.out} onChange={(e) => { const v = Math.max(Number(e.target.value), clip.in + 0.3); setClip({ out: Math.min(clip.srcDuration, v) }); }} /></label>
                  <p className="label">{t("ed.speed")}</p>
                  <div className="chips">{[0.5, 1, 1.5, 2].map((s) => <button key={s} className={clip.speed === s ? "on" : ""} onClick={() => setClip({ speed: s })}>{s}×</button>)}</div>
                  <label className="field">{t("ed.volume")}: {Math.round(clip.volume * 100)}%<input type="range" min={0} max={1} step={0.05} value={clip.volume} onChange={(e) => setClip({ volume: Number(e.target.value) })} /></label>
                </>
              ) : (
                <label className="field">{t("common.duration")}: {clip.imageDuration.toFixed(1)}s<input type="range" min={0.5} max={15} step={0.5} value={clip.imageDuration} onChange={(e) => setClip({ imageDuration: Number(e.target.value) })} /></label>
              )}
              <p className="label">{t("editor.effects")}</p>
              <div className="chips">{Object.keys(FILTER_PRESETS).map((f) => <button key={f || "none"} className={clip.filters.preset === f ? "on" : ""} onClick={() => setClip({ filters: { ...clip.filters, preset: f } })}>{f ? (f === "B/N" ? t("editor.bw") : f) : t("img.noStyle")}</button>)}</div>
              {([["brightness", "editor.brightness"], ["contrast", "editor.contrast"], ["saturation", "editor.saturation"]] as const).map(([k, l]) => (
                <label key={k} className="field">{t(l)}: {clip.filters[k]}%<input type="range" min={0} max={200} value={clip.filters[k]} onChange={(e) => setClip({ filters: { ...clip.filters, [k]: Number(e.target.value) } })} /></label>
              ))}
              <p className="label">{t("ed.transition")}</p>
              <div className="chips">{TRANSITIONS.map((x) => <button key={x} className={(clip.transition || "none") === x ? "on" : ""} onClick={() => setClip({ transition: x })}>{t(`ed.tr.${x}` as Key)}</button>)}</div>
              <p className="label">{t("ed.motion")}</p>
              <div className="chips">{MOTIONS.map((x) => <button key={x} className={(clip.motion || "none") === x ? "on" : ""} onClick={() => setClip({ motion: x })}>{t(`ed.mo.${x}` as Key)}</button>)}</div>
              <p className="label">{t("ed.reframe")}</p>
              <div className="chips">{(["cover", "contain"] as const).map((x) => <button key={x} className={clip.fit === x ? "on" : ""} onClick={() => setClip({ fit: x })}>{t(`ed.fit.${x}` as Key)}</button>)}</div>
              <div className="ve-prop-actions">
                <button className="ghost sm" onClick={() => update((p) => { const i = p.clips.findIndex((c) => c.id === clip.id); if (i <= 0) return p; const cs = [...p.clips]; [cs[i - 1], cs[i]] = [cs[i], cs[i - 1]]; return { ...p, clips: cs }; })} aria-label={t("ed.moveLeft")}><ArrowLeft size={14} aria-hidden /></button>
                <button className="ghost sm" onClick={() => update((p) => { const i = p.clips.findIndex((c) => c.id === clip.id); if (i < 0 || i >= p.clips.length - 1) return p; const cs = [...p.clips]; [cs[i + 1], cs[i]] = [cs[i], cs[i + 1]]; return { ...p, clips: cs }; })} aria-label={t("ed.moveRight")}><ArrowRight size={14} aria-hidden /></button>
                <button className="ghost sm" onClick={() => { update((p) => ({ ...p, clips: p.clips.filter((c) => c.id !== clip.id) })); setSel(null); }}><Trash2 size={14} aria-hidden /> {t("common.delete")}</button>
              </div>
            </>
          ) : null}
          {text ? (
            <>
              <p className="label">{text.caption ? t("ed.caption") : t("ed.text")}</p>
              <textarea value={text.text} maxLength={300} onChange={(e) => setText({ text: e.target.value })} />
              <div className="ve-two">
                <label className="field">{t("ed.from")}<input type="number" min={0} step={0.1} value={Number(text.start.toFixed(1))} onChange={(e) => setText({ start: Math.max(0, Number(e.target.value)) })} /></label>
                <label className="field">{t("ed.to")}<input type="number" min={0} step={0.1} value={Number(text.end.toFixed(1))} onChange={(e) => setText({ end: Math.max(text.start + 0.3, Number(e.target.value)) })} /></label>
              </div>
              <p className="label">{t("ed.position")}</p>
              <div className="chips">{(["top", "center", "bottom"] as const).map((x) => <button key={x} className={text.pos === x ? "on" : ""} onClick={() => setText({ pos: x })}>{t(`ed.pos.${x}` as Key)}</button>)}</div>
              <p className="label">{t("ed.size")}</p>
              <div className="chips">{(["s", "m", "l"] as const).map((x) => <button key={x} className={text.size === x ? "on" : ""} onClick={() => setText({ size: x })}>{x.toUpperCase()}</button>)}</div>
              <p className="label">{t("common.style")}</p>
              <div className="chips">{TEXT_STYLES.map((x) => <button key={x} className={text.style === x ? "on" : ""} onClick={() => setText({ style: x })}>{t(`ed.ts.${x}` as Key)}</button>)}</div>
              <p className="label">{t("ed.anim")}</p>
              <div className="chips">{TEXT_ANIMS.map((x) => <button key={x} className={(text.anim || "none") === x ? "on" : ""} onClick={() => setText({ anim: x })}>{t(`ed.an.${x}` as Key)}</button>)}</div>
              <div className="ve-colors">{["#ffffff", "#ffe14d", "#8c7bff", "#49d3e8", "#ff6b8a", "#000000"].map((c) => <button key={c} style={{ background: c }} className={text.color === c ? "on" : ""} onClick={() => setText({ color: c })} aria-label={c} />)}</div>
              <div className="ve-prop-actions">
                <button className="ghost sm" onClick={() => { update((p) => ({ ...p, texts: p.texts.filter((x) => x.id !== text.id) })); setSel(null); }}><Trash2 size={14} aria-hidden /> {t("common.delete")}</button>
                {text.caption ? <button className="ghost sm" onClick={() => { update((p) => ({ ...p, texts: p.texts.filter((x) => !x.caption) })); setSel(null); }}>{t("ed.deleteCaptions")}</button> : null}
              </div>
            </>
          ) : null}
          {aud ? (
            <>
              <p className="label">{aud.kind === "voice" ? t("ed.voiceover") : t("ed.music")} · {aud.name}</p>
              <label className="field">{t("ed.startAt")}: {aud.start.toFixed(1)}s<input type="range" min={0} max={Math.max(1, total)} step={0.1} value={aud.start} onChange={(e) => setAud({ start: Number(e.target.value) })} /></label>
              <label className="field">{t("ed.length")}: {aud.length.toFixed(1)}s<input type="range" min={0.5} max={Math.max(0.5, aud.srcDuration - aud.in)} step={0.1} value={aud.length} onChange={(e) => setAud({ length: Number(e.target.value) })} /></label>
              <label className="field">{t("ed.volume")}: {Math.round(aud.volume * 100)}%<input type="range" min={0} max={1} step={0.05} value={aud.volume} onChange={(e) => setAud({ volume: Number(e.target.value) })} /></label>
              <label className="check"><input type="checkbox" checked={aud.fade} onChange={(e) => setAud({ fade: e.target.checked })} /> {t("ed.fadeAudio")}</label>
              <button className="ghost sm" onClick={() => { update((p) => ({ ...p, audios: p.audios.filter((a) => a.id !== aud.id) })); setSel(null); }}><Trash2 size={14} aria-hidden /> {t("common.delete")}</button>
            </>
          ) : null}
        </aside>
      </div>
      <p className="muted small">{t("ed.exportHelp")}</p>
    </div>
  );
}
