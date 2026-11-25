import { useEffect, useState } from 'react';
import { checkUpdate, type UpdateInfo } from '../services/api';
import { PREF, usePref } from '../utils/prefs';

const DOWNLOAD = 'https://bondyhitesh03.github.io/byteRush/#download';

// The banner at the top when a newer version of ByteRush is on GitHub. Checked once per launch (desktop app only).
export function UpdateBanner() {
  const [auto] = usePref(PREF.updateCheck, true);
  const [dismissed, setDismissed] = usePref<string>(PREF.updateDismissed, '');
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  useEffect(() => {
    if (!auto) return;
    const t = setTimeout(() => { void checkUpdate(false).then((r) => { if (r.ok) setInfo(r.info); }); }, 2500); // after the app has settled
    return () => clearTimeout(t);
  }, [auto]);
  if (!auto || !info?.supported || !info.newer || dismissed === info.latest) return null;
  return (
    <div className="keybar update"><span>🚀 ByteRush <b>v{info.latest}</b> is out. You have v{info.current}.</span>
      <a className="btnlink primary" href={DOWNLOAD} target="_blank" rel="noreferrer">Download</a>
      {info.url && <a className="btnlink" href={info.url} target="_blank" rel="noreferrer">What's new</a>}
      <button onClick={() => setDismissed(info.latest ?? '')}>Later</button>
    </div>
  );
}

// The "Updates" card in Settings.
export function UpdateSettings() {
  const [auto, setAuto] = usePref(PREF.updateCheck, true);
  const [, setDismissed] = usePref<string>(PREF.updateDismissed, '');
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { void checkUpdate(false).then((r) => { if (r.ok) setInfo(r.info); }); }, []);
  const now = async () => {
    setBusy(true); setMsg('');
    const r = await checkUpdate(true);
    setBusy(false);
    if (!r.ok) { setMsg(r.message); return; }
    setInfo(r.info); setDismissed('');
    setMsg(r.info.newer ? `ByteRush v${r.info.latest} is available.` : `You're on the latest version (v${r.info.current}).`);
  };
  if (info && !info.supported) return null; // the online demo and dev builds have nothing to update
  return (
    <div className="card">
      <h3>🚀 Updates</h3>
      <p className="muted">{info?.current ? <>You have ByteRush <b>v{info.current}</b>. </> : null}ByteRush can check GitHub for a newer version when it starts. Only the version number is fetched; nothing about you is sent.</p>
      <label className="switchrow"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Check for updates automatically</label>
      <div className="row"><button onClick={() => void now()} disabled={busy}>{busy ? 'Checking…' : 'Check now'}</button>
        {info?.newer && <a className="btnlink primary" href={DOWNLOAD} target="_blank" rel="noreferrer">Download v{info.latest}</a>}
        {info?.newer && info.url && <a className="btnlink" href={info.url} target="_blank" rel="noreferrer">What's new</a>}</div>
      {msg && <p className={info?.newer || msg.startsWith("You're") ? 'ok' : 'err'}>{msg}</p>}
    </div>
  );
}
