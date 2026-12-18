// Estudio IA: avatar que habla, clips automáticos de un vídeo largo y doblaje a otro idioma.
// Los precios del avatar y del doblaje los calcula (y exige) el servidor; aquí solo se muestran.
import { useEffect, useMemo, useRef, useState } from "react";
import { GenLoader } from "../Brand";
import { Clapperboard, Download, Languages, Scissors, Upload, UserRound, Wand2 } from "lucide-react";
import { API_URL, apiPost, paidGenerate, type Caption } from "../lib/generate";
import { uploadToBucket } from "../lib/projects";
import type { Profile } from "../lib/supabase";
import { LANG_CODES, LANGS, STORY_VOICES, useI18n } from "../i18n";
import type { Key } from "../i18n/es";
import { communityError } from "../community/errors";
import { myRecentImages } from "../lib/community";
import { extractAudio } from "../editor/model";
import { formatTime } from "../stories/player";
import type { InboxItem } from "../editor/VideoEditor";

type Tab = "avatar" | "clips" | "dub";
type Props = { loggedIn: boolean; onLogin: () => void; onProfile: (p: Profile) => void; toEditor: (items: InboxItem[]) => void };
type Costs = { avatar_per_sec: number; avatar_chars_per_sec: number; avatar_max_chars: number; dub_per_min: number; dub_max_sec: number };
type Clip = { start: number; end: number; title: string; why: string };

const DEFAULT_COSTS: Costs = { avatar_per_sec: 3, avatar_chars_per_sec: 14, avatar_max_chars: 280, dub_per_min: 30, dub_max_sec: 120 };
const DUB_LANGS = ["es", "en", "pt", "fr", "de", "it", "ja", "zh", "ko", "ar", "hi", "ru", "nl", "pl", "tr"];
const CLIP_MAX_SEC = 600;

function mediaDuration(src: string): Promise<number> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => resolve(Number.isFinite(v.duration) ? v.duration : 0);
    v.onerror = () => resolve(0);
    v.src = src;
  });
}

async function save(url: string, name: string) {
  try {
    const blob = await (await fetch(url)).blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch { window.open(url, "_blank", "noopener"); }
}

export default function AiStudio({ loggedIn, onLogin, onProfile, toEditor }: Props) {
  const { t, lang } = useI18n();
  const err = (e: unknown) => communityError(t, e);
  const [tab, setTab] = useState<Tab>("avatar");
  const [costs, setCosts] = useState<Costs>(DEFAULT_COSTS);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    fetch(`${API_URL}/costs`).then((r) => (r.ok ? r.json() : null)).then((c) => { if (c && typeof c.avatar_per_sec === "number") setCosts({ ...DEFAULT_COSTS, ...c }); }).catch(() => {});
    return () => abort.current?.abort();
  }, []);

  // ── Avatar ──
  const recent = useMemo(() => myRecentImages(), []);
  const [face, setFace] = useState<{ src: string; file?: File } | null>(null);
  const [say, setSay] = useState("");
  const [voice, setVoice] = useState(STORY_VOICES[lang][0][0]);
  const [avatarUrl, setAvatarUrl] = useState("");
  const avatarSecs = Math.max(3, Math.ceil(say.trim().length / costs.avatar_chars_per_sec));
  const avatarCost = avatarSecs * costs.avatar_per_sec;

  async function makeAvatar() {
    if (!loggedIn) { onLogin(); return; }
    if (!face || say.trim().length < 2) return;
    setBusy("avatar"); setNotice(t("ai.avatarWorking")); setAvatarUrl("");
    const ctrl = new AbortController(); abort.current = ctrl;
    try {
      const image = face.file ? await uploadToBucket("media", face.file, face.file.name) : face.src;
      const r = await paidGenerate("avatar", { image, text: say.trim(), voice }, `avatar: ${say.slice(0, 50)}`, ctrl.signal, avatarCost);
      if (r.profile) onProfile(r.profile);
      setAvatarUrl(r.url); setNotice("");
    } catch (e) { if ((e as Error).name !== "AbortError") setNotice(err(e)); } finally { setBusy(""); }
  }

  // ── Clips ──
  const [long, setLong] = useState<{ src: string; name: string; dur: number } | null>(null);
  const [count, setCount] = useState(3);
  const [secs, setSecs] = useState(30);
  const [clips, setClips] = useState<Clip[]>([]);
  const [segments, setSegments] = useState<Caption[]>([]);

  async function pickLong(f: File | undefined) {
    if (!f) return;
    if (long) URL.revokeObjectURL(long.src);
    const src = URL.createObjectURL(f);
    const dur = await mediaDuration(src);
    setLong({ src, name: f.name, dur }); setClips([]); setSegments([]); setNotice(dur > CLIP_MAX_SEC ? t("ai.clipsTooLong") : "");
  }

  async function findClips() {
    if (!loggedIn) { onLogin(); return; }
    if (!long || long.dur > CLIP_MAX_SEC) return;
    setBusy("clips"); setClips([]); setNotice(t("ai.clipsListening"));
    const ctrl = new AbortController(); abort.current = ctrl;
    try {
      let segs = segments;
      if (!segs.length) {
        const wav = await extractAudio(long.src, 0, long.dur);
        if (!wav) throw new Error("ed.captionsNone");
        const audio = await uploadToBucket("uploads", wav, "audio.wav");
        const r = await paidGenerate("captions", { audio, lang }, `clips: ${long.name.slice(0, 40)}`, ctrl.signal);
        if (r.profile) onProfile(r.profile);
        segs = r.captions || [];
        setSegments(segs);
      }
      if (!segs.length) { setNotice(t("ed.captionsNone")); return; }
      setNotice(t("ai.clipsChoosing"));
      const r = await apiPost<{ clips: Clip[] }>("/clips/suggest", { segments: segs, count, seconds: secs, lang }, ctrl.signal);
      setClips(r.clips);
      setNotice(r.clips.length ? "" : t("ai.clipsNone"));
    } catch (e) { if ((e as Error).name !== "AbortError") setNotice(err(e)); } finally { setBusy(""); }
  }

  function clipToEditor(c: Clip) {
    if (!long) return;
    const captions = segments
      .filter((s) => s.end > c.start && s.start < c.end)
      .map((s) => ({ start: Math.max(0, s.start - c.start), end: Math.min(c.end, s.end) - c.start, text: s.text }));
    toEditor([{ kind: "video", src: long.src, name: c.title || long.name, trim: [c.start, c.end], captions }]);
  }

  // ── Doblaje ──
  const [dubFile, setDubFile] = useState<{ file: File; src: string; dur: number } | null>(null);
  const [target, setTarget] = useState(lang === "en" ? "es" : "en");
  const [dubUrl, setDubUrl] = useState("");
  const dubCost = dubFile ? Math.max(1, Math.ceil(Math.max(1, dubFile.dur) / 60)) * costs.dub_per_min : 0;
  const langName = useMemo(() => {
    try { const d = new Intl.DisplayNames([lang], { type: "language" }); return (c: string) => { const n = d.of(c) || c; return n.charAt(0).toUpperCase() + n.slice(1); }; } catch { return (c: string) => c; }
  }, [lang]);

  async function pickDub(f: File | undefined) {
    if (!f) return;
    if (dubFile) URL.revokeObjectURL(dubFile.src);
    if (!/\.(mp4|mov|m4v)$/i.test(f.name) && !/^video\/(mp4|quicktime)/.test(f.type)) { setDubFile(null); setNotice(t("ai.dubFormat")); return; }
    const src = URL.createObjectURL(f);
    const dur = await mediaDuration(src);
    setDubFile({ file: f, src, dur }); setDubUrl("");
    setNotice(dur > costs.dub_max_sec ? t("ai.dubTooLong") : f.size > 50 * 1024 * 1024 ? t("ed.err.tooBig") : "");
  }

  async function dub() {
    if (!loggedIn) { onLogin(); return; }
    if (!dubFile || dubFile.dur > costs.dub_max_sec || dubFile.file.size > 50 * 1024 * 1024) return;
    setBusy("dub"); setNotice(t("ai.dubWorking")); setDubUrl("");
    const ctrl = new AbortController(); abort.current = ctrl;
    try {
      const video = await uploadToBucket("media", dubFile.file, dubFile.file.name);
      const r = await paidGenerate("dub", { video, target_lang: target }, `dub ${target}: ${dubFile.file.name.slice(0, 40)}`, ctrl.signal, dubCost);
      if (r.profile) onProfile(r.profile);
      setDubUrl(r.url); setNotice("");
    } catch (e) { if ((e as Error).name !== "AbortError") setNotice(err(e)); } finally { setBusy(""); }
  }

  const tabs: [Tab, Key, typeof UserRound][] = [["avatar", "ai.tab.avatar", UserRound], ["clips", "ai.tab.clips", Scissors], ["dub", "ai.tab.dub", Languages]];

  return (
    <div className="ai-studio">
      <div>
        <h1>{t("nav.IA")}</h1>
        <p className="muted">{t("ai.sub")}</p>
      </div>
      <div className="ai-tabs" role="tablist" aria-label={t("nav.IA")}>
        {tabs.map(([id, label, I]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => { setTab(id); setNotice(""); }} disabled={!!busy && tab !== id}>
            <I size={17} aria-hidden /> {t(label)}
          </button>
        ))}
      </div>
      {notice ? <p className="notice" role="status">{notice}</p> : null}

      {tab === "avatar" ? (
        <div className="ai-grid">
          <div className="card ai-form">
            <p className="label">{t("ai.avatarPhoto")}</p>
            <div className="ai-face-row">
              <label className={`ai-face${face ? " has" : ""}`}>
                {face ? <img src={face.src} alt="" /> : <><Upload size={22} aria-hidden /><span>{t("ai.uploadPhoto")}</span></>}
                <input hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setFace({ src: URL.createObjectURL(f), file: f }); }} />
              </label>
              {recent.length ? (
                <div className="ai-recent">
                  <small className="muted">{t("ai.orPick")}</small>
                  <div className="pick-grid">{recent.slice(0, 8).map((r) => <button key={r.url} className={face?.src === r.url ? "on" : ""} onClick={() => setFace({ src: r.url })}><img src={r.url} alt="" /></button>)}</div>
                </div>
              ) : null}
            </div>
            <p className="muted small">{t("ai.photoTip")}</p>
            <label className="field">{t("ai.avatarSays")}
              <textarea value={say} maxLength={costs.avatar_max_chars} onChange={(e) => setSay(e.target.value)} placeholder={t("ai.avatarPh")} />
            </label>
            <div className="row-between">
              <select value={voice} onChange={(e) => setVoice(e.target.value)} aria-label={t("story.voice")} className="vm-select">
                {[lang, ...LANG_CODES.filter((l) => l !== lang)].map((l) => <optgroup key={l} label={LANGS[l]["lang.name"]}>{STORY_VOICES[l].map(([v, k, n]) => <option key={v} value={v}>{`${n} (${t(k)})`}</option>)}</optgroup>)}
              </select>
              <small className="muted">{say.length}/{costs.avatar_max_chars}</small>
            </div>
            <button className="btn wide" disabled={!!busy || !face || say.trim().length < 2} onClick={() => void makeAvatar()}>
              <Wand2 size={16} aria-hidden /> {busy === "avatar" ? t("img.working") : t("ai.avatarGo", { secs: avatarSecs, n: avatarCost })}
            </button>
            <p className="muted small">{t("ai.consent")}</p>
          </div>
          <div className="card ai-result">
            {avatarUrl ? (
              <>
                <video src={avatarUrl} controls playsInline className="ai-video" />
                <div className="ai-actions">
                  <button className="btn" onClick={() => toEditor([{ kind: "video", src: avatarUrl, name: say.slice(0, 30) || "avatar" }])}><Clapperboard size={16} aria-hidden /> {t("ed.openInEditor")}</button>
                  <button className="ghost" onClick={() => void save(avatarUrl, "somber-avatar.mp4")}><Download size={16} aria-hidden /> {t("ai.download")}</button>
                </div>
              </>
            ) : (
              busy === "avatar" ? <GenLoader title={t("brand.creatingAvatar")} hint={t("ai.avatarWorking")} stepEvery={20} /> : <div className="ai-empty"><UserRound size={40} strokeWidth={1.4} aria-hidden /><p className="muted">{t("ai.avatarEmpty")}</p></div>
            )}
          </div>
        </div>
      ) : null}

      {tab === "clips" ? (
        <div className="ai-clips">
          <div className="card ai-form">
            <label className="btn-quiet upload-btn"><Upload size={16} aria-hidden /> {long ? long.name : t("ai.pickLong")}
              <input hidden type="file" accept="video/*" onChange={(e) => { void pickLong(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            {long ? <p className="muted small">{t("ai.videoLength", { time: formatTime(long.dur) })}</p> : <p className="muted small">{t("ai.clipsHelp")}</p>}
            <div className="ai-opts">
              <div>
                <p className="label">{t("ai.howMany")}</p>
                <div className="chips">{[1, 2, 3, 4, 5].map((n) => <button key={n} className={count === n ? "on" : ""} onClick={() => setCount(n)}>{n}</button>)}</div>
              </div>
              <div>
                <p className="label">{t("ai.clipLength")}</p>
                <div className="chips">{[15, 30, 60].map((n) => <button key={n} className={secs === n ? "on" : ""} onClick={() => setSecs(n)}>{n} s</button>)}</div>
              </div>
            </div>
            <button className="btn wide" disabled={!!busy || !long || long.dur > CLIP_MAX_SEC} onClick={() => void findClips()}>
              <Wand2 size={16} aria-hidden /> {busy === "clips" ? t("img.working") : segments.length ? t("ai.clipsAgain") : t("ai.clipsGo")}
            </button>
          </div>
          {clips.length && long ? (
            <div className="ai-clip-list">
              {clips.map((c, i) => (
                <article key={`${c.start}-${i}`} className="card ai-clip">
                  <video src={`${long.src}#t=${c.start.toFixed(2)},${c.end.toFixed(2)}`} controls playsInline preload="metadata" />
                  <div className="ai-clip-body">
                    <strong>{c.title || t("ai.clipN", { n: i + 1 })}</strong>
                    <small className="muted">{formatTime(c.start)} – {formatTime(c.end)} · {Math.round(c.end - c.start)} s</small>
                    {c.why ? <p className="muted small">{c.why}</p> : null}
                    <button className="btn" onClick={() => clipToEditor(c)}><Scissors size={16} aria-hidden /> {t("ai.editClip")}</button>
                  </div>
                </article>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "dub" ? (
        <div className="ai-grid">
          <div className="card ai-form">
            <label className="btn-quiet upload-btn"><Upload size={16} aria-hidden /> {dubFile ? dubFile.file.name : t("ai.pickDub")}
              <input hidden type="file" accept="video/mp4,video/quicktime,.mp4,.mov,.m4v" onChange={(e) => { void pickDub(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            <p className="muted small">{dubFile ? t("ai.videoLength", { time: formatTime(dubFile.dur) }) : t("ai.dubHelp")}</p>
            <label className="field">{t("ai.dubTo")}
              <select value={target} onChange={(e) => setTarget(e.target.value)} className="vm-select">
                {DUB_LANGS.map((c) => <option key={c} value={c}>{langName(c)}</option>)}
              </select>
            </label>
            <button className="btn wide" disabled={!!busy || !dubFile || dubFile.dur > costs.dub_max_sec || dubFile.file.size > 50 * 1024 * 1024} onClick={() => void dub()}>
              <Languages size={16} aria-hidden /> {busy === "dub" ? t("img.working") : dubFile ? t("ai.dubGo", { n: dubCost }) : t("ai.dubGoEmpty")}
            </button>
            <p className="muted small">{t("ai.dubNote")}</p>
          </div>
          <div className="card ai-result">
            {dubUrl ? (
              <>
                <video src={dubUrl} controls playsInline className="ai-video" />
                <div className="ai-actions">
                  <button className="btn" onClick={() => toEditor([{ kind: "video", src: dubUrl, name: `${dubFile?.file.name.slice(0, 24) || "video"} (${target})` }])}><Clapperboard size={16} aria-hidden /> {t("ed.openInEditor")}</button>
                  <button className="ghost" onClick={() => void save(dubUrl, `somber-dub-${target}.mp4`)}><Download size={16} aria-hidden /> {t("ai.download")}</button>
                </div>
              </>
            ) : busy === "dub" ? (
              <GenLoader title={t("brand.creatingDub")} stepEvery={20} />
            ) : dubFile ? (
              <video src={dubFile.src} controls playsInline className="ai-video" />
            ) : (
              <div className="ai-empty"><Languages size={40} strokeWidth={1.4} aria-hidden /><p className="muted">{t("ai.dubEmpty")}</p></div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
