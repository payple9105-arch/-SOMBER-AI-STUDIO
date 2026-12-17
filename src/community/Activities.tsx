// Actividades: misiones que dan créditos y el reto semanal de la comunidad.
import { useEffect, useMemo, useState } from "react";
import { CalendarCheck, Flame, Gift, Heart, ImagePlus, Trophy, Upload, Trash2, Sparkles, LayoutTemplate } from "lucide-react";
import {
  claimReward, createChallenge, currentChallenge, listEntries, myRecentImages, myRewards, myVotes, removeEntry,
  resolveChallenge, shrinkImage, submitEntry, toggleVote, uploadCommunityImage,
  type Challenge, type Entry, type Rewards,
} from "../lib/community";
import type { Profile } from "../lib/supabase";
import { useI18n } from "../i18n";
import type { Key } from "../i18n/es";
import { communityError } from "./errors";

type Props = {
  loggedIn: boolean;
  isCreator: boolean;
  userId: string | null;
  onLogin: () => void;
  onProfile: (p: Profile) => void;
  go: (screen: "Imagenes" | "Comunidad") => void;
};

type Mission = {
  id: "daily" | "first_creation" | "weekly_creator" | "first_template";
  icon: typeof Gift;
  credits: number;
  done: boolean;
  claimed: boolean;
  progress?: [number, number];
  action?: () => void;
  actionLabel?: Key;
};

function timeLeft(iso: string, t: (k: Key, v?: Record<string, string | number>) => string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return t("act.ended");
  const d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000);
  return d ? t("act.leftDays", { d, h }) : t("act.leftHours", { h: Math.max(1, h) });
}

export default function Activities({ loggedIn, isCreator, userId, onLogin, onProfile, go }: Props) {
  const { t } = useI18n();
  const err = (e: unknown) => communityError(t, e);
  const [rw, setRw] = useState<Rewards | null>(null);
  const [ch, setCh] = useState<Challenge | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [votes, setVotes] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [pick, setPick] = useState("");
  const [caption, setCaption] = useState("");
  const [newCh, setNewCh] = useState({ title: "", theme: "", days: 7 });
  const recent = useMemo(() => myRecentImages(), []);

  async function load() {
    try {
      const c = await currentChallenge();
      setCh(c);
      if (c) setEntries(await listEntries(c.id));
      if (loggedIn) {
        setRw(await myRewards());
        setVotes(await myVotes());
      }
    } catch (e) { setNotice(err(e)); }
  }
  useEffect(() => { void load(); }, [loggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  async function claim(m: Mission) {
    if (!loggedIn) { onLogin(); return; }
    setBusy(m.id); setNotice("");
    try {
      onProfile(await claimReward(m.id));
      setNotice(t("act.claimedOk", { n: m.credits }));
      setRw(await myRewards());
    } catch (e) { setNotice(err(e)); } finally { setBusy(""); }
  }

  const missions: Mission[] = rw ? [
    { id: "daily", icon: CalendarCheck, credits: 1, done: true, claimed: rw.daily_claimed },
    { id: "first_creation", icon: Sparkles, credits: 3, done: rw.real_jobs_total >= 1, claimed: rw.first_creation_claimed, progress: [Math.min(1, rw.real_jobs_total), 1], action: () => go("Imagenes"), actionLabel: "act.goCreate" },
    { id: "weekly_creator", icon: Flame, credits: 3, done: rw.real_jobs_week >= 5, claimed: rw.weekly_claimed, progress: [Math.min(5, rw.real_jobs_week), 5], action: () => go("Imagenes"), actionLabel: "act.goCreate" },
    { id: "first_template", icon: LayoutTemplate, credits: 2, done: rw.templates_published >= 1, claimed: rw.first_template_claimed, progress: [Math.min(1, rw.templates_published), 1], action: () => go("Comunidad"), actionLabel: "act.goPublish" },
  ] : [];

  const open = ch && !ch.resolved && new Date(ch.ends_at).getTime() > Date.now();
  const myEntry = entries.find((e) => e.user_id === userId);

  async function upload(file: File) {
    setBusy("upload");
    try { setPick(await uploadCommunityImage(await shrinkImage(file))); } catch (e) { setNotice(err(e)); } finally { setBusy(""); }
  }

  async function enter() {
    if (!ch) return;
    if (!pick) { setNotice(t("act.pickImage")); return; }
    setBusy("enter"); setNotice("");
    try {
      await submitEntry(ch.id, pick, caption.trim());
      setNotice(t("act.entered"));
      setPick(""); setCaption("");
      setEntries(await listEntries(ch.id));
    } catch (e) { setNotice(err(e)); } finally { setBusy(""); }
  }

  async function vote(e: Entry) {
    if (!loggedIn) { onLogin(); return; }
    try {
      const n = await toggleVote(e.id);
      setVotes((s) => { const c = new Set(s); if (c.has(e.id)) c.delete(e.id); else c.add(e.id); return c; });
      setEntries((l) => l.map((x) => (x.id === e.id ? { ...x, votes_count: n } : x)).sort((a, b) => b.votes_count - a.votes_count));
    } catch (er) { setNotice(err(er)); }
  }

  return (
    <div className="activities">
      <div>
        <h1>{t("act.title")}</h1>
        <p className="muted">{t("act.sub")}</p>
      </div>
      {notice ? <p className="notice">{notice}</p> : null}

      <section className="card">
        <div className="row-between">
          <h2 className="flush"><Gift size={18} aria-hidden /> {t("act.missions")}</h2>
          {rw ? <span className="pill">{t("act.earned", { n: rw.earned_total })}</span> : null}
        </div>
        {!loggedIn ? (
          <div className="stories-login"><p className="muted">{t("act.login")}</p><button className="btn" onClick={onLogin}>{t("common.login")}</button></div>
        ) : !rw ? <p className="muted">{t("com.loading")}</p> : (
          <div className="missions">
            {missions.map((m) => {
              const I = m.icon;
              return (
                <div key={m.id} className={`mission${m.claimed ? " claimed" : ""}`}>
                  <span className="mission-ico"><I size={20} aria-hidden /></span>
                  <div className="mission-body">
                    <strong>{t(`act.m.${m.id}` as Key)}</strong>
                    <small className="muted">{t(`act.m.${m.id}.desc` as Key)}{m.id === "daily" && rw.streak ? ` · ${t("act.streak", { n: rw.streak })}` : ""}</small>
                    {m.progress ? <div className="bar"><span style={{ width: `${(100 * m.progress[0]) / m.progress[1]}%` }} /></div> : null}
                  </div>
                  <div className="mission-act">
                    <span className="mission-cr">+{m.credits}</span>
                    {m.claimed ? <span className="muted small">{t("act.done")}</span>
                      : m.done ? <button className="btn tiny" disabled={busy === m.id} onClick={() => void claim(m)}>{t("act.claim")}</button>
                      : m.action && m.actionLabel ? <button className="ghost sm" onClick={m.action}>{t(m.actionLabel)}</button> : null}
                  </div>
                </div>
              );
            })}
            <div className="mission">
              <span className="mission-ico"><Heart size={20} aria-hidden /></span>
              <div className="mission-body">
                <strong>{t("act.m.template_uses")}</strong>
                <small className="muted">{t("act.m.template_uses.desc")}</small>
              </div>
              <div className="mission-act"><span className="mission-cr">+5 / +10 / +20</span></div>
            </div>
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="flush"><Trophy size={18} aria-hidden /> {t("act.challenge")}</h2>
        {!ch ? <p className="muted">{t("act.noChallenge")}</p> : (
          <>
            <div className="challenge-head">
              <div>
                <h3>{ch.title}</h3>
                <p>{ch.theme}</p>
              </div>
              <div className="challenge-meta">
                <span className={open ? "pill live" : "pill"}>{open ? timeLeft(ch.ends_at, t) : t("act.ended")}</span>
                <small className="muted">{t("act.prizes", { a: ch.prizes[0] ?? 0, b: ch.prizes[1] ?? 0, c: ch.prizes[2] ?? 0 })}</small>
              </div>
            </div>

            {open && loggedIn ? (
              <div className="entry-form">
                <p className="label">{myEntry ? t("act.changeEntry") : t("act.yourEntry")}</p>
                <div className="pick-grid">
                  {recent.map((r) => (
                    <button key={r.url} type="button" className={pick === r.url ? "on" : ""} onClick={() => setPick(r.url)}><img src={r.url} alt="" /></button>
                  ))}
                  <label className="pick-upload"><Upload size={18} aria-hidden /><span>{busy === "upload" ? t("story.uploading") : t("com.uploadImage")}</span>
                    <input hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
                  </label>
                </div>
                {!recent.length ? <p className="muted small"><button className="link" onClick={() => go("Imagenes")}><ImagePlus size={14} aria-hidden /> {t("act.createFirst")}</button></p> : null}
                <div className="lightbox-edit"><div className="row">
                  <input value={caption} maxLength={200} placeholder={t("act.caption")} onChange={(e) => setCaption(e.target.value)} />
                  <button className="btn" disabled={!!busy || !pick} onClick={() => void enter()}>{t("act.submit")}</button>
                </div></div>
                <p className="muted small">{t("act.entryHelp")}</p>
              </div>
            ) : open && !loggedIn ? (
              <button className="btn" onClick={onLogin}>{t("act.loginToJoin")}</button>
            ) : null}

            {entries.length ? (
              <div className="entries">
                {entries.map((e, i) => (
                  <div key={e.id} className="entry">
                    <img src={e.media_url} alt={e.caption} loading="lazy" />
                    {!open && i < 3 && e.votes_count > 0 ? <span className="entry-place">#{i + 1}</span> : null}
                    <div className="entry-foot">
                      <small>@{e.author_name}{e.caption ? ` · ${e.caption}` : ""}</small>
                      <button className={`tag${votes.has(e.id) ? " on" : ""}`} disabled={!open || e.user_id === userId} onClick={() => void vote(e)} aria-label={t("act.vote")}>
                        <Heart size={12} aria-hidden /> {e.votes_count}
                      </button>
                      {isCreator ? <button className="ghost sm" aria-label={t("common.delete")} onClick={async () => { if (!confirm(t("act.removeEntry"))) return; try { await removeEntry(e.id); setEntries((l) => l.filter((x) => x.id !== e.id)); } catch (er) { setNotice(err(er)); } }}><Trash2 size={12} aria-hidden /></button> : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="muted">{t("act.noEntries")}</p>}

            {isCreator ? (
              <div className="admin-box">
                <p className="label">{t("act.admin")}</p>
                {!ch.resolved ? (
                  <button className="btn-quiet" disabled={!!busy} onClick={async () => {
                    if (!confirm(t("act.confirmResolve"))) return;
                    setBusy("resolve");
                    try { const w = await resolveChallenge(ch.id); setNotice(w.length ? t("act.resolved", { list: w.map((x) => `#${x.place} @${x.author} (+${x.credits})`).join(", ") }) : t("act.resolvedNone")); await load(); } catch (e) { setNotice(err(e)); } finally { setBusy(""); }
                  }}><Trophy size={14} aria-hidden /> {t("act.resolve")}</button>
                ) : null}
                <div className="new-challenge">
                  <input value={newCh.title} maxLength={80} placeholder={t("act.newTitle")} onChange={(e) => setNewCh((c) => ({ ...c, title: e.target.value }))} />
                  <input value={newCh.theme} maxLength={500} placeholder={t("act.newTheme")} onChange={(e) => setNewCh((c) => ({ ...c, theme: e.target.value }))} />
                  <select value={newCh.days} onChange={(e) => setNewCh((c) => ({ ...c, days: Number(e.target.value) }))} aria-label={t("act.days")}>
                    {[3, 7, 14].map((d) => <option key={d} value={d}>{t("act.daysN", { n: d })}</option>)}
                  </select>
                  <button className="btn" disabled={!!busy || newCh.title.trim().length < 3} onClick={async () => {
                    setBusy("new");
                    try { await createChallenge(newCh.title.trim(), newCh.theme.trim(), newCh.days); setNewCh({ title: "", theme: "", days: 7 }); await load(); setNotice(t("act.created")); } catch (e) { setNotice(err(e)); } finally { setBusy(""); }
                  }}>{t("act.createChallenge")}</button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
