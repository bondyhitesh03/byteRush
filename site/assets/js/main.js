import { createUniverse } from './universe.js?v=__V__';
import { sfx } from './sound.js?v=__V__';

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const COARSE = matchMedia('(pointer: coarse)').matches;
const SMALL = () => innerWidth < 900;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const fmtDate = (d) => new Date(d).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });

/* ---------------- downloads (same links as before) ---------------- */
const REPO = 'bondyhitesh03/byteRush';
const BASE = `https://github.com/${REPO}/releases/latest/download/`;
const FILES = { macArm: 'ByteRush-mac-arm64.dmg', macX64: 'ByteRush-mac-x64.dmg', win: 'ByteRush-windows-x64.exe' };
$('#dl-mac-arm64').href = BASE + FILES.macArm;
$('#dl-mac-x64').href = BASE + FILES.macX64;
$('#dl-win').href = BASE + FILES.win;

const ua = navigator.userAgent;
const isMac = /Macintosh|Mac OS X/.test(ua), isWin = /Windows/.test(ua);
function setPrimary(label, file, rowId) {
  for (const a of $$('[data-dl="primary"]')) {
    const l = $('[data-dl-label]', a);
    if (!l) continue;                // the nav button keeps scrolling to the download section
    a.href = BASE + file; l.textContent = label;
  }
  $$('.platform').forEach((p) => p.classList.toggle('mine', p.id === rowId));
}
if (isMac) {
  setPrimary('Download for Mac', FILES.macArm, 'dl-mac-arm64');
  // Chrome and Edge can tell Intel from Apple Silicon; Safari can't, so Apple Silicon (the common case) stays the default.
  navigator.userAgentData?.getHighEntropyValues?.(['architecture']).then((v) => {
    if (v.architecture === 'x86') setPrimary('Download for Mac (Intel)', FILES.macX64, 'dl-mac-x64');
  }).catch(() => {});
} else if (isWin) {
  setPrimary('Download for Windows', FILES.win, 'dl-win');
}
// Latest version, date and file sizes. The page already states the current version; GitHub only refines it.
fetch(`https://api.github.com/repos/${REPO}/releases/latest`).then((r) => (r.ok ? r.json() : null)).then((r) => {
  if (!r || !r.tag_name) return;
  const v = r.tag_name.replace(/^v/, '');
  const date = fmtDate(r.published_at);
  $('#hero-meta').textContent = `Version ${v}, free for Mac and Windows`;
  $('#dl-ver').textContent = `Version ${v}, released ${date}. Free.`;
  for (const a of r.assets || []) {
    const el = $(`[data-file="${a.name}"]`);
    if (el) el.textContent = `${Math.round(a.size / 1e6)} MB ${a.name.slice(a.name.lastIndexOf('.'))}`;
  }
  $('#rf-version').textContent = v; $('#rf-date').textContent = date;
  const list = $('#sum-list'), sums = (r.assets || []).filter((a) => a.digest);
  list.innerHTML = '';
  if (!sums.length) list.innerHTML = '<li class="dim">See the release page on GitHub.</li>';
  for (const a of sums) {
    const li = document.createElement('li'), hash = a.digest.replace(/^sha256:/, '');
    li.innerHTML = `<span>${a.name}</span><code>${hash}</code><button type="button" class="sum-copy">copy</button>`;
    $('button', li).addEventListener('click', (e) => { navigator.clipboard?.writeText(hash).then(() => { e.target.textContent = 'copied'; setTimeout(() => (e.target.textContent = 'copy'), 1500); }).catch(() => {}); });
    list.append(li);
  }
}).catch(() => { const l = $('#sum-list'); if (l) l.innerHTML = '<li class="dim">Couldn\'t reach GitHub. The checksums are listed on the release page.</li>'; });
// release dates for the changelog, and notes for any newer release written on GitHub
fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`).then((r) => (r.ok ? r.json() : null)).then((rels) => {
  if (!Array.isArray(rels)) return;
  const log = $('#changelog');
  for (const rel of rels) {
    const v = rel.tag_name.replace(/^v/, ''), date = fmtDate(rel.published_at);
    let row = [...log.children].find((li) => $('b', li)?.firstChild?.textContent.trim() === v);
    if (!row && rel.body) { row = document.createElement('li'); row.innerHTML = `<b>${v}</b><span></span>`; $('span', row).textContent = rel.body.trim().split('\n')[0]; log.prepend(row); }
    if (row && !$('b small', row)) { const sm = document.createElement('small'); sm.textContent = date; $('b', row).append(sm); }
  }
}).catch(() => {});

/* ---------------- install tabs ---------------- */
function tab(which) {
  for (const [id, panel] of [['t-mac', 'p-mac'], ['t-win', 'p-win']]) {
    const on = id === `t-${which}`; $('#' + id).setAttribute('aria-selected', on); $('#' + panel).hidden = !on;
  }
}
$('#t-mac').onclick = () => tab('mac');
$('#t-win').onclick = () => tab('win');
if (isWin) tab('win');

/* ---------------- split headings into characters ---------------- */
// Only real spaces separate words: a non-breaking space (&nbsp;) stays inside its word so the last two words never split.
const SPACES = /([ \t\n\r]+)/;
for (const el of $$('[data-split]')) {
  const label = el.getAttribute('aria-label') || el.textContent.replace(/\s+/g, ' ').trim();
  el.setAttribute('aria-label', label);
  let i = 0;
  const splitNode = (node) => {
    const frag = document.createDocumentFragment();
    for (const w of node.textContent.split(SPACES)) {
      if (!w) continue;
      if (SPACES.test(w) && !w.trim()) { frag.append(' '); continue; }
      const ws = document.createElement('span'); ws.className = 'w'; ws.setAttribute('aria-hidden', 'true');
      for (const ch of w) { const c = document.createElement('span'); c.className = 'c'; c.textContent = ch; c.style.setProperty('--i', i++); ws.append(c); }
      frag.append(ws);
    }
    return frag;
  };
  const lines = $$('.line', el);
  if (lines.length) lines.forEach((l) => { const f = splitNode(l); l.textContent = ''; l.append(f); });
  else { const f = splitNode(el); el.textContent = ''; el.append(f); }
}

/* ---------------- reveal on view ---------------- */
// Typed lines and counters start empty, so their final text doesn't flash before the animation clears it.
for (const el of $$('[data-type]')) { el.dataset.text = el.textContent; if (!REDUCED) el.classList.add('pre-type'); }
if (!REDUCED) for (const el of $$('[data-count]')) el.textContent = '0';

function typeOut(el) {
  return new Promise((done) => {
    if (el.dataset.typed) { done(); return; } el.dataset.typed = '1';
    const text = el.dataset.text;
    el.classList.remove('pre-type');
    if (REDUCED) { el.textContent = text; done(); return; }
    const speed = Number(el.dataset.typeSpeed || 24);
    el.textContent = ''; el.classList.add('typing');
    let i = 0;
    const tick = () => {
      el.textContent = text.slice(0, ++i); sfx.key();
      if (i < text.length) setTimeout(tick, speed + Math.random() * speed * .6);
      else { done(); setTimeout(() => el.classList.remove('typing'), 900); }
    };
    setTimeout(tick, 250);
  });
}
// Lines that belong together (the compiler message) type one after another, like a real terminal.
async function typeGroup(box) { for (const line of $$('[data-type]', box)) await typeOut(line); }
function countUp(el) {
  if (el.dataset.counted) return; el.dataset.counted = '1';
  const to = Number(el.dataset.count); if (REDUCED) { el.textContent = to; return; }
  const t0 = performance.now(), dur = 1600;
  const f = (now) => { const p = clamp((now - t0) / dur); el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(f); };
  requestAnimationFrame(f);
}
$$('.ladder li').forEach((li, n) => li.style.setProperty('--n', n));
$$('.why li').forEach((li, n) => li.style.setProperty('--rd', `${.05 + (n % 3) * .08}s`));
const revealIO = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    const el = e.target; el.classList.add('in'); revealIO.unobserve(el);
    if (el.matches('.err-print')) { sfx.error(); typeGroup(el); }
    else if (el.hasAttribute('data-type')) typeOut(el);
    if (el.matches('.badges')) setTimeout(() => sfx.unlock(), 500);
    if (el.matches('.score')) setTimeout(() => sfx.success(), 1700);
    if (el.matches('.run-log')) setTimeout(() => sfx.success(), 1500);
    if (el.hasAttribute('data-count')) countUp(el);
    $$('[data-count]', el).forEach(countUp);
  }
}, { threshold: 0.18, rootMargin: '0px 0px -8% 0px' });
if (!REDUCED) $$('.shot:not(.lang-shot), .compare, .demo-frame, .tour-frame, .tool > .frame-video, .new-card').forEach((el) => el.classList.add('reveal-media'));
$$('[data-split], [data-reveal], [data-type]:not(.err-print [data-type]), [data-count], .ladder, .score, .filing, .xp, .badges, .why li, .err-print, .run-log, .reveal-media')
  .forEach((el) => revealIO.observe(el));
// the hero headline assembles on load
requestAnimationFrame(() => { $('.hero-title').classList.add('in'); $$('.hero [data-reveal]').forEach((el) => el.classList.add('in')); });
setTimeout(() => document.body.classList.remove('is-loading'), 3500);

/* ---------------- the 3D universe ---------------- */
let universe = null;
const canvas = $('#universe');
const sceneNames = () => [...new Set([...$$('[data-scene]').map((s) => s.dataset.scene), ...$$('.langs [data-glyph]').map((b) => 'glyph:' + b.dataset.glyph), 'shatter'])];
function startUniverse(logo) {
  try { universe = createUniverse(canvas, { logo, reducedMotion: REDUCED, small: SMALL() || COARSE }); } catch (e) { universe = null; }
  if (!universe) {
    document.body.classList.add('no-gl');
    const img = new Image(); img.src = 'logo-mark.png'; img.alt = ''; img.className = 'hero-fallback'; $('.hero').append(img);
    return;
  }
  $('#hud-particles').textContent = `bytes ${universe.count.toLocaleString('en-US')}`;
  onScroll();                                   // a page opened part-way down (#download) starts with the right camera
  applyScene(currentScene, true);
  // Glyph shapes are drawn with JetBrains Mono, so wait for that weight before building them, then build the rest while idle.
  const fontReady = document.fonts?.load ? document.fonts.load('800 220px "JetBrains Mono"').catch(() => {}) : Promise.resolve();
  Promise.race([fontReady, new Promise((r) => setTimeout(r, 4000))]).then(() => {
    universe.refreshGlyphs(); applyScene(currentScene, true);
    universe.prewarm(sceneNames());
  });
}
const logoImg = new Image();
logoImg.onload = () => startUniverse(logoImg);
logoImg.onerror = () => startUniverse(null);
logoImg.src = 'logo-mark.png';

let currentScene = $('.hero');
let lastSceneName = '';
function applyScene(sec, force = false) {
  if (!sec) return;
  if (sec === currentScene && !force && universe) return;
  currentScene = sec;
  if (!universe) return;
  const d = sec.dataset;
  let name = d.scene || 'field';
  if (sec.id === 'languages') name = 'glyph:' + ($('.langs [aria-selected="true"]')?.dataset.glyph || '{ }');
  const small = SMALL();
  if (lastSceneName && name !== lastSceneName) sfx.whoosh();
  lastSceneName = name;
  universe.setShape(name, {
    x: small ? 0 : Number(d.sceneX || 0),
    y: small ? (sec.classList.contains('hero') ? 1.6 : 0) : Number(d.sceneY || 0),
    scale: (small ? 0.62 : 1) * Number(d.sceneScale || 1),
    ember: Number(d.ember || 0),
  });
}
// Which scene is showing: the top-level section under the middle of the screen, unless part of it asks for a calmer
// scene. That calmer scene takes over from where it starts until the section ends, so the particles don't
// re-form and scatter again in the gaps between its parts.
const topScenes = [$('.hero'), ...$$('main > section[data-scene]').filter((s) => !s.classList.contains('hero'))];
const nestedScenes = new Map(topScenes.map((s) => [s, $$('[data-scene]', s)]));
function pickScene(mid) {
  let sec = null;
  for (const s of topScenes) { const r = s.getBoundingClientRect(); if (r.top <= mid && r.bottom > mid) { sec = s; break; } }
  if (!sec) return null;
  let pick = sec;
  for (const n of nestedScenes.get(sec)) if (n.getBoundingClientRect().top <= mid) pick = n;
  return pick;
}

/* ---------------- pointer: universe, HUD, cursor ---------------- */
const cursor = $('.cursor'), hud = $('#hud-pointer'), hero = $('.hero');
let cx = 0, cy = 0, tx = 0, ty = 0, seen = false, cursorRaf = 0, hudText = '', heroVisible = true;
new IntersectionObserver(([e]) => { heroVisible = e.isIntersecting; }).observe(hero);
function cursorFrame() {
  cursorRaf = 0;
  cx += (tx - cx) * .22; cy += (ty - cy) * .22;
  if (Math.abs(tx - cx) < .1 && Math.abs(ty - cy) < .1) { cx = tx; cy = ty; } else cursorRaf = requestAnimationFrame(cursorFrame);
  cursor.style.transform = `translate3d(${cx}px, ${cy}px, 0)`;
  if (heroVisible && hud && hud.textContent !== hudText) hud.textContent = hudText;
}
const wake = () => { if (!cursorRaf) cursorRaf = requestAnimationFrame(cursorFrame); };
addEventListener('pointermove', (e) => {
  tx = e.clientX; ty = e.clientY;
  if (!seen) { cx = tx; cy = ty; seen = true; }         // appear under the pointer, don't fly in from the middle
  const nx = (e.clientX / innerWidth) * 2 - 1, ny = -((e.clientY / innerHeight) * 2 - 1);
  if (e.pointerType === 'mouse') universe?.setPointer(nx, ny);
  hudText = `x ${nx.toFixed(2)}  y ${ny.toFixed(2)}`;
  if (!COARSE && !REDUCED) { if (e.pointerType === 'mouse') cursor.classList.add('on'); wake(); }
  else if (heroVisible && hud) hud.textContent = hudText;
}, { passive: true });
// Leaving the window, or moving into the live demo (an iframe stops sending us pointer events), hides the ring.
const hideCursor = () => { universe?.clearPointer(); cursor.classList.remove('on', 'hover', 'down'); seen = false; };
document.addEventListener('pointerout', (e) => { if (!e.relatedTarget || e.relatedTarget.tagName === 'IFRAME') hideCursor(); });
addEventListener('blur', hideCursor);
addEventListener('pointerdown', () => cursor.classList.add('down'));
addEventListener('pointerup', () => cursor.classList.remove('down'));
let hoverEl = null;
document.addEventListener('pointerover', (e) => {
  if (e.target.tagName === 'IFRAME') { hideCursor(); return; }
  const t = e.target.closest('a, button, [data-zoom], input[type=range], summary');
  cursor.classList.toggle('hover', Boolean(t));
  if (t && t !== hoverEl) sfx.hover();
  hoverEl = t;
});
document.addEventListener('click', (e) => { if (e.target.closest('a, button, [data-zoom]') && !e.target.closest('.sound-toggle')) sfx.click(); });

/* ---------------- magnetic buttons ---------------- */
// The pull is measured from where the button sits at rest (its live position minus the pull already applied),
// so it settles smoothly instead of chasing its own transform and jittering.
if (!COARSE && !REDUCED) {
  for (const el of $$('[data-magnetic], [data-magnetic-soft]')) {
    const soft = el.hasAttribute('data-magnetic-soft'), inner = soft ? null : el.querySelector('span');
    let px = 0, py = 0, raf = 0, active = false;
    const frame = () => {
      raf = 0; if (!active) return;
      const r = el.getBoundingClientRect(), tr = getComputedStyle(el).transform, m = tr && tr !== 'none' ? new DOMMatrixReadOnly(tr) : { m41: 0, m42: 0 };
      const dx = px - (r.left - m.m41 + r.width / 2), dy = py - (r.top - m.m42 + r.height / 2);
      const s = soft ? .04 : .32;
      el.style.transform = `translate3d(${(dx * s).toFixed(1)}px, ${(dy * s).toFixed(1)}px, 0)`;
      if (inner) inner.style.transform = `translate3d(${(dx * .12).toFixed(1)}px, ${(dy * .12).toFixed(1)}px, 0)`;
    };
    el.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') active = true; });
    el.addEventListener('pointermove', (e) => { if (!active) return; px = e.clientX; py = e.clientY; if (!raf) raf = requestAnimationFrame(frame); });
    el.addEventListener('pointerleave', () => { active = false; cancelAnimationFrame(raf); raf = 0; el.style.transform = ''; if (inner) inner.style.transform = ''; });
  }
}

/* ---------------- scroll: progress, nav, scrubbed transforms, scene ---------------- */
const nav = $('#nav');
const tilts = $$('[data-tilt], .fan, .shot-float').map((el) => ({ el, fan: el.classList.contains('fan'), p: -1 }));
let lastY = scrollY, travel = 0, navAway = false, navSolid = false, ticking = false;
function onScroll() {
  ticking = false;
  // Read everything first, then write, so the browser lays the page out once per frame instead of once per element.
  const y = scrollY, vh = innerHeight, max = document.documentElement.scrollHeight - vh;
  const rects = tilts.map((t) => t.el.getBoundingClientRect());
  const scene = pickScene(vh / 2);

  universe?.setScroll(clamp(y / Math.max(1, max)));
  // The nav hides after a deliberate scroll down and returns on a deliberate scroll up; tiny or slowing scrolls
  // don't make it flicker in and out.
  const dy = y - lastY; lastY = y;
  if (dy && Math.sign(dy) !== Math.sign(travel)) travel = 0;
  travel += dy;
  let away = navAway;
  if (y < 300) away = false; else if (travel > 40) away = true; else if (travel < -24) away = false;
  if (away !== navAway) { navAway = away; nav.classList.toggle('away', away); }
  if ((y > 40) !== navSolid) { navSolid = y > 40; nav.classList.toggle('solid', navSolid); }

  tilts.forEach((t, i) => {
    const r = rects[i];
    if (r.bottom < -100 || r.top > vh + 100) return;
    const p = REDUCED ? 1 : Math.round((t.fan ? clamp((vh * .85 - r.top) / (vh * .55)) : clamp((vh - r.top) / (vh * .7))) * 500) / 500;
    if (p !== t.p) { t.p = p; t.el.style.setProperty('--p', p); }
  });
  if (scene) applyScene(scene);
}
const requestScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } };
addEventListener('scroll', requestScroll, { passive: true });
// Resizes come in bursts (and constantly on phones while the address bar moves): handle the last one per frame.
let lastW = innerWidth, resizeRaf = 0;
addEventListener('resize', () => {
  cancelAnimationFrame(resizeRaf);
  resizeRaf = requestAnimationFrame(() => {
    const widthChanged = innerWidth !== lastW; lastW = innerWidth;
    onScroll();
    if (widthChanged) applyScene(currentScene, true);
  });
});
onScroll();

// active section in the nav and the call stack
const navLinks = $$('.nav nav a'), stackLinks = $$('.stack a');
const FEATURES = ['tour', 'playground', 'projects', 'suggest', 'coach', 'debugger', 'assist', 'photo', 'grading', 'practice', 'notebook', 'learn', 'tools', 'undo', 'progress', 'offline'];
const sectionIO = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    const id = e.target.id || 'top';
    stackLinks.forEach((a) => a.classList.toggle('on', a.dataset.stack === id));
    setDemoActive(id === 'demo'); // the rail would sit on top of the live demo
    const group = FEATURES.includes(id) ? 'playground' : id === 'why' ? '' : id;
    navLinks.forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#' + group));
  }
}, { rootMargin: '-48% 0px -48% 0px' });
[$('.hero'), ...$$('main > section[id]')].forEach((s) => { if (!s.id) s.id = 'top-hero'; sectionIO.observe(s); });
$('.hero').id = 'top-hero';
stackLinks[0].dataset.stack = 'top-hero';

/* ---------------- before / after ---------------- */
for (const box of $$('[data-compare]')) {
  const input = $('input', box);
  const set = () => box.style.setProperty('--x', input.value + '%');
  input.addEventListener('input', set); set();
  // a short nudge when it first appears, so people notice it can be dragged; it stops the moment they grab it
  if (!REDUCED) {
    let raf = 0, touched = false;
    const stopNudge = () => { touched = true; cancelAnimationFrame(raf); };
    ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((ev) => input.addEventListener(ev, stopNudge, { passive: true }));
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return; io.disconnect();
      if (touched) return;
      const t0 = performance.now();
      const f = (now) => { if (touched) return; const p = clamp((now - t0) / 2200); input.value = 62 - Math.sin(p * Math.PI) * 30; set(); if (p < 1) raf = requestAnimationFrame(f); };
      raf = requestAnimationFrame(f);
    }, { threshold: .5 });
    io.observe(box);
  }
}

/* ---------------- videos ---------------- */
const vidIO = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const v = e.target; if (v.dataset.userPaused) continue;
    if (e.isIntersecting && !REDUCED) v.play().catch(() => {}); else if (!v.paused) v.pause();
  }
}, { threshold: .35 });
function wireVideo(v) {
  if (REDUCED) v.controls = true;
  vidIO.observe(v);
  const btn = v.parentElement.querySelector('.vid-toggle');
  if (!btn) return;
  const sync = () => { btn.textContent = v.paused ? 'play' : 'pause'; btn.setAttribute('aria-label', v.paused ? 'Play video' : 'Pause video'); btn.classList.toggle('paused', v.paused); };
  btn.addEventListener('click', () => { if (v.paused) { delete v.dataset.userPaused; v.play().catch(() => {}); } else { v.dataset.userPaused = '1'; v.pause(); } });
  v.addEventListener('play', sync); v.addEventListener('pause', sync); sync();
}
$$('video.feature-video').forEach(wireVideo);

// Optional recordings: list a file in media/manifest.json and its slot fills in automatically.
fetch('media/manifest.json').then((r) => (r.ok ? r.json() : null)).then((m) => {
  const have = new Set((m && m.recordings) || []);
  for (const slot of $$('[data-optional-media]')) {
    const src = slot.dataset.optionalMedia;
    if (!have.has(src.replace(/^media\//, ''))) continue;
    const v = document.createElement('video');
    Object.assign(v, { src, muted: true, loop: true, playsInline: true, preload: 'metadata' });
    v.className = 'feature-video'; if (slot.dataset.poster) v.poster = slot.dataset.poster;
    slot.prepend(v); slot.classList.add('filled');
    const b = document.createElement('button'); b.type = 'button'; b.className = 'vid-toggle mono'; b.textContent = 'pause'; slot.append(b);
    wireVideo(v);
  }
}).catch(() => {});

// Nothing of the particle field shows behind a fullscreen video, so stop drawing it.
document.addEventListener('fullscreenchange', () => { if (document.fullscreenElement) universe?.pause('fullscreen'); else universe?.resume('fullscreen'); });

/* ---------------- lightbox ---------------- */
const lb = $('#lightbox'), lbImg = $('img', lb);
let lbScrollY = 0;
function openLightbox(img) {
  lbImg.src = img.src; lbImg.alt = img.alt;          // always the full-size picture, even where the page shows a smaller copy
  const show = () => {
    if (lb.open) return;
    lbScrollY = scrollY;
    document.documentElement.classList.add('lb-open');     // the page behind doesn't scroll while the preview is up
    lb.showModal(); sfx.pop();
    universe?.pause('lightbox');                           // hidden behind the backdrop anyway
  };
  // decode first so the zoom-in animation runs on a ready picture instead of popping in half way
  (lbImg.decode ? lbImg.decode() : Promise.resolve()).then(show, show);
}
for (const fig of $$('[data-zoom]')) {
  fig.setAttribute('tabindex', '0'); fig.setAttribute('role', 'button');
  const img = $('img', fig);
  fig.setAttribute('aria-label', `Enlarge screenshot: ${img.alt}`);
  fig.addEventListener('click', () => openLightbox(img));
  fig.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLightbox(img); } });
}
lb.addEventListener('click', () => lb.close());
lb.addEventListener('close', () => {
  document.documentElement.classList.remove('lb-open');
  if (Math.abs(scrollY - lbScrollY) > 2) scrollTo({ top: lbScrollY, behavior: 'instant' });
  universe?.resume('lightbox');
});

/* ---------------- languages ---------------- */
const langTabs = $$('.langs [role="tab"]'), langFig = $('.lang-shot'), langImg = $('#lang-img');
let langToken = 0;
function pickLang(btn, focus = false) {
  if (btn.getAttribute('aria-selected') === 'true') { if (focus) btn.focus(); return; }
  langTabs.forEach((b) => { const on = b === btn; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; });
  if (focus) btn.focus();
  langFig.classList.add('swap');
  // Only the most recent click may swap the picture: a slow image from an earlier click can't overwrite a newer one.
  const token = ++langToken;
  const next = new Image();
  const swap = () => {
    if (token !== langToken) return;
    langImg.src = btn.dataset.shot; langImg.alt = btn.dataset.alt; langFig.setAttribute('aria-label', `Enlarge screenshot: ${btn.dataset.alt}`);
    requestAnimationFrame(() => { if (token === langToken) langFig.classList.remove('swap'); });
  };
  next.onload = next.onerror = () => setTimeout(swap, 120);   // even if the picture fails, never leave it faded out
  next.src = btn.dataset.shot;
  sfx.glitch();
  if (currentScene?.id === 'languages') { applyScene(currentScene, true); if (!REDUCED) universe?.burst(); }
}
langTabs.forEach((b, i) => {
  b.tabIndex = i === 0 ? 0 : -1;
  b.addEventListener('click', () => pickLang(b));
  b.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (d) { e.preventDefault(); pickLang(langTabs[(i + d + langTabs.length) % langTabs.length], true); }
  });
});

/* ---------------- sound toggle ---------------- */
const soundBtn = $('.sound-toggle');
function showSound(onNow) {
  soundBtn.setAttribute('aria-pressed', onNow); soundBtn.setAttribute('aria-label', onNow ? 'Turn sound off' : 'Turn sound on');
  $('.sound-label', soundBtn).textContent = onNow ? 'sound on' : 'sound off';
}
soundBtn.addEventListener('click', async () => { await sfx.set(!sfx.on); showSound(sfx.on); });
// Browsers only allow sound after a click or key press, so a remembered "on" starts with the visitor's first interaction.
if (sfx.wanted()) {
  const resume = async () => { removeEventListener('pointerdown', resume); removeEventListener('keydown', resume); if (!sfx.on) { await sfx.set(true); showSound(sfx.on); } };
  addEventListener('pointerdown', resume); addEventListener('keydown', resume);
}

/* ---------------- live demo ---------------- */
const DEMO = 'https://byterush.onrender.com';
let demoReady = false, demoInView = false;
// While someone is using the live demo, the particle field behind it pauses so the demo itself stays responsive.
function setDemoActive(on) {
  demoInView = on;
  document.body.classList.toggle('demo-active', on);
  if (on && demoReady) universe?.pause('demo'); else universe?.resume('demo');
}
for (const box of $$('[data-demo]')) {
  const body = $('.demo-body', box), status = $('.demo-status', box), start = $('[data-demo-start]', box);
  start.addEventListener('click', () => {
    if (body.querySelector('iframe')) return;
    body.classList.add('loading'); sfx.boot();
    const t0 = Date.now();
    const timer = setInterval(() => {
      const s = Math.round((Date.now() - t0) / 1000);
      status.textContent = s < 50 ? `Waking up the server… ${s}s` : `Almost there… ${s}s. Free servers can be slow to wake.`;
      if (s > 120) { clearInterval(timer); status.innerHTML = 'The server is taking too long. <a class="link-quiet" href="' + DEMO + '" target="_blank" rel="noopener">Open it in a new tab</a> instead.'; }
    }, 1000);
    const f = document.createElement('iframe');
    f.src = DEMO; f.title = 'ByteRush live demo'; f.loading = 'eager';
    f.allow = 'clipboard-read; clipboard-write';
    f.addEventListener('load', () => { clearInterval(timer); body.classList.remove('loading'); body.classList.add('ready'); sfx.success(); demoReady = true; setDemoActive(demoInView); });
    body.prepend(f);
  });
}

/* ---------------- product tour ---------------- */
for (const tour of $$('[data-tour]')) {
  const v = $('video', tour), btns = $$('[data-t]', tour);
  const seek = (t) => {
    if (v.readyState >= 1) { v.currentTime = t; v.play().catch(() => {}); return; }
    v.addEventListener('loadedmetadata', () => { v.currentTime = t; v.play().catch(() => {}); }, { once: true });
    v.preload = 'auto'; v.load();
  };
  btns.forEach((b) => b.addEventListener('click', () => seek(Number(b.dataset.t))));
  let shown = null;
  const mark = () => {
    let cur = btns[0];
    for (const b of btns) if (v.currentTime + 0.2 >= Number(b.dataset.t)) cur = b;
    const on = v.paused ? null : cur;
    if (on !== shown) { shown = on; btns.forEach((b) => b.classList.toggle('on', b === on)); }
  };
  v.addEventListener('timeupdate', mark); v.addEventListener('pause', mark); v.addEventListener('play', mark);
  $('[data-fullscreen]', tour)?.addEventListener('click', () => {
    if (v.requestFullscreen) v.requestFullscreen().catch(() => {}); else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
  });
}
