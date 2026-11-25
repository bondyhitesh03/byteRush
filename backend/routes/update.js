import { Router } from '../middleware/safeRouter.js';

// GET /api/update?force=1  Is there a newer ByteRush on GitHub? Only the desktop app knows its version (BYTERUSH_VERSION).
const router = Router();
const REPO = 'bondyhitesh03/byteRush';
const SIX_HOURS = 6 * 3600 * 1000;
let cache = { at: 0, release: null };

const parts = (v) => String(v || '').replace(/^v/i, '').split(/[.-]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
const newer = (a, b) => { const x = parts(a); const y = parts(b); for (let i = 0; i < 3; i++) { if (x[i] !== y[i]) return x[i] > y[i]; } return false; };

router.get('/', async (req, res) => {
  const current = (process.env.BYTERUSH_VERSION || '').replace(/^v/i, '');
  if (!current) return res.json({ status: 'ok', supported: false });
  if (req.query.force === '1' || !cache.release || Date.now() - cache.at > SIX_HOURS) {
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `ByteRush/${current}` }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) return res.json({ status: 'error', code: 'github', message: `Couldn't check for updates right now (GitHub answered ${r.status}). Try again later.` });
      const d = await r.json();
      cache = { at: Date.now(), release: { latest: String(d.tag_name || '').replace(/^v/i, ''), url: typeof d.html_url === 'string' ? d.html_url : '', publishedAt: d.published_at || '' } };
    } catch {
      return res.json({ status: 'error', code: 'network', message: "Couldn't reach GitHub. Check your internet connection and try again." });
    }
  }
  const { latest, url, publishedAt } = cache.release;
  res.json({ status: 'ok', supported: true, current, latest, newer: Boolean(latest) && newer(latest, current), url, publishedAt });
});

export default router;
