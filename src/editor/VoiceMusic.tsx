// Voces y música: locución a partir de texto (6 idiomas) y música de fondo con IA.
// Cada resultado se puede escuchar, descargar o mandar al editor.
import { useState } from "react";
import { Download, Mic, Music, Scissors } from "lucide-react";
import { paidGenerate } from "../lib/generate";
import type { Profile } from "../lib/supabase";
import { LANG_CODES, LANGS, STORY_VOICES, useI18n, voiceLang } from "../i18n";
import { communityError } from "../community/errors";
import type { InboxItem } from "./VideoEditor";

type Result = { id: string; kind: "voice" | "music"; url: string; label: string };
type Props = { loggedIn: boolean; onLogin: () => void; onProfile: (p: Profile) => void; toEditor: (item: InboxItem) => void };

async function save(url: string, name: string) {
  try {
    const blob = await (await fetch(url)).blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch { window.open(url, "_blank", "noopener"); }
}

export default function VoiceMusic({ loggedIn, onLogin, onProfile, toEditor }: Props) {
  const { t, lang } = useI18n();
  const [text, setText] = useState("");
  const [voice, setVoice] = useState(STORY_VOICES[lang][0][0]);
  const [prompt, setPrompt] = useState("");
  const [secs, setSecs] = useState(30);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [results, setResults] = useState<Result[]>([]);

  async function run(kind: "voice" | "music") {
    if (!loggedIn) { onLogin(); return; }
    setBusy(kind); setNotice("");
    try {
      const r = kind === "voice"
        ? await paidGenerate("voice", { text: text.trim(), voice, lang: voiceLang(voice) }, text.slice(0, 60))
        : await paidGenerate("music", { prompt: prompt.trim(), seconds: secs }, prompt.slice(0, 60));
      if (r.profile) onProfile(r.profile);
      setResults((l) => [{ id: crypto.randomUUID(), kind, url: r.url, label: (kind === "voice" ? text : prompt).slice(0, 60) }, ...l]);
    } catch (e) { setNotice(communityError(t, e)); } finally { setBusy(""); }
  }

  return (
    <div className="vm">
      <div>
        <h1>{t("nav.Voces")}</h1>
        <p className="muted">{t("vm.sub")}</p>
      </div>
      {notice ? <p className="notice">{notice}</p> : null}
      <div className="stories-grid">
        <div className="card">
          <h2 className="flush"><Mic size={18} aria-hidden /> {t("vm.voiceTitle")}</h2>
          <textarea value={text} maxLength={1500} onChange={(e) => setText(e.target.value)} placeholder={t("ed.voiceoverPh")} />
          <p className="label">{t("story.voice")}</p>
          <select value={voice} onChange={(e) => setVoice(e.target.value)} aria-label={t("story.voice")} className="vm-select">
            {[lang, ...LANG_CODES.filter((l) => l !== lang)].map((l) => <optgroup key={l} label={LANGS[l]["lang.name"]}>{STORY_VOICES[l].map(([v, k, n]) => <option key={v} value={v}>{`${n} (${t(k)})`}</option>)}</optgroup>)}
          </select>
          <button className="btn wide" disabled={busy === "voice" || !text.trim()} onClick={() => void run("voice")}>{busy === "voice" ? t("img.working") : t("vm.genVoice")}</button>
          <p className="muted small">{t("ed.voiceCost")}</p>
        </div>
        <div className="card">
          <h2 className="flush"><Music size={18} aria-hidden /> {t("ed.musicTitle")}</h2>
          <input className="vm-input" value={prompt} maxLength={500} onChange={(e) => setPrompt(e.target.value)} placeholder={t("ed.musicPh")} />
          <div className="chips">{t("ed.musicIdeas").split("|").map((m) => <button key={m} onClick={() => setPrompt(m)}>{m}</button>)}</div>
          <label className="field">{t("common.duration")}: {secs}s<input type="range" min={5} max={47} value={secs} onChange={(e) => setSecs(Number(e.target.value))} /></label>
          <button className="btn wide" disabled={busy === "music" || prompt.trim().length < 3} onClick={() => void run("music")}>{busy === "music" ? t("img.working") : t("vm.genMusic")}</button>
          <p className="muted small">{t("ed.musicCost")}</p>
        </div>
      </div>
      {results.length ? (
        <section className="card">
          <h2 className="flush">{t("vm.results")}</h2>
          <div className="vm-results">
            {results.map((r) => (
              <div key={r.id} className="vm-result">
                <span className="mission-ico">{r.kind === "voice" ? <Mic size={18} aria-hidden /> : <Music size={18} aria-hidden />}</span>
                <div className="vm-result-body"><strong>{r.label}</strong><audio controls src={r.url} preload="none" /></div>
                <div className="mine-actions">
                  <button className="ghost sm" onClick={() => void save(r.url, `somber-${r.kind}.${r.kind === "voice" ? "wav" : "wav"}`)}><Download size={14} aria-hidden /> {t("img.download")}</button>
                  <button className="btn tiny" onClick={() => toEditor({ kind: r.kind, src: r.url, name: r.label.slice(0, 30) })}><Scissors size={14} aria-hidden /> {t("vm.toEditor")}</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
