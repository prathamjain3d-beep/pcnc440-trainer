// Cinematic post stack: GTAO contact shadows -> bloom/halation -> depth of field ->
// AgX filmic tone mapping (OutputPass) -> film grade (split toning, lens vignette,
// chromatic aberration at the edges, animated grain). Falls back to a light stack
// automatically when the frame rate drops.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uGrain: { value: 0.045 }, uVig: { value: 0.32 }, uCA: { value: 0.0018 }, uSplit: { value: 1 }, uCurve: { value: 0.35 }, uSat: { value: 1 }, uLift: { value: 0.008 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime, uGrain, uVig, uCA, uSplit, uCurve, uSat, uLift; uniform vec2 uRes; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec2 c = vUv - 0.5; float r2 = dot(c, c);
      // lateral chromatic aberration grows toward the frame edge
      vec2 off = c * r2 * uCA * 8.0;
      vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
      // split tone: cool shadows, warm highlights (sodium-lit shop / daylight windows)
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col, col * vec3(0.93, 0.99, 1.06), (1.0 - smoothstep(0.0, 0.45, l)) * 0.6 * uSplit);
      col = mix(col, col * vec3(1.05, 1.0, 0.93), smoothstep(0.55, 1.0, l) * 0.5 * uSplit);
      col = mix(vec3(l), col, uSat);
      // gentle S-curve and toe lift (film base)
      col = clamp(col, 0.0, 1.0); col = col * col * (3.0 - 2.0 * col) * uCurve + col * (1.0 - uCurve) + uLift;
      // optical vignette (cos^4 falloff)
      col *= mix(1.0, pow(max(0.0, 1.0 - r2 * 1.6), 2.0), uVig);
      // luminance-weighted grain, animated
      float g = h(vUv * uRes + fract(uTime) * 97.0) - 0.5;
      col += g * uGrain * (0.35 + 0.65 * (1.0 - l));
      gl_FragColor = vec4(col, 1.0);
    }`,
};

/**
 * Replaces NaN / Inf pixels (a degenerate normal, or a highlight past half-float range) before bloom and DOF.
 * Their blurs would otherwise spread one bad pixel into flickering black squares as the camera moves.
 * Tests the exponent bits: ANGLE's D3D compiler may optimise isnan() away.
 */
const SanitizeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; varying vec2 vUv;
    bool bad(float x){ return (floatBitsToUint(x) & 0x7f800000u) == 0x7f800000u; }
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      if (bad(c.r) || bad(c.g) || bad(c.b) || bad(c.a)) c = vec4(0.0, 0.0, 0.0, 1.0);
      gl_FragColor = c;
    }`,
};

/**
 * Depth of field that reuses the GTAO pass's depth buffer (rendered moments earlier in the same frame) instead of
 * drawing the whole scene again into its own packed-depth target. Same depth, one full scene pass fewer.
 * Falls back to BokehPass's own depth render whenever GTAO is off.
 */
class SharedDepthBokehPass extends BokehPass {
  constructor(scene, camera, params, gtao) { super(scene, camera, params); this.gtao = gtao; }
  render(renderer, writeBuffer, readBuffer, dt, mask) {
    const share = this.gtao.enabled, m = this.materialBokeh, packing = share ? 0 : 1;
    if (m.defines.DEPTH_PACKING !== packing) { m.defines.DEPTH_PACKING = packing; m.needsUpdate = true; }
    this.uniforms.tDepth.value = share ? this.gtao.depthTexture : this.renderTargetDepth.texture;
    if (!share) return super.render(renderer, writeBuffer, readBuffer, dt, mask);
    this.uniforms.tColor.value = readBuffer.texture;
    this.uniforms.nearClip.value = this.camera.near;
    this.uniforms.farClip.value = this.camera.far;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (!this.renderToScreen) renderer.clear();
    this.fsQuad.render(renderer);
  }
}

export class Post {
  constructor(renderer, scene, camera) {
    this.r = renderer; this.scene = scene; this.camera = camera;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 0.92;
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 2 });
    const c = this.composer = new EffectComposer(renderer, rt);
    c.addPass(new RenderPass(scene, camera));
    this.gtao = new GTAOPass(scene, camera, 1, 1);
    this.gtao.updateGtaoMaterial({ radius: 0.09, distanceExponent: 1.6, thickness: 1.2, scale: 1.25, samples: 16 });
    this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    this.gtao.blendIntensity = 1.0;
    c.addPass(this.gtao);
    c.addPass(new ShaderPass(SanitizeShader));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.22, 0.5, 0.95);
    c.addPass(this.bloom);
    this.dof = new SharedDepthBokehPass(scene, camera, { focus: 1.5, aperture: 0.0016, maxblur: 0.006 }, this.gtao);
    this.dof.enabled = false;   // off in the working view; cinema enables it for its shots
    c.addPass(this.dof);
    c.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    c.addPass(this.grade);
    this.quality = 'cinematic'; this.scale = 1.25; this.auto = true; this.dofManual = 0; this.dofSpeed = 4;
    this.slow = 0;
  }
  setQuality(q) {
    this.quality = q;
    const hi = q === 'cinematic';
    this.gtao.enabled = hi || q === 'balanced';
    if (!hi) this.dof.enabled = false;   // DOF is cinema-only: cinema turns it on per shot; quality never does
    this.bloom.enabled = q !== 'fast';
    this.onQuality?.(q);
  }
  setSize(w, h) {
    this.composer.setPixelRatio(Math.min(this.scale, this.r.getPixelRatio() * this.scale / 1.25));
    this.composer.setSize(w, h);
    this.grade.uniforms.uRes.value.set(w, h);
  }
  render(dt, focusDist) {
    this.grade.uniforms.uTime.value += dt;
    const fd = this.dofManual > 0 ? this.dofManual : focusDist;
    if (this.dof.enabled) this.dof.uniforms.focus.value += (fd - this.dof.uniforms.focus.value) * Math.min(1, dt * this.dofSpeed);
    this.composer.render(dt);
    // adaptive quality: step down if we stay under ~28 fps
    if (dt > 0.036) this.slow += dt; else this.slow = Math.max(0, this.slow - dt * 0.5);
    if (this.auto && this.slow > 2.5 && this.quality !== 'fast') {
      this.setQuality(this.quality === 'cinematic' ? 'balanced' : 'fast'); this.slow = 0;
      this.onDowngrade?.(this.quality);
    }
  }
}
