// Estudio de historias largas (hasta 25 min):
// 1 Personajes → 2 Guion → 3 Escenas (imagen + voz) → 4 Ver y exportar.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  createStory, deleteCharacter, deleteStory, listCharacters, listScenes, listStories, replaceScenes,
  saveCharacter, updateScene, updateStory, uploadCharacterPhoto,
  type Character, type Motion, type Profile, type Scene, type Story,
} from "../lib/supabase";
import { ApiError, apiPost, paidGenerate, runPool, type PaidKind } from "../lib/generate";
import { LANG_CODES, LANGS, STORY_VOICES, friendlyError, useI18n, voiceLang, type T } from "../i18n";
import type { Key } from "../i18n/es";
import { CANVAS_SIZE, StoryPlayer, formatTime, totalSeconds } from "./player";

type Tab = "personajes" | "guion" | "escenas" | "ver";
type Props = { loggedIn: boolean; isCreator: boolean; credits: number | null; onLogin: () => void; onProfile: (p: Profile) => void; initialIdea?: { key: number; text: string } | null };
type Progress = { done: number; total: number; label: string } | null;

const STORY_STYLES = ["Cinemático", "Anime", "Ghibli suave", "Shonen épico", "Cyberpunk", "Documental", "Noir", "Acuarela"];
const MOTIONS: Motion[] = ["zoom_in", "zoom_out", "pan_right", "pan_left", "still"];
const isAnimeStyle = (s: string) => /anime|ghibli|shonen/i.test(s);

/** Texto de error en el idioma del usuario (claves err.* / view.* o texto del servidor). */
function errText(t: T, e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const status = e instanceof ApiError ? e.status : null;
  if (/^(err|view)\.[\w.]+$/.test(msg)) return t(msg as Key, { status: status ?? "" });
  return friendlyError(t, status, msg);
}

/** Guion propio: cada párrafo es una escena; lo que va entre [corchetes] es la nota de plano. */
export function splitScript(script: string): { narration: string; visual: string }[] {
  return script
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => ({
      narration: p.replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim().slice(0, 1500),
      visual: [...p.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1].trim()).join(" ").slice(0, 1500),
    }))
    .filter((s) => s.narration || s.visual);
}

/** Personajes cuyo nombre aparece en el texto de la escena. */
export function detectCharacters(text: string, characters: Character[]): string[] {
  const t = text.toLowerCase();
  return characters.filter((c) => new RegExp(`\\b${c.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(t)).map((c) => c.id);
}

/** Prompt de imagen de una escena, con los personajes y su foto de referencia. */
export function scenePrompt(scene: Pick<Scene, "visual" | "narration" | "character_ids">, characters: Character[]) {
  const cast = characters.filter((c) => scene.character_ids.includes(c.id));
  const withPhoto = cast.filter((c) => c.photo_url).slice(0, 4);
  const refs = withPhoto.map((c) => c.photo_url as string);
  const who = cast
    .map((c) => {
      const n = withPhoto.indexOf(c);
      const ref = n >= 0 ? ` (same person as reference image ${n + 1})` : "";
      return `${c.name}${ref}${c.description ? `: ${c.description}` : ""}`;
    })
    .join("; ");
  const base = (scene.visual || scene.narration).trim();
  const text = who ? `${base}. Characters: ${who}. Keep each character's face, hair and clothes consistent.` : base;
  return { text: text.slice(0, 2000), refs };
}

async function resizePhoto(file: File, max = 1024): Promise<Blob> {
  const img = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("No se pudo leer la foto."))), "image/jpeg", 0.9));
}

function audioDuration(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const a = new Audio();
    a.preload = "metadata";
    a.onloadedmetadata = () => resolve(Number.isFinite(a.duration) ? a.duration : null);
    a.onerror = () => resolve(null);
    a.src = url;
  });
}

export default function StoryStudio({ loggedIn, isCreator, credits, onLogin, onProfile, initialIdea }: Props) {
  const { t, lang } = useI18n();
  const errMsg = (e: unknown) => errText(t, e);
  const [tab, setTab] = useState<Tab>("guion");
  const [characters, setCharacters] = useState<Character[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [story, setStory] = useState<Story | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [notice, setNotice] = useState("");
  const [progress, setProgress] = useState<Progress>(null);
  const [busyScenes, setBusyScenes] = useState<Record<string, string>>({});
  const abortRef = useRef<AbortController | null>(null);

  // Borradores de formulario
  const [idea, setIdea] = useState(initialIdea?.text ?? "");
  useEffect(() => { if (initialIdea) setIdea(initialIdea.text); }, [initialIdea]);
  const [minutes, setMinutes] = useState(3);
  const [style, setStyle] = useState("Cinemático");
  const [aspect, setAspect] = useState<Story["aspect"]>("16:9");
  const [voice, setVoice] = useState(STORY_VOICES[lang][0][0]);
  const [castIds, setCastIds] = useState<string[]>([]);
  const [mode, setMode] = useState<"ia" | "propio">("ia");
  const [script, setScript] = useState("");

  useEffect(() => {
    if (!loggedIn) return;
    void (async () => {
      try {
        const [cs, ss] = await Promise.all([listCharacters(), listStories()]);
        setCharacters(cs); setStories(ss);
      } catch (e) { setNotice(errMsg(e)); }
    })();
  }, [loggedIn]);

  async function openStory(s: Story | null) {
    abortRef.current?.abort();
    setStory(s); setScenes([]); setNotice("");
    if (!s) { setIdea(""); setMinutes(3); setStyle("Cinemático"); setAspect("16:9"); setVoice(STORY_VOICES[lang][0][0]); setCastIds([]); setScript(""); return; }
    setIdea(s.idea); setMinutes(s.minutes); setStyle(s.style); setAspect(s.aspect); setVoice(s.voice); setCastIds(s.character_ids);
    try { const sc = await listScenes(s.id); setScenes(sc); if (sc.length) setTab("escenas"); } catch (e) { setNotice(errMsg(e)); }
  }

  async function saveDraft(): Promise<Story> {
    const fields = { idea, minutes, style, aspect, voice, character_ids: castIds };
    const s = story ? await updateStory(story.id, fields) : await createStory({ ...fields, title: idea.slice(0, 60) || t("story.untitled") });
    setStory(s);
    setStories((list) => [s, ...list.filter((x) => x.id !== s.id)]);
    return s;
  }

  const cast = useMemo(() => characters.filter((c) => castIds.includes(c.id)), [characters, castIds]);

  // ── Guion ────────────────────────────────────────────────────────────
  async function writeWithAI() {
    if (idea.trim().length < 10) { setNotice(t("story.ideaShort")); return; }
    if (scenes.length && !confirm(t("story.replaceConfirm"))) return;
    const ctrl = new AbortController(); abortRef.current = ctrl;
    setNotice("");
    try {
      let s = await saveDraft();
      const chars = cast.map((c) => ({ name: c.name, description: c.description }));
      const storyLang = voiceLang(voice);
      setProgress({ done: 0, total: 1, label: t("story.planning") });
      const outline = await apiPost<{ title: string; logline: string; chapters: { title: string; summary: string }[]; words_per_chapter: number }>(
        "/story/outline", { idea, minutes, style, characters: chars, lang: storyLang }, ctrl.signal);
      s = await updateStory(s.id, { title: outline.title, outline: outline as unknown as Record<string, unknown> });
      setStory(s);
      const all: { narration: string; visual: string; chapter: number; character_ids: string[] }[] = [];
      for (let i = 0; i < outline.chapters.length; i++) {
        setProgress({ done: i, total: outline.chapters.length, label: t("story.writingChapter", { i: i + 1, n: outline.chapters.length, title: outline.chapters[i].title }) });
        const ch = await apiPost<{ scenes: { narration: string; visual: string; characters: string[] }[] }>(
          "/story/chapter",
          { title: outline.title, logline: outline.logline, chapters: outline.chapters, index: i, words: outline.words_per_chapter, style, characters: chars, lang: storyLang },
          ctrl.signal);
        for (const sc of ch.scenes) {
          const ids = cast.filter((c) => sc.characters.includes(c.name)).map((c) => c.id);
          all.push({ narration: sc.narration, visual: sc.visual, chapter: i, character_ids: ids });
        }
      }
      setProgress({ done: 1, total: 1, label: t("story.saving") });
      const saved = await replaceScenes(s.id, all);
      setScenes(saved);
      setStories((list) => [s, ...list.filter((x) => x.id !== s.id)]);
      setNotice(t("story.scriptReady", { n: saved.length, time: formatTime(totalSeconds(saved)) }));
      setTab("escenas");
    } catch (e) {
      if ((e as Error).name !== "AbortError") setNotice(errMsg(e));
    } finally { setProgress(null); }
  }

  async function useOwnScript() {
    const parts = splitScript(script);
    if (!parts.length) { setNotice(t("story.pasteScript")); return; }
    if (scenes.length && !confirm(t("story.replaceConfirm"))) return;
    try {
      const s = await saveDraft();
      const rows = parts.map((p) => ({ ...p, chapter: 0, character_ids: detectCharacters(`${p.narration} ${p.visual}`, cast) }));
      setScenes(await replaceScenes(s.id, rows));
      setNotice(t("story.fromScript", { n: rows.length }));
      setTab("escenas");
    } catch (e) { setNotice(errMsg(e)); }
  }

  // ── Generación por escena ────────────────────────────────────────────
  function patchLocal(id: string, patch: Partial<Scene>) {
    setScenes((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  }

  async function generate(scene: Scene, kind: PaidKind, signal?: AbortSignal) {
    if (!story) return;
    setBusyScenes((b) => ({ ...b, [scene.id]: kind }));
    try {
      const anime = isAnimeStyle(story.style);
      if (kind === "image") {
        const { text, refs } = scenePrompt(scene, characters);
        const r = await paidGenerate("image", { text, style: story.style, aspect: story.aspect, anime, reference_urls: refs, story: true }, `#${scene.idx + 1}: ${text}`, signal, 1, { quiet: true });
        if (r.profile) onProfile(r.profile);
        patchLocal(scene.id, await updateScene(scene.id, { image_url: r.url, video_url: null }));
      } else if (kind === "voice") {
        if (!scene.narration.trim()) throw new Error(t("story.noNarration", { n: scene.idx + 1 }));
        const r = await paidGenerate("voice", { text: scene.narration, voice: story.voice, lang: voiceLang(story.voice) }, `voice #${scene.idx + 1}`, signal, 1, { quiet: true });
        if (r.profile) onProfile(r.profile);
        const dur = await audioDuration(r.url);
        patchLocal(scene.id, await updateScene(scene.id, { audio_url: r.url, duration_sec: dur ? Math.min(120, dur) : null }));
      } else {
        if (!scene.image_url) throw new Error(t("story.needImageFirst"));
        const { text } = scenePrompt(scene, characters);
        const r = await paidGenerate("i2v", { text: text.length >= 3 ? text : "cinematic motion", style: story.style, aspect: story.aspect, duration_sec: 5, anime, image: scene.image_url, story: true }, `video #${scene.idx + 1}`, signal, 1, { quiet: true });
        if (r.profile) onProfile(r.profile);
        patchLocal(scene.id, await updateScene(scene.id, { video_url: r.url }));
      }
    } finally {
      setBusyScenes((b) => { const n = { ...b }; delete n[scene.id]; return n; });
    }
  }

  async function generateOne(scene: Scene, kind: PaidKind) {
    setNotice("");
    try { await generate(scene, kind); } catch (e) { setNotice(errMsg(e)); }
  }

  const missing = useMemo(() => ({
    images: scenes.filter((s) => !s.image_url),
    voices: scenes.filter((s) => !s.audio_url && s.narration.trim()),
  }), [scenes]);
  const missingCost = missing.images.length + missing.voices.length;

  async function generateAll() {
    if (!missingCost) return;
    if (!isCreator && credits !== null && credits < missingCost) {
      if (!confirm(t("story.lowCredits", { need: missingCost, have: credits }))) return;
    }
    const ctrl = new AbortController(); abortRef.current = ctrl;
    const jobs: [Scene, PaidKind][] = [...missing.images.map((s) => [s, "image"] as [Scene, PaidKind]), ...missing.voices.map((s) => [s, "voice"] as [Scene, PaidKind])];
    let done = 0, failed = 0, lastError = "", outOfCredits = false;
    setNotice("");
    setProgress({ done: 0, total: jobs.length, label: t("story.generatingAll") });
    await runPool(jobs, 4, async ([scene, kind]) => {
      try { await generate(scene, kind, ctrl.signal); }
      catch (e) {
        if ((e as Error).name === "AbortError") return;
        failed++; lastError = errMsg(e);
        if (e instanceof ApiError && e.message === "err.noCredits") { outOfCredits = true; ctrl.abort(); }
      }
      setProgress({ done: ++done, total: jobs.length, label: t("story.generatingN", { done, total: jobs.length }) });
    }, ctrl.signal);
    setProgress(null);
    if (ctrl.signal.aborted && !outOfCredits) setNotice(t("story.stopped"));
    else if (failed) setNotice(t("story.someFailed", { n: failed, error: lastError }));
    else setNotice(t("story.allDone"));
  }

  async function saveSceneText(scene: Scene, patch: Partial<Pick<Scene, "narration" | "visual" | "motion" | "character_ids">>) {
    try {
      const changedNarration = patch.narration !== undefined && patch.narration !== scene.narration;
      // Si cambia la narración, la voz antigua ya no vale.
      const extra = changedNarration ? { audio_url: null, duration_sec: null } : {};
      patchLocal(scene.id, await updateScene(scene.id, { ...patch, ...extra }));
    } catch (e) { setNotice(errMsg(e)); }
  }

  // ── Personajes ───────────────────────────────────────────────────────
  const [charDraft, setCharDraft] = useState<{ id?: string; name: string; description: string; photo_url: string | null }>({ name: "", description: "", photo_url: null });
  const [consent, setConsent] = useState(false);
  const [uploading, setUploading] = useState(false);

  async function onPhoto(file: File) {
    if (!consent) { setNotice(t("story.needConsent")); return; }
    setUploading(true); setNotice("");
    try {
      const blob = await resizePhoto(file);
      const url = await uploadCharacterPhoto(blob, "jpg");
      setCharDraft((d) => ({ ...d, photo_url: url }));
    } catch (e) { setNotice(errMsg(e)); } finally { setUploading(false); }
  }

  async function submitCharacter() {
    if (!charDraft.name.trim()) { setNotice(t("story.needName")); return; }
    if (!charDraft.photo_url && charDraft.description.trim().length < 10) { setNotice(t("story.needPhotoOrDesc")); return; }
    try {
      const c = await saveCharacter({ ...charDraft, name: charDraft.name.trim(), description: charDraft.description.trim() });
      setCharacters((list) => [...list.filter((x) => x.id !== c.id), c]);
      setCharDraft({ name: "", description: "", photo_url: null }); setConsent(false);
      setNotice(t("story.charSaved", { name: c.name }));
    } catch (e) { setNotice(errMsg(e)); }
  }

  if (!loggedIn) {
    return (
      <div className="card narrow-card stories-login">
        <h1>{t("story.title")}</h1>
        <p className="muted">{t("story.loginText")}</p>
        <button className="btn" onClick={onLogin}>{t("common.login")}</button>
      </div>
    );
  }

  const total = totalSeconds(scenes);
  const ready = scenes.filter((s) => s.image_url && s.audio_url).length;

  return (
    <div className="stories">
      <div className="row-between stories-head">
        <div>
          <h1>{t("story.title")}</h1>
          <p className="muted">{t("story.sub")}</p>
        </div>
        <div className="stories-pick">
          <select aria-label={t("story.pick")} value={story?.id || ""} onChange={(e) => void openStory(stories.find((s) => s.id === e.target.value) || null)}>
            <option value="">{t("story.new")}</option>
            {stories.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
          {story ? (
            <button className="ghost sm" onClick={async () => {
              if (!confirm(t("story.confirmDelete", { title: story.title }))) return;
              try { await deleteStory(story.id); setStories((l) => l.filter((x) => x.id !== story.id)); void openStory(null); } catch (e) { setNotice(errMsg(e)); }
            }}>{t("common.delete")}</button>
          ) : null}
        </div>
      </div>

      <div className="stories-tabs" role="tablist">
        {([["personajes", t("story.tabChars")], ["guion", t("story.tabScript")], ["escenas", `${t("story.tabScenes")}${scenes.length ? ` (${scenes.length})` : ""}`], ["ver", t("story.tabView")]] as [Tab, string][]).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {progress ? (
        <div className="stories-progress card">
          <div className="row-between"><span>{progress.label}</span><button className="ghost sm" onClick={() => abortRef.current?.abort()}>{t("common.stop")}</button></div>
          <div className="bar"><span style={{ width: `${(100 * progress.done) / Math.max(1, progress.total)}%` }} /></div>
        </div>
      ) : null}
      {notice ? <p className="notice">{notice}</p> : null}

      {tab === "personajes" ? (
        <div className="stories-grid">
          <div className="card">
            <h2>{charDraft.id ? t("story.charEdit") : t("story.charNew")}</h2>
            <label className="field">{t("story.name")}<input value={charDraft.name} maxLength={60} onChange={(e) => setCharDraft((d) => ({ ...d, name: e.target.value }))} placeholder={t("story.namePh")} /></label>
            <label className="field">{t("story.description")}<textarea value={charDraft.description} maxLength={1000} onChange={(e) => setCharDraft((d) => ({ ...d, description: e.target.value }))} placeholder={t("story.descPh")} /></label>
            <label className="check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              {t("story.consent")}</label>
            <div className="char-photo">
              {charDraft.photo_url ? <img src={charDraft.photo_url} alt="" /> : <div className="ph">{t("story.noPhoto")}</div>}
              <label className={`btn-quiet sm${!consent || uploading ? " disabled" : ""}`}>{uploading ? t("story.uploading") : charDraft.photo_url ? t("story.changePhoto") : t("story.uploadPhoto")}
                <input hidden type="file" accept="image/jpeg,image/png,image/webp" disabled={!consent || uploading} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onPhoto(f); }} />
              </label>
              {charDraft.photo_url ? <button className="link" onClick={() => setCharDraft((d) => ({ ...d, photo_url: null }))}>{t("story.remove")}</button> : null}
            </div>
            <div className="row-between">
              <button className="btn" onClick={() => void submitCharacter()}>{t("story.saveChar")}</button>
              {charDraft.id ? <button className="link" onClick={() => setCharDraft({ name: "", description: "", photo_url: null })}>{t("common.cancel")}</button> : null}
            </div>
            <p className="muted small">{t("story.photoHelp")}</p>
          </div>
          <div className="card">
            <h2>{t("story.yourChars")}</h2>
            {characters.length === 0 ? <p className="muted">{t("story.noChars")}</p> : null}
            <div className="char-list">
              {characters.map((c) => (
                <div key={c.id} className="char-item">
                  {c.photo_url ? <img src={c.photo_url} alt="" /> : <div className="ph">{c.name.slice(0, 1)}</div>}
                  <div><strong>{c.name}</strong><small>{c.description || t("story.noDesc")}</small></div>
                  <div className="char-actions">
                    <button className="link" onClick={() => setCharDraft({ id: c.id, name: c.name, description: c.description, photo_url: c.photo_url })}>{t("common.edit")}</button>
                    <button className="link" onClick={async () => {
                      if (!confirm(t("story.confirmDeleteChar", { name: c.name }))) return;
                      try { await deleteCharacter(c.id); setCharacters((l) => l.filter((x) => x.id !== c.id)); setCastIds((ids) => ids.filter((x) => x !== c.id)); } catch (e) { setNotice(errMsg(e)); }
                    }}>{t("common.delete")}</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {tab === "guion" ? (
        <div className="stories-grid">
          <div className="card">
            <div className="chips" role="radiogroup" aria-label={t("story.tabScript")}>
              <button className={mode === "ia" ? "on" : ""} onClick={() => setMode("ia")}>{t("story.modeAI")}</button>
              <button className={mode === "propio" ? "on" : ""} onClick={() => setMode("propio")}>{t("story.modeOwn")}</button>
            </div>
            {mode === "ia" ? (
              <>
                <label className="field">{t("story.idea")}
                  <textarea value={idea} maxLength={4000} onChange={(e) => setIdea(e.target.value)} placeholder={t("story.ideaPh")} />
                </label>
                <label className="field">{t("story.length")} <strong>{minutes} min</strong>
                  <input type="range" min={1} max={25} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
                </label>
              </>
            ) : (
              <label className="field">{t("story.yourScript")}
                <textarea className="tall" value={script} onChange={(e) => setScript(e.target.value)} placeholder={t("story.scriptPh")} />
              </label>
            )}
            <p className="label">{t("common.style")}</p>
            <div className="chips">{STORY_STYLES.map((s) => <button key={s} className={style === s ? "on" : ""} onClick={() => setStyle(s)}>{t(`style.${s}` as Key)}</button>)}</div>
            <div className="row3">
              <div>
                <p className="label">{t("common.format")}</p>
                <div className="chips">{(["16:9", "9:16", "1:1"] as const).map((a) => <button key={a} className={aspect === a ? "on" : ""} onClick={() => setAspect(a)}>{a}</button>)}</div>
              </div>
              <div>
                <p className="label">{t("story.voice")}</p>
                <select value={voice} onChange={(e) => setVoice(e.target.value)} aria-label={t("story.voice")}>
                  {[lang, ...LANG_CODES.filter((l) => l !== lang)].map((l) => (
                    <optgroup key={l} label={LANGS[l]["lang.name"]}>
                      {STORY_VOICES[l].map(([v, kind, name]) => <option key={v} value={v}>{`${name} (${t(kind)})`}</option>)}
                    </optgroup>
                  ))}
                </select>
              </div>
            </div>
            <button className="btn wide lg" disabled={!!progress} onClick={() => void (mode === "ia" ? writeWithAI() : useOwnScript())}>
              {mode === "ia" ? t("story.writeAI") : t("story.useOwn")}
            </button>
            {mode === "ia" ? <p className="muted small">{t("story.aiHelp")}</p> : null}
          </div>
          <div className="card">
            <h2>{t("story.cast")}</h2>
            <p className="muted small">{t("story.castHelp")}</p>
            {characters.length === 0 ? (
              <p className="muted">{t("story.noCast")} <button className="link" onClick={() => setTab("personajes")}>{t("story.createOne")}</button></p>
            ) : (
              <div className="char-list">
                {characters.map((c) => (
                  <label key={c.id} className={`char-item pick${castIds.includes(c.id) ? " on" : ""}`}>
                    <input type="checkbox" checked={castIds.includes(c.id)} onChange={(e) => setCastIds((ids) => (e.target.checked ? [...ids, c.id] : ids.filter((x) => x !== c.id)))} />
                    {c.photo_url ? <img src={c.photo_url} alt="" /> : <div className="ph">{c.name.slice(0, 1)}</div>}
                    <div><strong>{c.name}</strong><small>{c.description || t("story.noDesc")}</small></div>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {tab === "escenas" ? (
        scenes.length === 0 ? (
          <div className="card"><p className="muted">{t("story.noScenes")}</p></div>
        ) : (
          <>
            <div className="card stories-bar">
              <div>
                <strong>{story?.title}</strong>
                <small className="muted"> · {t("story.summary", { n: scenes.length, time: formatTime(total), ready })}</small>
              </div>
              <button className="btn" disabled={!!progress || !missingCost} onClick={() => void generateAll()}>
                {missingCost ? t("story.genMissing", { images: missing.images.length, voices: missing.voices.length, cost: missingCost }) : t("story.allGenerated")}
              </button>
            </div>
            <div className="scene-list">
              {scenes.map((s) => (
                <div key={s.id} className="scene card">
                  <div className="scene-media">
                    {s.video_url ? <video src={s.video_url} muted loop playsInline autoPlay /> : s.image_url ? <img src={s.image_url} alt="" loading="lazy" /> : <div className="ph">{busyScenes[s.id] === "image" ? t("story.drawing") : t("common.noImage")}</div>}
                    <span className="scene-n">{s.idx + 1}</span>
                  </div>
                  <div className="scene-body">
                    <textarea aria-label={t("story.narration", { n: s.idx + 1 })} defaultValue={s.narration} maxLength={1500} onBlur={(e) => { if (e.target.value !== s.narration) void saveSceneText(s, { narration: e.target.value }); }} />
                    <input aria-label={t("story.visual", { n: s.idx + 1 })} defaultValue={s.visual} maxLength={1500} placeholder={t("story.visualPh")} onBlur={(e) => { if (e.target.value !== s.visual) void saveSceneText(s, { visual: e.target.value }); }} />
                    <div className="scene-tools">
                      {cast.map((c) => (
                        <button key={c.id} className={`tag${s.character_ids.includes(c.id) ? " on" : ""}`} onClick={() => void saveSceneText(s, { character_ids: s.character_ids.includes(c.id) ? s.character_ids.filter((x) => x !== c.id) : [...s.character_ids, c.id] })}>{c.name}</button>
                      ))}
                      <select aria-label={t("story.motion")} value={s.motion} onChange={(e) => void saveSceneText(s, { motion: e.target.value as Motion })}>{MOTIONS.map((m) => <option key={m} value={m}>{t(`motion.${m}` as Key)}</option>)}</select>
                    </div>
                    <div className="scene-tools">
                      <button className="ghost sm" disabled={!!busyScenes[s.id]} onClick={() => void generateOne(s, "image")}>{busyScenes[s.id] === "image" ? t("story.drawing") : s.image_url ? t("story.otherImage") : t("story.image")}</button>
                      <button className="ghost sm" disabled={!!busyScenes[s.id]} onClick={() => void generateOne(s, "voice")}>{busyScenes[s.id] === "voice" ? t("story.recording") : s.audio_url ? t("story.otherVoice") : t("story.voiceBtn")}</button>
                      <button className="ghost sm" disabled={!!busyScenes[s.id] || !s.image_url} title={t("story.aiVideoHelp")} onClick={() => void generateOne(s, "i2v")}>{busyScenes[s.id] === "i2v" ? t("story.animating") : s.video_url ? t("story.otherVideo") : t("story.aiVideo")}</button>
                      {s.audio_url ? <audio controls preload="none" src={s.audio_url} /> : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )
      ) : null}

      {tab === "ver" ? <StoryViewer scenes={scenes} aspect={story?.aspect || "16:9"} title={story?.title || "story"} /> : null}
    </div>
  );
}

function StoryViewer({ scenes, aspect, title }: { scenes: Scene[]; aspect: string; title: string }) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<StoryPlayer | null>(null);
  const [loaded, setLoaded] = useState<[number, number]>([0, 0]);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [msg, setMsg] = useState("");
  const [download, setDownload] = useState<{ url: string; name: string } | null>(null);
  const exportAbort = useRef<AbortController | null>(null);
  const playable = useMemo(() => scenes.filter((s) => s.image_url || s.video_url), [scenes]);
  const [W, H] = CANVAS_SIZE[aspect] || CANVAS_SIZE["16:9"];

  useEffect(() => {
    if (!canvasRef.current || !playable.length) return;
    const p = new StoryPlayer(canvasRef.current, playable);
    playerRef.current = p;
    p.onTick = (time) => setPos(time);
    p.onEnd = () => setPlaying(false);
    void p.load((d, n) => setLoaded([d, n]));
    return () => { p.destroy(); playerRef.current = null; };
  }, [playable, W, H]);

  useEffect(() => () => { if (download) URL.revokeObjectURL(download.url); }, [download]);

  if (!playable.length) return <div className="card"><p className="muted">{t("view.needImage")}</p></div>;
  const dur = totalSeconds(playable);
  const missingVoices = playable.filter((s) => !s.audio_url).length;

  async function doExport() {
    const p = playerRef.current;
    if (!p) return;
    setMsg(""); setDownload(null); setExporting(true); setPlaying(true);
    const ctrl = new AbortController(); exportAbort.current = ctrl;
    try {
      const { blob, ext } = await p.record(undefined, ctrl.signal);
      const name = `${title.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60) || "story"}.${ext}`;
      setDownload({ url: URL.createObjectURL(blob), name });
      setMsg(ext === "webm" ? t("view.readyWebm") : t("view.ready"));
    } catch (e) {
      if ((e as Error).name !== "AbortError") setMsg(errText(t, e));
    } finally { setExporting(false); setPlaying(false); }
  }

  return (
    <div className="viewer">
      <div className={`viewer-stage a${aspect.replace(":", "x")}`}>
        <canvas ref={canvasRef} width={W} height={H} />
        {loaded[0] < loaded[1] ? <div className="viewer-loading">{t("view.loading", { done: loaded[0], total: loaded[1] })}</div> : null}
      </div>
      <div className="viewer-controls card">
        <button className="btn" disabled={exporting || loaded[0] < loaded[1]} onClick={() => { const p = playerRef.current; if (!p) return; if (p.playing) { p.pause(); setPlaying(false); } else { p.play(); setPlaying(true); } }}>{playing && !exporting ? t("view.pause") : t("view.play")}</button>
        <input type="range" min={0} max={Math.max(1, Math.floor(dur))} value={Math.floor(pos)} disabled={exporting} aria-label={t("view.position")} onChange={(e) => { const v = Number(e.target.value); setPos(v); playerRef.current?.seek(v); }} />
        <span className="muted small">{formatTime(pos)} / {formatTime(dur)}</span>
      </div>
      <div className="card viewer-export">
        <p><strong>{t("view.export")}</strong></p>
        <p className="muted small">{t("view.exportHelp", { time: formatTime(dur) })}{missingVoices ? ` ${t("view.missingVoices", { n: missingVoices })}` : ""}</p>
        <div className="row-between">
          {exporting ? (
            <button className="ghost" onClick={() => exportAbort.current?.abort()}>{t("view.cancelRec", { time: formatTime(pos) })}</button>
          ) : (
            <button className="btn" disabled={loaded[0] < loaded[1]} onClick={() => void doExport()}>{t("view.record")}</button>
          )}
          {download ? <a className="btn" href={download.url} download={download.name}>{t("view.download", { name: download.name })}</a> : null}
        </div>
        {msg ? <p className="notice">{msg}</p> : null}
      </div>
    </div>
  );
}
