// Look & effects settings: every light, fog, AO, bloom, depth-of-field and film-grade
// parameter, applied live. Values persist per browser (localStorage), with
// per-section reset, reset all, presets and copy-as-JSON.
import * as THREE from 'three';
import { TIERS, saveTier, savedTier } from './device.js';

const KEY = 'pcnc440.look.v1';
const hex = c => '#' + c.getHexString();

function schema(view) {
  const L = view.look, P = view.post, sun = L.sun, sc = view.scene, R = view.renderer, cfg = view.cfg;
  const needs = () => sc.traverse(o => { if (o.material) [].concat(o.material).forEach(m => { m.needsUpdate = true; }); });
  const mode = () => view.setMode(view.mode);
  const range = (key, label, min, max, step, get, set, unit = '') => ({ key, label, type: 'range', min, max, step, get, set, unit });
  const toggle = (key, label, get, set) => ({ key, label, type: 'toggle', get, set });
  const color = (key, label, get, set) => ({ key, label, type: 'color', get, set });
  const select = (key, label, opts, get, set) => ({ key, label, type: 'select', opts, get, set });
  const lightColor = l => [() => hex(l.color), v => l.color.set(v)];
  const TM = { AgX: THREE.AgXToneMapping, ACES: THREE.ACESFilmicToneMapping, Neutral: THREE.NeutralToneMapping, Reinhard: THREE.ReinhardToneMapping, Cineon: THREE.CineonToneMapping, Linear: THREE.LinearToneMapping };
  const sa = L.sunAim, deg = Math.PI / 180;
  const ao = P.gtao, gp = ao.gtaoMaterial.uniforms, pd = ao.pdMaterial.uniforms;
  const gu = P.grade.uniforms, bu = P.dof.uniforms;
  L.fogObj = sc.fog;
  return [
    { title: 'Quality', items: [
      // reloads: textures, HDRIs and shadow maps are sized at load time
      select('device', 'Device profile', ['auto', ...TIERS], () => savedTier() || 'auto', v => { if (v === (savedTier() || 'auto')) return; saveTier(v === 'auto' ? null : v); location.reload(); }),
      select('quality', 'Preset', ['cinematic', 'balanced', 'fast'], () => P.quality, v => P.setQuality(v)),
      toggle('auto', 'Auto step-down when slow', () => P.auto, v => { P.auto = v; }),
      range('pixel', 'Render scale', 0.5, 2, 0.05, () => P.scale, v => { P.scale = v; view.resize(); }, '×'),
      toggle('shadows', 'Shadows', () => R.shadowMap.enabled, v => { R.shadowMap.enabled = v; needs(); }),
    ] },
    { title: 'Exposure and tone', items: [
      select('tone', 'Tone mapping', Object.keys(TM), () => Object.keys(TM).find(k => TM[k] === R.toneMapping) || 'AgX', v => { R.toneMapping = TM[v]; }),
      range('exposure', 'Exposure', 0.2, 2.5, 0.01, () => R.toneMappingExposure, v => { R.toneMappingExposure = v; }),
    ] },
    { title: 'Environment', items: [
      toggle('room', 'NYU Makerspace room', () => !!view.ms?.root.visible, v => window.__setEnvironment?.(v)),
      range('envI', 'Reflections (IBL)', 0, 2, 0.01, () => sc.environmentIntensity, v => { sc.environmentIntensity = v; }),
      toggle('backdrop', 'Shop backdrop', () => sc.background === sc.environment, v => { sc.background = v ? sc.environment : new THREE.Color(0x0e0f11); }),
      range('bgI', 'Backdrop brightness', 0, 1, 0.01, () => sc.backgroundIntensity, v => { sc.backgroundIntensity = v; }),
      range('bgBlur', 'Backdrop blur', 0, 1, 0.01, () => sc.backgroundBlurriness, v => { sc.backgroundBlurriness = v; }),
      range('floorRefl', 'Floor reflections', 0, 1.5, 0.01, () => L.floor.material.envMapIntensity, v => { L.floor.material.envMapIntensity = v; }),
    ] },
    { title: 'Sun through window (gobo)', items: [
      toggle('sunOn', 'Sun', () => sun.visible, v => { sun.visible = v; }),
      range('sunI', 'Intensity', 0, 120, 0.5, () => sun.intensity, v => { sun.intensity = v; }),
      color('sunC', 'Colour', ...lightColor(sun)),
      range('sunAz', 'Azimuth', -180, 180, 1, () => Math.round(sa.az / deg), v => { sa.az = v * deg; L.aimSun(); }, '°'),
      range('sunEl', 'Elevation', 5, 85, 1, () => Math.round(sa.el / deg), v => { sa.el = v * deg; L.aimSun(); }, '°'),
      range('sunD', 'Distance', 2, 12, 0.1, () => +sa.dist.toFixed(1), v => { sa.dist = v; L.aimSun(); }, 'm'),
      range('sunA', 'Cone angle', 5, 60, 0.5, () => +(sun.angle / deg).toFixed(1), v => { sun.angle = v * deg; L.aimSun(); }, '°'),
      range('sunP', 'Edge softness', 0, 1, 0.01, () => sun.penumbra, v => { sun.penumbra = v; }),
      toggle('gobo', 'Window gobo pattern', () => !!sun.map, v => { sun.map = v ? L.goboTex : null; }),
      toggle('sunSh', 'Casts shadows', () => sun.castShadow, v => { sun.castShadow = v; }),
      range('sunShR', 'Shadow softness', 0, 12, 0.5, () => sun.shadow.radius, v => { sun.shadow.radius = v; }),
      range('sunShB', 'Shadow bias', -0.001, 0.001, 0.00001, () => sun.shadow.bias, v => { sun.shadow.bias = v; }),
    ] },
    { title: 'Light shafts and dust', items: [
      toggle('shaft', 'Volumetric shaft', () => cfg.shaft, v => { cfg.shaft = v; mode(); }),
      range('shaftI', 'Shaft intensity', 0, 0.5, 0.005, () => L.shaftMat.uniforms.uI.value, v => { L.shaftMat.uniforms.uI.value = v; }),
      toggle('dust', 'Dust motes', () => cfg.dust, v => { cfg.dust = v; mode(); }),
      range('dustG', 'Dust brightness', 0, 2, 0.01, () => L.dustMat.uniforms.uGain.value, v => { L.dustMat.uniforms.uGain.value = v; }),
      range('dustS', 'Dust size', 0.3, 3, 0.05, () => L.dustMat.uniforms.uSize.value, v => { L.dustMat.uniforms.uSize.value = v; }, '×'),
    ] },
    { title: 'Practical lights', items: [
      range('fluoI', 'Fluorescent intensity', 0, 30, 0.1, () => L.areas[0].intensity, v => { L.areas.forEach(a => { a.intensity = v; }); L.tubeGain = v / 7; }),
      color('fluoC', 'Fluorescent colour', () => hex(L.areas[0].color), v => L.areas.forEach(a => a.color.set(v))),
      toggle('flicker', 'Tube flicker', () => L.flicker, v => { L.flicker = v; }),
      range('workI', 'Enclosure work light', 0, 40, 0.1, () => cfg.work, v => { cfg.work = v; mode(); }),
      color('workC', 'Work light colour', ...lightColor(view.workLight)),
      range('workA', 'Work light angle', 10, 89, 1, () => Math.round(view.workLight.angle / deg), v => { view.workLight.angle = v * deg; }, '°'),
      toggle('workSh', 'Work light shadows', () => view.workLight.castShadow, v => { view.workLight.castShadow = v; }),
    ] },
    { title: 'Fill, rim and bounce', items: [
      range('hemiI', 'Sky fill', 0, 2, 0.01, () => L.hemi.intensity, v => { L.hemi.intensity = v; }),
      color('hemiC', 'Sky colour', ...lightColor(L.hemi)),
      color('hemiG', 'Ground colour', () => hex(L.hemi.groundColor), v => L.hemi.groundColor.set(v)),
      range('rimI', 'Rim light', 0, 5, 0.01, () => L.rim.intensity, v => { L.rim.intensity = v; }),
      color('rimC', 'Rim colour', ...lightColor(L.rim)),
      range('bounceI', 'Floor bounce', 0, 6, 0.05, () => L.bounce.intensity, v => { L.bounce.intensity = v; }),
      color('bounceC', 'Bounce colour', ...lightColor(L.bounce)),
    ] },
    { title: 'Fog', items: [
      toggle('fogOn', 'Fog', () => !!sc.fog, v => { sc.fog = v ? L.fogObj : null; needs(); }),
      range('fogD', 'Density', 0, 0.4, 0.001, () => L.fogObj.density, v => { L.fogObj.density = v; }),
      color('fogC', 'Colour', () => hex(L.fogObj.color), v => L.fogObj.color.set(v)),
    ] },
    { title: 'Ambient occlusion (GTAO)', items: [
      toggle('aoOn', 'Enabled', () => ao.enabled, v => { ao.enabled = v; }),
      range('aoR', 'Radius', 0.005, 0.5, 0.005, () => gp.radius.value, v => ao.updateGtaoMaterial({ radius: v }), 'm'),
      range('aoE', 'Distance falloff', 0.5, 4, 0.05, () => gp.distanceExponent.value, v => ao.updateGtaoMaterial({ distanceExponent: v })),
      range('aoT', 'Thickness', 0.1, 5, 0.05, () => gp.thickness.value, v => ao.updateGtaoMaterial({ thickness: v })),
      range('aoS', 'Scale', 0, 3, 0.01, () => gp.scale.value, v => ao.updateGtaoMaterial({ scale: v })),
      range('aoB', 'Blend', 0, 1, 0.01, () => ao.blendIntensity, v => { ao.blendIntensity = v; }),
      select('aoN', 'Samples', ['8', '16', '24', '32'], () => String(ao.gtaoMaterial.defines.SAMPLES ?? 16), v => ao.updateGtaoMaterial({ samples: +v })),
      range('aoDn', 'Denoise radius', 0, 16, 0.5, () => pd.radius.value, v => ao.updatePdMaterial({ radius: v })),
    ] },
    { title: 'Bloom', items: [
      toggle('blOn', 'Enabled', () => P.bloom.enabled, v => { P.bloom.enabled = v; }),
      range('blS', 'Strength', 0, 2, 0.01, () => P.bloom.strength, v => { P.bloom.strength = v; }),
      range('blR', 'Radius', 0, 1.5, 0.01, () => P.bloom.radius, v => { P.bloom.radius = v; }),
      range('blT', 'Threshold', 0, 2, 0.01, () => P.bloom.threshold, v => { P.bloom.threshold = v; }),
    ] },
    { title: 'Depth of field', items: [
      toggle('dofOn', 'Enabled', () => P.dof.enabled, v => { P.dof.enabled = v; }),
      range('dofA', 'Aperture', 0, 0.01, 0.0001, () => bu.aperture.value, v => { bu.aperture.value = v; }),
      range('dofM', 'Max blur', 0, 0.03, 0.0005, () => bu.maxblur.value, v => { bu.maxblur.value = v; }),
      range('dofF', 'Focus distance (0 = auto)', 0, 6, 0.01, () => P.dofManual, v => { P.dofManual = v; }, 'm'),
      range('dofSp', 'Focus pull speed', 0.5, 20, 0.5, () => P.dofSpeed, v => { P.dofSpeed = v; }),
    ] },
    { title: 'Film grade', items: [
      range('grain', 'Grain', 0, 0.2, 0.001, () => gu.uGrain.value, v => { gu.uGrain.value = v; }),
      range('vig', 'Vignette', 0, 1, 0.01, () => gu.uVig.value, v => { gu.uVig.value = v; }),
      range('ca', 'Chromatic aberration', 0, 0.01, 0.0001, () => gu.uCA.value, v => { gu.uCA.value = v; }),
      range('sat', 'Saturation', 0, 2, 0.01, () => gu.uSat.value, v => { gu.uSat.value = v; }),
      range('curve', 'Contrast curve', 0, 1, 0.01, () => gu.uCurve.value, v => { gu.uCurve.value = v; }),
      range('split', 'Split tone', 0, 2, 0.01, () => gu.uSplit.value, v => { gu.uSplit.value = v; }),
      range('lift', 'Black lift', 0, 0.06, 0.001, () => gu.uLift.value, v => { gu.uLift.value = v; }),
    ] },
    { title: 'Surface wear', items: [
      range('wear', 'Dust, grime, oil, smudges', 0, 2, 0.01, () => cfg.wear, v => { cfg.wear = v; mode(); }),
    ] },
  ];
}

// Look presets: partial value maps over the defaults
const PRESETS = {
  'Cinematic shop (default)': {},
  'Night shift': { sunOn: false, envI: 0.25, bgI: 0.05, fluoI: 14, workI: 16, fogD: 0.12, exposure: 1.1, vig: 0.5, split: 1.4, hemiI: 0.05 },
  'Golden hour': { sunC: '#ffb36b', sunEl: 18, sunI: 45, shaftI: 0.14, dustG: 0.8, split: 1.4, exposure: 0.95 },
  'Clean studio': { fogOn: false, shaft: false, dust: false, gobo: false, sunI: 10, envI: 1.0, backdrop: false, grain: 0, ca: 0, vig: 0.1, split: 0, wear: 0.2, dofOn: false, hemiI: 0.4 },
  'Inspection (flat, sharp)': { dofOn: false, grain: 0, ca: 0, vig: 0, blOn: false, fogOn: false, shaft: false, dust: false, hemiI: 0.6, envI: 1.0, exposure: 1.0, curve: 0 },
};

export function initSettings(view, panel, openBtn) {
  view.look.goboTex = view.look.sun.map;
  const S = schema(view);
  const all = S.flatMap(s => s.items);
  const defaults = Object.fromEntries(all.map(i => [i.key, i.get()]));
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { saved = {}; }
  const apply = (i, v) => { try { i.set(v); } catch (e) { console.warn('setting', i.key, e); } };
  for (const i of all) if (i.key in saved) apply(i, saved[i.key]);
  const store = () => {
    const diff = {};
    for (const i of all) { const v = i.get(); if (JSON.stringify(v) !== JSON.stringify(defaults[i.key])) diff[i.key] = v; }
    try { localStorage.setItem(KEY, JSON.stringify(diff)); } catch { /* storage blocked: settings just won't persist */ }
  };
  const fmtV = (i, v) => {
    if (i.type !== 'range') return '';
    const d = i.step >= 1 ? 0 : Math.min(5, Math.max(0, -Math.floor(Math.log10(i.step))));
    return (+v).toFixed(d) + (i.unit ? ' ' + i.unit : '');
  };
  const rows = new Map();
  const body = panel.querySelector('.lookbody');
  const presetSel = panel.querySelector('#lookPreset');
  presetSel.innerHTML = '<option value="">Apply a look…</option>' + Object.keys(PRESETS).map(n => `<option>${n}</option>`).join('');
  for (const sec of S) {
    const det = document.createElement('details');
    det.open = sec.title === 'Quality' || sec.title.startsWith('Sun');
    det.innerHTML = `<summary><span>${sec.title}</span><button class="lreset" type="button">Reset</button></summary>`;
    for (const i of sec.items) {
      const row = document.createElement('label'); row.className = 'lrow ' + i.type;
      let input;
      if (i.type === 'range') input = Object.assign(document.createElement('input'), { type: 'range', min: i.min, max: i.max, step: i.step });
      else if (i.type === 'toggle') input = Object.assign(document.createElement('input'), { type: 'checkbox' });
      else if (i.type === 'color') input = Object.assign(document.createElement('input'), { type: 'color' });
      else { input = document.createElement('select'); input.innerHTML = i.opts.map(o => `<option>${o}</option>`).join(''); }
      const name = document.createElement('span'); name.textContent = i.label;
      const val = document.createElement('b');
      row.append(name, input, val);
      const read = () => { const v = i.get(); if (i.type === 'toggle') input.checked = v; else input.value = v; val.textContent = fmtV(i, v); };
      input.addEventListener(i.type === 'range' ? 'input' : 'change', () => {
        const v = i.type === 'toggle' ? input.checked : i.type === 'range' ? parseFloat(input.value) : input.value;
        apply(i, v); val.textContent = fmtV(i, v); store();
      });
      rows.set(i.key, read); read();
      det.appendChild(row);
    }
    det.querySelector('.lreset').onclick = e => { e.preventDefault(); for (const i of sec.items) { apply(i, defaults[i.key]); rows.get(i.key)(); } store(); };
    body.appendChild(det);
  }
  const refresh = () => rows.forEach(r => r());
  panel.querySelector('#lookResetAll').onclick = () => { for (const i of all) apply(i, defaults[i.key]); refresh(); store(); };
  presetSel.onchange = () => {
    const p = PRESETS[presetSel.value]; if (!p) return;
    for (const i of all) apply(i, i.key in p ? p[i.key] : defaults[i.key]);
    refresh(); store(); presetSel.value = '';
  };
  panel.querySelector('#lookCopy').onclick = async e => {
    const cur = Object.fromEntries(all.map(i => [i.key, i.get()]));
    try { await navigator.clipboard.writeText(JSON.stringify(cur, null, 1)); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Copy failed'; }
    setTimeout(() => { e.target.textContent = 'Copy JSON'; }, 1500);
  };
  const setOpen = open => { panel.hidden = !open; openBtn.setAttribute('aria-pressed', String(open)); if (open) refresh(); };
  openBtn.onclick = () => setOpen(panel.hidden);
  panel.querySelector('#lookClose').onclick = () => setOpen(false);
  view.post.onDowngrade = () => ['quality', 'aoOn', 'blOn', 'dofOn'].forEach(k => rows.get(k)?.());
  const fpsEl = panel.querySelector('#lookFps');
  let n = 0, t0 = performance.now();
  (function tick() { n++; const t = performance.now(); if (t - t0 > 500) { fpsEl.textContent = Math.round(n * 1000 / (t - t0)) + ' fps'; n = 0; t0 = t; } requestAnimationFrame(tick); })();
  return { refresh, defaults, all };
}
