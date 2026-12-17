// Estudio de historias largas (hasta 25 min):
// 1 Personajes → 2 Guion → 3 Escenas (imagen + voz) → 4 Ver y exportar.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  createStory, deleteCharacter, deleteStory, listCharacters, listScenes, listStories, replaceScenes,
  saveCharacter, updateScene, updateStory, uploadCharacterPhoto,
  type Character, type Motion, type Profile, type Scene, type Story,
} from "../lib/supabase";
import { apiPost, paidGenerate, runPool, type PaidKind } from "../lib/generate";
import { CANVAS_SIZE, StoryPlayer, formatTime, totalSeconds } from "./player";

type Tab = "personajes" | "guion" | "escenas" | "ver";
type Props = { loggedIn: boolean; isCreator: boolean; credits: number | null; onLogin: () => void; onProfile: (p: Profile) => void };
type Progress = { done: number; total: number; label: string } | null;

const STORY_STYLES = ["Cinemático", "Anime", "Ghibli suave", "Shonen épico", "Cyberpunk", "Documental", "Noir", "Acuarela"];
const VOICES = [["ef_dora", "Dora (mujer)"], ["em_alex", "Álex (hombre)"], ["em_santa", "Santa (hombre, grave)"]] as const;
const MOTIONS: [Motion, string][] = [["zoom_in", "Acercar"], ["zoom_out", "Alejar"], ["pan_right", "Paneo →"], ["pan_left", "Paneo ←"], ["still", "Fija"]];
const isAnimeStyle = (s: string) => /anime|ghibli|shonen/i.test(s);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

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

export default function StoryStudio({ loggedIn, isCreator, credits, onLogin, onProfile }: Props) {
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
  const [idea, setIdea] = useState("");
  const [minutes, setMinutes] = useState(3);
  const [style, setStyle] = useState("Cinemático");
  const [aspect, setAspect] = useState<Story["aspect"]>("16:9");
  const [voice, setVoice] = useState("ef_dora");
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
    if (!s) { setIdea(""); setMinutes(3); setStyle("Cinemático"); setAspect("16:9"); setVoice("ef_dora"); setCastIds([]); setScript(""); return; }
    setIdea(s.idea); setMinutes(s.minutes); setStyle(s.style); setAspect(s.aspect); setVoice(s.voice); setCastIds(s.character_ids);
    try { const sc = await listScenes(s.id); setScenes(sc); if (sc.length) setTab("escenas"); } catch (e) { setNotice(errMsg(e)); }
  }

  async function saveDraft(): Promise<Story> {
    const fields = { idea, minutes, style, aspect, voice, character_ids: castIds };
    const s = story ? await updateStory(story.id, fields) : await createStory({ ...fields, title: idea.slice(0, 60) || "Historia sin título" });
    setStory(s);
    setStories((list) => [s, ...list.filter((x) => x.id !== s.id)]);
    return s;
  }

  const cast = useMemo(() => characters.filter((c) => castIds.includes(c.id)), [characters, castIds]);

  // ── Guion ────────────────────────────────────────────────────────────
  async function writeWithAI() {
    if (idea.trim().length < 10) { setNotice("Cuenta la idea con un poco más de detalle (mínimo 10 letras)."); return; }
    if (scenes.length && !confirm("Esto sustituye las escenas actuales. ¿Seguir?")) return;
    const ctrl = new AbortController(); abortRef.current = ctrl;
    setNotice("");
    try {
      let s = await saveDraft();
      const chars = cast.map((c) => ({ name: c.name, description: c.description }));
      setProgress({ done: 0, total: 1, label: "Planificando capítulos…" });
      const outline = await apiPost<{ title: string; logline: string; chapters: { title: string; summary: string }[]; words_per_chapter: number }>(
        "/story/outline", { idea, minutes, style, characters: chars }, ctrl.signal);
      s = await updateStory(s.id, { title: outline.title, outline: outline as unknown as Record<string, unknown> });
      setStory(s);
      const all: { narration: string; visual: string; chapter: number; character_ids: string[] }[] = [];
      for (let i = 0; i < outline.chapters.length; i++) {
        setProgress({ done: i, total: outline.chapters.length, label: `Escribiendo capítulo ${i + 1} de ${outline.chapters.length}: ${outline.chapters[i].title}` });
        const ch = await apiPost<{ scenes: { narration: string; visual: string; characters: string[] }[] }>(
          "/story/chapter",
          { title: outline.title, logline: outline.logline, chapters: outline.chapters, index: i, words: outline.words_per_chapter, style, characters: chars },
          ctrl.signal);
        for (const sc of ch.scenes) {
          const ids = cast.filter((c) => sc.characters.includes(c.name)).map((c) => c.id);
          all.push({ narration: sc.narration, visual: sc.visual, chapter: i, character_ids: ids });
        }
      }
      setProgress({ done: 1, total: 1, label: "Guardando escenas…" });
      const saved = await replaceScenes(s.id, all);
      setScenes(saved);
      setStories((list) => [s, ...list.filter((x) => x.id !== s.id)]);
      setNotice(`Guion listo: ${saved.length} escenas (~${formatTime(totalSeconds(saved))} de narración). Revísalas y genera imágenes y voces.`);
      setTab("escenas");
    } catch (e) {
      if ((e as Error).name !== "AbortError") setNotice(errMsg(e));
    } finally { setProgress(null); }
  }

  async function useOwnScript() {
    const parts = splitScript(script);
    if (!parts.length) { setNotice("Pega tu guion: cada párrafo será una escena."); return; }
    if (scenes.length && !confirm("Esto sustituye las escenas actuales. ¿Seguir?")) return;
    try {
      const s = await saveDraft();
      const rows = parts.map((p) => ({ ...p, chapter: 0, character_ids: detectCharacters(`${p.narration} ${p.visual}`, cast) }));
      setScenes(await replaceScenes(s.id, rows));
      setNotice(`${rows.length} escenas creadas a partir de tu guion.`);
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
        const r = await paidGenerate("image", { text, style: story.style, aspect: story.aspect, anime, reference_urls: refs, story: true }, `Escena ${scene.idx + 1}: ${text}`, signal);
        if (r.profile) onProfile(r.profile);
        patchLocal(scene.id, await updateScene(scene.id, { image_url: r.url, video_url: null }));
      } else if (kind === "voice") {
        if (!scene.narration.trim()) throw new Error(`La escena ${scene.idx + 1} no tiene narración.`);
        const r = await paidGenerate("voice", { text: scene.narration, voice: story.voice }, `Voz escena ${scene.idx + 1}`, signal);
        if (r.profile) onProfile(r.profile);
        const dur = await audioDuration(r.url);
        patchLocal(scene.id, await updateScene(scene.id, { audio_url: r.url, duration_sec: dur ? Math.min(120, dur) : null }));
      } else {
        if (!scene.image_url) throw new Error("Genera primero la imagen de la escena.");
        const { text } = scenePrompt(scene, characters);
        const r = await paidGenerate("i2v", { text: text.length >= 3 ? text : "cinematic motion", style: story.style, aspect: story.aspect, duration_sec: 5, anime, image: scene.image_url, story: true }, `Vídeo escena ${scene.idx + 1}`, signal);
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
      if (!confirm(`Faltan ${missingCost} piezas y tienes ${credits} créditos. Se generará lo que alcance. ¿Seguir?`)) return;
    }
    const ctrl = new AbortController(); abortRef.current = ctrl;
    const jobs: [Scene, PaidKind][] = [...missing.images.map((s) => [s, "image"] as [Scene, PaidKind]), ...missing.voices.map((s) => [s, "voice"] as [Scene, PaidKind])];
    let done = 0, failed = 0, lastError = "";
    setNotice("");
    setProgress({ done: 0, total: jobs.length, label: "Generando imágenes y voces…" });
    await runPool(jobs, 4, async ([scene, kind]) => {
      try { await generate(scene, kind, ctrl.signal); }
      catch (e) {
        if ((e as Error).name === "AbortError") return;
        failed++; lastError = errMsg(e);
        if (lastError.includes("créditos")) ctrl.abort();
      }
      setProgress({ done: ++done, total: jobs.length, label: `Generando… ${done} de ${jobs.length}` });
    }, ctrl.signal);
    setProgress(null);
    if (ctrl.signal.aborted && !lastError.includes("créditos")) setNotice("Generación detenida.");
    else if (failed) setNotice(`${failed} piezas fallaron (${lastError}). Pulsa otra vez para reintentarlas; no se cobran las que fallan.`);
    else setNotice("Todo listo. Ve a «Ver y exportar».");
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
    if (!consent) { setNotice("Marca primero la casilla de permiso de la foto."); return; }
    setUploading(true); setNotice("");
    try {
      const blob = await resizePhoto(file);
      const url = await uploadCharacterPhoto(blob, "jpg");
      setCharDraft((d) => ({ ...d, photo_url: url }));
    } catch (e) { setNotice(errMsg(e)); } finally { setUploading(false); }
  }

  async function submitCharacter() {
    if (!charDraft.name.trim()) { setNotice("Ponle un nombre al personaje."); return; }
    if (!charDraft.photo_url && charDraft.description.trim().length < 10) { setNotice("Sube una foto o describe al personaje (pelo, ropa, edad…)."); return; }
    try {
      const c = await saveCharacter({ ...charDraft, name: charDraft.name.trim(), description: charDraft.description.trim() });
      setCharacters((list) => [...list.filter((x) => x.id !== c.id), c]);
      setCharDraft({ name: "", description: "", photo_url: null }); setConsent(false);
      setNotice(`Personaje «${c.name}» guardado.`);
    } catch (e) { setNotice(errMsg(e)); }
  }

  if (!loggedIn) {
    return (
      <div className="card narrow-card stories-login">
        <h1>Historias largas</h1>
        <p className="muted">Crea vídeos narrados de hasta 25 minutos con guion, personajes, imágenes y voz. Entra con tu cuenta para empezar.</p>
        <button className="btn" onClick={onLogin}>Entrar</button>
      </div>
    );
  }

  const total = totalSeconds(scenes);
  const ready = scenes.filter((s) => s.image_url && s.audio_url).length;

  return (
    <div className="stories">
      <div className="row-between stories-head">
        <div>
          <h1>Historias largas</h1>
          <p className="muted">Guion, personajes, imágenes y voz. Hasta 25 minutos.</p>
        </div>
        <div className="stories-pick">
          <select aria-label="Historia" value={story?.id || ""} onChange={(e) => void openStory(stories.find((s) => s.id === e.target.value) || null)}>
            <option value="">+ Nueva historia</option>
            {stories.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
          {story ? (
            <button className="ghost sm" onClick={async () => {
              if (!confirm(`¿Borrar «${story.title}» y sus escenas?`)) return;
              try { await deleteStory(story.id); setStories((l) => l.filter((x) => x.id !== story.id)); void openStory(null); } catch (e) { setNotice(errMsg(e)); }
            }}>Borrar</button>
          ) : null}
        </div>
      </div>

      <div className="stories-tabs" role="tablist">
        {([["personajes", "1. Personajes"], ["guion", "2. Guion"], ["escenas", `3. Escenas${scenes.length ? ` (${scenes.length})` : ""}`], ["ver", "4. Ver y exportar"]] as [Tab, string][]).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {progress ? (
        <div className="stories-progress card">
          <div className="row-between"><span>{progress.label}</span><button className="ghost sm" onClick={() => abortRef.current?.abort()}>Detener</button></div>
          <div className="bar"><span style={{ width: `${(100 * progress.done) / Math.max(1, progress.total)}%` }} /></div>
        </div>
      ) : null}
      {notice ? <p className="notice">{notice}</p> : null}

      {tab === "personajes" ? (
        <div className="stories-grid">
          <div className="card">
            <h2>{charDraft.id ? "Editar personaje" : "Nuevo personaje"}</h2>
            <label className="field">Nombre<input value={charDraft.name} maxLength={60} onChange={(e) => setCharDraft((d) => ({ ...d, name: e.target.value }))} placeholder="Ana" /></label>
            <label className="field">Descripción<textarea value={charDraft.description} maxLength={1000} onChange={(e) => setCharDraft((d) => ({ ...d, description: e.target.value }))} placeholder="Chica de 12 años, pelo rojo rizado, chubasquero amarillo, mirada curiosa." /></label>
            <label className="check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              La foto es de un personaje inventado, o es mía o tengo permiso de la persona. No subo fotos de famosos ni de menores ajenos.</label>
            <div className="char-photo">
              {charDraft.photo_url ? <img src={charDraft.photo_url} alt="" /> : <div className="ph">Sin foto</div>}
              <label className={`btn-quiet sm${!consent || uploading ? " disabled" : ""}`}>{uploading ? "Subiendo…" : charDraft.photo_url ? "Cambiar foto" : "Subir foto"}
                <input hidden type="file" accept="image/jpeg,image/png,image/webp" disabled={!consent || uploading} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void onPhoto(f); }} />
              </label>
              {charDraft.photo_url ? <button className="link" onClick={() => setCharDraft((d) => ({ ...d, photo_url: null }))}>Quitar</button> : null}
            </div>
            <div className="row-between">
              <button className="btn" onClick={() => void submitCharacter()}>Guardar personaje</button>
              {charDraft.id ? <button className="link" onClick={() => setCharDraft({ name: "", description: "", photo_url: null })}>Cancelar</button> : null}
            </div>
            <p className="muted small">Con foto, la IA usa la cara y la ropa como referencia en cada escena. Sin foto, usa la descripción.</p>
          </div>
          <div className="card">
            <h2>Tus personajes</h2>
            {characters.length === 0 ? <p className="muted">Aún no tienes personajes.</p> : null}
            <div className="char-list">
              {characters.map((c) => (
                <div key={c.id} className="char-item">
                  {c.photo_url ? <img src={c.photo_url} alt="" /> : <div className="ph">{c.name.slice(0, 1)}</div>}
                  <div><strong>{c.name}</strong><small>{c.description || "Sin descripción"}</small></div>
                  <div className="char-actions">
                    <button className="link" onClick={() => setCharDraft({ id: c.id, name: c.name, description: c.description, photo_url: c.photo_url })}>Editar</button>
                    <button className="link" onClick={async () => {
                      if (!confirm(`¿Borrar a ${c.name}?`)) return;
                      try { await deleteCharacter(c.id); setCharacters((l) => l.filter((x) => x.id !== c.id)); setCastIds((ids) => ids.filter((x) => x !== c.id)); } catch (e) { setNotice(errMsg(e)); }
                    }}>Borrar</button>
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
            <div className="chips" role="radiogroup" aria-label="Cómo escribir el guion">
              <button className={mode === "ia" ? "on" : ""} onClick={() => setMode("ia")}>La IA escribe el guion</button>
              <button className={mode === "propio" ? "on" : ""} onClick={() => setMode("propio")}>Tengo mi guion</button>
            </div>
            {mode === "ia" ? (
              <>
                <label className="field">Idea de la historia
                  <textarea value={idea} maxLength={4000} onChange={(e) => setIdea(e.target.value)} placeholder="Una niña descubre que el viejo faro de su pueblo habla, y juntos deben salvar a los pescadores de una tormenta que no es natural." />
                </label>
                <label className="field">Duración: <strong>{minutes} min</strong>
                  <input type="range" min={1} max={25} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
                </label>
              </>
            ) : (
              <label className="field">Tu guion
                <textarea className="tall" value={script} onChange={(e) => setScript(e.target.value)} placeholder={"Cada párrafo es una escena. Pon notas de plano entre [corchetes].\n\nAna sube las escaleras del faro con el corazón en un puño. [plano desde abajo, luz de tormenta]\n\nArriba, la vieja lámpara parpadea… y le habla."} />
              </label>
            )}
            <p className="label">Estilo</p>
            <div className="chips">{STORY_STYLES.map((s) => <button key={s} className={style === s ? "on" : ""} onClick={() => setStyle(s)}>{s}</button>)}</div>
            <div className="row3">
              <div>
                <p className="label">Formato</p>
                <div className="chips">{(["16:9", "9:16", "1:1"] as const).map((a) => <button key={a} className={aspect === a ? "on" : ""} onClick={() => setAspect(a)}>{a}</button>)}</div>
              </div>
              <div>
                <p className="label">Voz</p>
                <select value={voice} onChange={(e) => setVoice(e.target.value)} aria-label="Voz">{VOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              </div>
            </div>
            <button className="btn wide lg" disabled={!!progress} onClick={() => void (mode === "ia" ? writeWithAI() : useOwnScript())}>
              {mode === "ia" ? "Escribir guion con IA" : "Crear escenas con mi guion"}
            </button>
            {mode === "ia" ? <p className="muted small">25 min ≈ 10 capítulos y ~120 escenas. Escribir el guion no gasta créditos.</p> : null}
          </div>
          <div className="card">
            <h2>Reparto</h2>
            <p className="muted small">Marca los personajes que salen en esta historia.</p>
            {characters.length === 0 ? (
              <p className="muted">No tienes personajes. <button className="link" onClick={() => setTab("personajes")}>Crear uno</button></p>
            ) : (
              <div className="char-list">
                {characters.map((c) => (
                  <label key={c.id} className={`char-item pick${castIds.includes(c.id) ? " on" : ""}`}>
                    <input type="checkbox" checked={castIds.includes(c.id)} onChange={(e) => setCastIds((ids) => (e.target.checked ? [...ids, c.id] : ids.filter((x) => x !== c.id)))} />
                    {c.photo_url ? <img src={c.photo_url} alt="" /> : <div className="ph">{c.name.slice(0, 1)}</div>}
                    <div><strong>{c.name}</strong><small>{c.description || "Sin descripción"}</small></div>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {tab === "escenas" ? (
        scenes.length === 0 ? (
          <div className="card"><p className="muted">Aún no hay escenas. Escribe o pega el guion en el paso 2.</p></div>
        ) : (
          <>
            <div className="card stories-bar">
              <div>
                <strong>{story?.title}</strong>
                <small className="muted"> · {scenes.length} escenas · ~{formatTime(total)} · {ready} listas</small>
              </div>
              <button className="btn" disabled={!!progress || !missingCost} onClick={() => void generateAll()}>
                {missingCost ? `Generar lo que falta (${missing.images.length} imágenes + ${missing.voices.length} voces = ${missingCost} créditos)` : "Todo generado"}
              </button>
            </div>
            <div className="scene-list">
              {scenes.map((s) => (
                <div key={s.id} className="scene card">
                  <div className="scene-media">
                    {s.video_url ? <video src={s.video_url} muted loop playsInline autoPlay /> : s.image_url ? <img src={s.image_url} alt="" loading="lazy" /> : <div className="ph">{busyScenes[s.id] === "image" ? "Dibujando…" : "Sin imagen"}</div>}
                    <span className="scene-n">{s.idx + 1}</span>
                  </div>
                  <div className="scene-body">
                    <textarea aria-label={`Narración escena ${s.idx + 1}`} defaultValue={s.narration} maxLength={1500} onBlur={(e) => { if (e.target.value !== s.narration) void saveSceneText(s, { narration: e.target.value }); }} />
                    <input aria-label={`Descripción visual escena ${s.idx + 1}`} defaultValue={s.visual} maxLength={1500} placeholder="Descripción visual (opcional)" onBlur={(e) => { if (e.target.value !== s.visual) void saveSceneText(s, { visual: e.target.value }); }} />
                    <div className="scene-tools">
                      {cast.map((c) => (
                        <button key={c.id} className={`tag${s.character_ids.includes(c.id) ? " on" : ""}`} onClick={() => void saveSceneText(s, { character_ids: s.character_ids.includes(c.id) ? s.character_ids.filter((x) => x !== c.id) : [...s.character_ids, c.id] })}>{c.name}</button>
                      ))}
                      <select aria-label="Movimiento" value={s.motion} onChange={(e) => void saveSceneText(s, { motion: e.target.value as Motion })}>{MOTIONS.map(([m, l]) => <option key={m} value={m}>{l}</option>)}</select>
                    </div>
                    <div className="scene-tools">
                      <button className="ghost sm" disabled={!!busyScenes[s.id]} onClick={() => void generateOne(s, "image")}>{busyScenes[s.id] === "image" ? "Dibujando…" : s.image_url ? "Otra imagen" : "Imagen"}</button>
                      <button className="ghost sm" disabled={!!busyScenes[s.id]} onClick={() => void generateOne(s, "voice")}>{busyScenes[s.id] === "voice" ? "Grabando…" : s.audio_url ? "Otra voz" : "Voz"}</button>
                      <button className="ghost sm" disabled={!!busyScenes[s.id] || !s.image_url} title="Convierte la imagen en un clip de vídeo IA" onClick={() => void generateOne(s, "i2v")}>{busyScenes[s.id] === "i2v" ? "Animando…" : s.video_url ? "Otro vídeo IA" : "Vídeo IA"}</button>
                      {s.audio_url ? <audio controls preload="none" src={s.audio_url} /> : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )
      ) : null}

      {tab === "ver" ? <StoryViewer scenes={scenes} aspect={story?.aspect || "16:9"} title={story?.title || "historia"} /> : null}
    </div>
  );
}

function StoryViewer({ scenes, aspect, title }: { scenes: Scene[]; aspect: string; title: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<StoryPlayer | null>(null);
  const [loaded, setLoaded] = useState<[number, number]>([0, 0]);
  const [t, setT] = useState(0);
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
    p.onTick = (time) => setT(time);
    p.onEnd = () => setPlaying(false);
    void p.load((d, n) => setLoaded([d, n]));
    return () => { p.destroy(); playerRef.current = null; };
  }, [playable, W, H]);

  useEffect(() => () => { if (download) URL.revokeObjectURL(download.url); }, [download]);

  if (!playable.length) return <div className="card"><p className="muted">Genera al menos una imagen en «Escenas» para ver la historia.</p></div>;
  const dur = totalSeconds(playable);
  const missingVoices = playable.filter((s) => !s.audio_url).length;

  async function doExport() {
    const p = playerRef.current;
    if (!p) return;
    setMsg(""); setDownload(null); setExporting(true); setPlaying(true);
    const ctrl = new AbortController(); exportAbort.current = ctrl;
    try {
      const { blob, ext } = await p.record(undefined, ctrl.signal);
      const name = `${title.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60) || "historia"}.${ext}`;
      setDownload({ url: URL.createObjectURL(blob), name });
      setMsg(ext === "webm" ? "Vídeo listo (WebM). Se ve en Chrome, VLC y YouTube." : "Vídeo listo.");
    } catch (e) {
      if ((e as Error).name !== "AbortError") setMsg(errMsg(e));
    } finally { setExporting(false); setPlaying(false); }
  }

  return (
    <div className="viewer">
      <div className={`viewer-stage a${aspect.replace(":", "x")}`}>
        <canvas ref={canvasRef} width={W} height={H} />
        {loaded[0] < loaded[1] ? <div className="viewer-loading">Cargando escenas {loaded[0]}/{loaded[1]}…</div> : null}
      </div>
      <div className="viewer-controls card">
        <button className="btn" disabled={exporting || loaded[0] < loaded[1]} onClick={() => { const p = playerRef.current; if (!p) return; if (p.playing) { p.pause(); setPlaying(false); } else { p.play(); setPlaying(true); } }}>{playing && !exporting ? "Pausa" : "Reproducir"}</button>
        <input type="range" min={0} max={Math.max(1, Math.floor(dur))} value={Math.floor(t)} disabled={exporting} aria-label="Posición" onChange={(e) => { const v = Number(e.target.value); setT(v); playerRef.current?.seek(v); }} />
        <span className="muted small">{formatTime(t)} / {formatTime(dur)}</span>
      </div>
      <div className="card viewer-export">
        <p><strong>Exportar vídeo</strong></p>
        <p className="muted small">El vídeo se graba en tu navegador mientras se reproduce: tarda lo mismo que dura (~{formatTime(dur)}). No cierres ni cambies de pestaña. Gratis: no gasta créditos.{missingVoices ? ` Ojo: ${missingVoices} escenas no tienen voz todavía.` : ""}</p>
        <div className="row-between">
          {exporting ? (
            <button className="ghost" onClick={() => exportAbort.current?.abort()}>Cancelar grabación ({formatTime(t)})</button>
          ) : (
            <button className="btn" disabled={loaded[0] < loaded[1]} onClick={() => void doExport()}>Grabar y descargar</button>
          )}
          {download ? <a className="btn" href={download.url} download={download.name}>Descargar {download.name}</a> : null}
        </div>
        {msg ? <p className="notice">{msg}</p> : null}
      </div>
    </div>
  );
}
