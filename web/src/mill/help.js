// In-app help: hover cards for the view dock (one line + a tiny looping animation of what the control does)
// and a one-time quick guide shown right after Begin on the first visit.

const svg = body => `<svg viewBox="0 0 120 64" aria-hidden="true">${body}</svg>`;
const box = '<path class="ln" d="M42 14 60 6l18 8v24l-18 8-18-8z"/><path class="ln" d="M42 14l18 8 18-8M60 22v24"/>';

const TIPS = {
  real: ['Real', 'The machine as it looks: materials, light and reflections.',
    svg(`<g class="a-bob">${box}<path class="fill a-shine" d="M60 22l18-8v24l-18 8z"/></g>`)],
  xray: ['X-ray', 'See through the covers to the ballscrews, motors and wiring.',
    svg(`<path class="ln" d="M42 14 60 6l18 8v24l-18 8-18-8z"/><path class="fill a-xray" d="M42 14 60 6l18 8v24l-18 8-18-8z"/><path class="acc" d="M46 34l28-12"/><path class="acc" d="M50 36l2-4m6 1 2-4m6 1 2-4"/>`)],
  heat: ['Heat', 'False colour by temperature. Watch the cut heat the tool and chips.',
    svg(`<defs><linearGradient id="hg" x1="0" x2="1"><stop offset="0" stop-color="#3b5bdb"/><stop offset=".5" stop-color="#e6f05a"/><stop offset="1" stop-color="#e8590c"/></linearGradient></defs><rect x="38" y="40" width="44" height="10" rx="2" class="ln"/><rect class="a-heat" x="57" y="10" width="6" height="30" rx="2" fill="url(#hg)"/><circle class="a-chip" cx="66" cy="38" r="1.6" fill="#e8590c"/><circle class="a-chip d2" cx="54" cy="38" r="1.4" fill="#e6f05a"/>`)],
  cutaway: ['Cutaway', 'Slice the machine open to see the parts in section.',
    svg(`${box}<rect class="a-cut" x="40" y="4" width="2" height="46" fill="#e6f05a"/>`)],
  forces: ['Forces', 'Arrows show cutting force and the load on the spindle.',
    svg(`<rect x="54" y="8" width="12" height="30" rx="2" class="ln"/><g class="a-push"><path class="acc" d="M20 30h26M40 24l6 6-6 6"/></g><g class="a-push d2"><path class="acc" d="M100 20H74M80 14l-6 6 6 6"/></g>`)],
  engineering: ['Engineering', 'A clean technical look with part colours, for reading how it is built.',
    svg(`<g class="a-spin" style="transform-origin:60px 32px"><circle cx="60" cy="32" r="12" class="ln"/><path class="ln" d="M60 14v6M60 44v6M42 32h6M72 32h6M47 19l4 4M69 41l4 4M73 19l-4 4M51 41l-4 4"/></g><circle cx="60" cy="32" r="4" class="acc"/>`)],
  btnCam: ['Camera', 'Jump to a preset view: machine, operator, cut zone or head.',
    svg(`${box}<rect class="a-frame" x="20" y="4" width="80" height="48" rx="3" fill="none" stroke="#e6f05a" stroke-width="1.5"/>`)],
  doors: ['Doors', 'Open or close the enclosure doors.',
    svg(`<rect x="34" y="6" width="52" height="46" rx="2" class="ln"/><rect class="a-door fill" x="36" y="8" width="24" height="42"/><rect class="a-door r fill" x="60" y="8" width="24" height="42"/>`)],
  plot: ['Toolpath', 'Draws the programmed path. It fills in as the tool cuts.',
    svg(`<path class="ln dim" d="M20 48c12-30 22 6 34-18s18-14 26-20 12-2 20-4"/><path class="acc a-draw" pathLength="100" d="M20 48c12-30 22 6 34-18s18-14 26-20 12-2 20-4"/>`)],
  isolate: ['Isolate', 'Click a part to show it alone and fade everything else.',
    svg(`<g class="a-fade"><circle cx="30" cy="32" r="6" class="ln"/><circle cx="90" cy="32" r="6" class="ln"/><circle cx="60" cy="12" r="5" class="ln"/><circle cx="60" cy="52" r="5" class="ln"/></g><circle class="a-pop" cx="60" cy="32" r="9" fill="none" stroke="#e6f05a" stroke-width="2"/>`), 'Fun to try: toggle it on and off. It may lag a moment the first time.'],
  btnCine: ['Cinema', 'Full-screen close-ups with real lenses and lighting. Esc to come back.',
    svg(`${box}<rect class="a-bar t" x="0" y="0" width="120" height="12" fill="#000"/><rect class="a-bar b" x="0" y="52" width="120" height="12" fill="#000"/>`)],
};

/** Hover / focus cards above the view dock. */
export function dockTips() {
  const dock = document.getElementById('dock'), bar = dock.querySelector('.dockbar');
  const tip = document.createElement('div'); tip.className = 'docktip panel'; tip.hidden = true; tip.setAttribute('role', 'tooltip');
  dock.append(tip);
  const keyOf = el => el.dataset.mode || el.querySelector('input')?.id || el.id;
  let cur = null;
  const show = el => {
    const t = TIPS[keyOf(el)]; if (!t) return hide();
    if (cur !== el) { tip.innerHTML = `<div class="dtanim">${t[2]}</div><b>${t[0]}</b><span>${t[1]}</span>${t[3] ? `<em class="dtfun">${t[3]}</em>` : ''}`; cur = el; }
    tip.hidden = false;
    const d = dock.getBoundingClientRect(), r = el.getBoundingClientRect(), w = tip.offsetWidth;
    const x = Math.max(w / 2 - d.left + 8, Math.min(innerWidth - d.left - w / 2 - 8, r.left + r.width / 2 - d.left));
    tip.style.left = `${x}px`;
  };
  const hide = () => { tip.hidden = true; cur = null; };
  const target = e => e.target.closest('#modes button, #btnCam, .docktog, #btnCine');
  bar.addEventListener('pointerover', e => { const el = target(e); el ? show(el) : hide(); });
  bar.addEventListener('pointerleave', hide);
  bar.addEventListener('focusin', e => { const el = target(e); if (el) show(el); });
  bar.addEventListener('focusout', hide);
  bar.addEventListener('click', e => { if (e.target.closest('#btnCam, #btnCine')) hide(); });
}

// ---- quick guide: four stops, shown once after Begin on the first visit ----
const STOPS = [
  ['#lessons', 'Your lessons', 'Four short tracks. Follow the card below them: the lime ring shows what to touch next.'],
  ['#dock .dockbar', 'Change the view', 'X-ray, heat, cutaway and more. Hover any icon for a preview of what it does.'],
  ['#mods', 'Machine controls', 'They open by themselves when a lesson needs them. Open them any time here.'],
  ['#btnCine', 'Watch it up close', 'Cinema plays the parts of each lesson in close-up. Press Esc to come back.'],
];
const KEY = 'pcnc440.guide.v1';

export function quickGuide({ force = false } = {}) {
  try { if (!force && localStorage.getItem(KEY)) return; } catch { /* storage blocked: still show once */ }
  const ring = document.createElement('div'); ring.className = 'qg-ring';
  const card = document.createElement('div'); card.className = 'qg panel'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Quick guide');
  document.body.append(ring, card);
  let i = 0;
  const end = () => { ring.remove(); card.remove(); removeEventListener('resize', place); removeEventListener('keydown', key); try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ } };
  function place() {
    const el = document.querySelector(STOPS[i][0]); if (!el) return;
    const r = el.getBoundingClientRect(), pad = 8;
    Object.assign(ring.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    const cw = card.offsetWidth, ch = card.offsetHeight, below = r.bottom + 18 + ch < innerHeight;
    card.style.left = `${Math.max(12, Math.min(innerWidth - cw - 12, r.left + r.width / 2 - cw / 2))}px`;
    card.style.top = `${below ? r.bottom + 18 : r.top - ch - 18}px`;
  }
  function render() {
    const [, title, text] = STOPS[i], last = i === STOPS.length - 1;
    card.innerHTML = `<div class="kicker">Quick guide · ${i + 1} of ${STOPS.length}</div><b>${title}</b><p>${text}</p>
      <div class="qgbtns"><button class="pill" data-a="skip">${last ? 'Close' : 'Skip'}</button><button class="pill go" data-a="next">${last ? 'Start learning' : 'Next'}</button></div>`;
    card.querySelector('[data-a=skip]').onclick = end;
    card.querySelector('[data-a=next]').onclick = () => { if (last) end(); else { i++; render(); } };
    place(); card.querySelector('[data-a=next]').focus();
  }
  const key = e => { if (e.key === 'Escape') end(); };
  addEventListener('resize', place); addEventListener('keydown', key);
  render();
}
