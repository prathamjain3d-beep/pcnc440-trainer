// Device profiles. The full scene (room PBR textures at 2K, ~100 scanned props, 4K HDRI, five shadow
// maps, GTAO + bloom + DOF + glass transmission) needs ~1.2 GB of GPU memory and ~120 MB of downloads.
// Phones give a tab a few hundred MB and integrated GPUs share system RAM, so the browser kills the page
// or drops the WebGL context. Each profile caps what is loaded and drawn so every device gets a scene it
// can hold. Order of precedence: ?tier=low|mid|high, then a saved choice (settings or an automatic
// step-down after a lost context), then detection.
export const TIERS = ['low', 'mid', 'high'];
export const PROFILES = {
  //        renderer DPR cap, post scale, post preset, room on at start, room/prop texture caps, shadow map, HDRIs
  low:  { dpr: 1.5, scale: 0.85, quality: 'fast',     room: false, roomTex: 512,  propTex: 256,  shadow: 1024, envHdr: 'models/factory_env_1k.hdr', roomHdr: 'university_workshop_1k.hdr', reflect: 0.35 },
  mid:  { dpr: 1.5, scale: 1,    quality: 'balanced', room: true,  roomTex: 1024, propTex: 512,  shadow: 1024, envHdr: 'models/factory_env.hdr',    roomHdr: 'university_workshop_2k.hdr', reflect: 0.5 },
  high: { dpr: 2,   scale: 1.25, quality: 'cinematic', room: true, roomTex: 2048, propTex: 1024, shadow: 2048, envHdr: 'models/factory_env.hdr',    roomHdr: 'university_workshop_4k.hdr', reflect: 0.5 },
};
const KEY = 'pcnc.tier';
const store = { get: () => { try { return localStorage.getItem(KEY); } catch { return null; } },
  set: v => { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* private mode */ } } };

export function gpuName(gl) {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
}

/** Pure classification, exported for tests. */
export function classify({ ua = '', gpu = '', memory = 8, cores = 8, touch = 0, coarse = false, shortSide = 1080 }) {
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (touch > 1 && /Macintosh/.test(ua)) || (coarse && shortSide < 820);
  if (/SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu)) return 'low';
  if (mobile || memory <= 4) return 'low';
  // integrated GPUs share system memory: Intel, AMD APUs ("Radeon(TM) Graphics" / Vega 8), Safari's masked "Apple GPU"
  if (/Intel|Radeon\(TM\)|Radeon Graphics|Vega \d|Apple GPU|Mali|Adreno|PowerVR/i.test(gpu) || cores <= 4) return 'mid';
  return 'high';
}

export function detectTier(gl) {
  const q = new URLSearchParams(location.search).get('tier');
  if (TIERS.includes(q)) return q;
  const saved = store.get();
  if (TIERS.includes(saved)) return saved;
  return classify({ ua: navigator.userAgent, gpu: gpuName(gl), memory: navigator.deviceMemory || 8, cores: navigator.hardwareConcurrency || 8,
    touch: navigator.maxTouchPoints || 0, coarse: matchMedia('(pointer: coarse)').matches, shortSide: Math.min(screen.width, screen.height) });
}

export const saveTier = t => store.set(TIERS.includes(t) ? t : null);
export const savedTier = () => { const t = store.get(); return TIERS.includes(t) ? t : null; };
/** After a lost context, remember one step lighter so the reload fits. */
export function stepDown(t) { const i = TIERS.indexOf(t); const n = TIERS[Math.max(0, i - 1)]; store.set(n); return n; }

/** Downscale a texture's image in place (before first upload) so its longest side is <= max. */
export function fitTexture(t, max) {
  const im = t?.image; if (!im || !max) return t;
  const w = im.width || im.videoWidth, h = im.height || im.videoHeight;
  if (!w || !h || Math.max(w, h) <= max) return t;
  const k = max / Math.max(w, h), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  im.close?.();   // ImageBitmap: free the full-size decode now
  t.image = c; t.needsUpdate = true;
  return t;
}
/** fitTexture for every texture on every material under root. */
export function fitTextures(root, max) {
  const seen = new Set();
  root.traverse(o => {
    for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : [])
      for (const k in m) { const t = m[k]; if (t?.isTexture && !seen.has(t.source)) { seen.add(t.source); fitTexture(t, max); } }
  });
}
