// Device classification: phones and software renderers get the light profile, integrated GPUs the
// middle one, discrete GPUs everything. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, stepDown, PROFILES, TIERS } from './device.js';

const desk = { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131', memory: 8, cores: 12 };

test('phones and tablets get the light profile', () => {
  assert.equal(classify({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148 Safari/604.1', gpu: 'Apple GPU', memory: 8, cores: 6 }), 'low');
  assert.equal(classify({ ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131 Mobile Safari/537.36', gpu: 'ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)', memory: 8, cores: 8 }), 'low');
  // iPadOS reports a desktop Mac user agent; touch points give it away
  assert.equal(classify({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', gpu: 'Apple GPU', touch: 5, memory: 8, cores: 8 }), 'low');
});

test('software rendering and low memory get the light profile', () => {
  assert.equal(classify({ ...desk, gpu: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)' }), 'low');
  assert.equal(classify({ ...desk, gpu: 'Microsoft Basic Render Driver' }), 'low');
  assert.equal(classify({ ...desk, gpu: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)', memory: 4 }), 'low');
});

test('integrated GPUs get the middle profile', () => {
  assert.equal(classify({ ...desk, gpu: 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)' }), 'mid');
  assert.equal(classify({ ...desk, gpu: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)' }), 'mid');
  assert.equal(classify({ ...desk, gpu: 'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)' }), 'mid');
  assert.equal(classify({ ...desk, gpu: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)', cores: 4 }), 'mid');
});

test('discrete GPUs and Apple silicon in Chrome get the full profile', () => {
  assert.equal(classify({ ...desk, gpu: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)' }), 'high');
  assert.equal(classify({ ...desk, gpu: 'ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)' }), 'high');
  assert.equal(classify({ ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131', gpu: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro, Unspecified Version)', memory: 8, cores: 10 }), 'high');
});

test('a lost context steps down one profile and stops at the lightest', () => {
  globalThis.localStorage ??= { s: {}, getItem(k) { return this.s[k] ?? null; }, setItem(k, v) { this.s[k] = String(v); }, removeItem(k) { delete this.s[k]; } };
  assert.equal(stepDown('high'), 'mid');
  assert.equal(stepDown('mid'), 'low');
  assert.equal(stepDown('low'), 'low');
});

test('every downscaled file a profile can request exists', async () => {
  const { readdirSync, readFileSync, existsSync } = await import('node:fs');
  const A = new URL('../../public/assets/', import.meta.url), need = [];
  for (const m of readdirSync(new URL('models/', A))) {
    const g = new URL(`models/${m}/${m}.gltf`, A); if (!existsSync(g)) continue;
    for (const im of JSON.parse(readFileSync(g, 'utf8')).images || [])
      for (const v of ['.512', '.256']) need.push(`models/${m}/${im.uri.replace(/_1k\.jpg$/, `_1k${v}.jpg`)}`);
  }
  for (const t of readdirSync(new URL('tex/', A)))
    for (const f of ['diff', 'nor', 'rough']) if (existsSync(new URL(`tex/${t}/${f}.jpg`, A))) for (const s of ['_1k', '_512']) need.push(`tex/${t}/${f}${s}.jpg`);
  for (const p of Object.values(PROFILES)) need.push(`hdri/${p.roomHdr}`, `../${p.envHdr}`);
  const missing = need.filter(p => !existsSync(new URL(p, A)));
  assert.ok(need.length > 200, `only ${need.length} files checked`);
  assert.deepEqual(missing, []);
});

test('lighter profiles never ask for more than heavier ones', () => {
  for (const k of ['dpr', 'scale', 'roomTex', 'propTex', 'shadow', 'reflect'])
    for (let i = 1; i < TIERS.length; i++) assert.ok(PROFILES[TIERS[i - 1]][k] <= PROFILES[TIERS[i]][k], `${k}: ${TIERS[i - 1]} > ${TIERS[i]}`);
});
