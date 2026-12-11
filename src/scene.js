// Camera background + transparent Three.js particle layer + device orientation.
// No WebXR (iOS Safari lacks it). The particles are a threshold-based depiction driven by
// station averages (visual.js), not a measurement from the camera image.

import * as THREE from "three";
import { VISUAL } from "./config.js";
import { blendVisual } from "./visual.js";

const TRANSITION_MS = 700;
const FPS_FLOOR = 30;
const FPS_WINDOW_MS = 2000;
const QUALITY_STEP = 0.75;
const QUALITY_MIN = 0.3;
// Particles stay grey: tinting them with AQI colors would make them look like a measured,
// colour-coded index (and blur the AR vs index group difference).
const SMOKE_GREY = new THREE.Color("#b3aea6");
const DUST_GREY = new THREE.Color("#9c978f");
// Smoke puffs per fine particle, and their size/opacity relative to the fine particles.
const PUFF_RATIO = 1 / 22;
const PUFF_MAX = 220;
const PUFF_SIZE = 24;
const PUFF_OPACITY = 0.75;

// ---------------------------------------------------------------- permissions (call from a tap)

/**
 * Must be called synchronously at the start of a click/tap handler: iOS only shows the
 * motion permission prompt inside a user gesture, before any await.
 * Returns a promise of "granted" | "denied" | "not-required" | "unsupported".
 */
export function requestOrientationPermission() {
  const DOE = globalThis.DeviceOrientationEvent;
  if (!DOE) return Promise.resolve("unsupported");
  if (typeof DOE.requestPermission === "function") {
    return DOE.requestPermission().catch(() => "denied");
  }
  return Promise.resolve("not-required");
}

/** Rear camera into a <video>. Resolves to the MediaStream or null if unavailable/denied. */
export async function startCamera(video) {
  if (!navigator.mediaDevices?.getUserMedia) return null;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    video.srcObject = stream;
    video.setAttribute("playsinline", "");
    video.muted = true;
    await video.play();
    return stream;
  } catch (e) {
    console.warn("[scene] camera unavailable:", e.name, e.message);
    return null;
  }
}

export function stopCamera(stream) {
  stream?.getTracks().forEach((t) => t.stop());
}

// ---------------------------------------------------------------- sprites

/** Small soft dot for the fine particles. */
function makeDustSprite() {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.25, "rgba(255,255,255,0.75)");
  grad.addColorStop(0.6, "rgba(255,255,255,0.18)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Irregular, fluffy smoke puff: many soft blobs, masked by a radial falloff. */
function makePuffSprite() {
  const size = 128;
  const r = size / 2;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  for (let i = 0; i < 70; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = Math.pow(Math.random(), 0.7) * r * 0.55;
    const x = r + Math.cos(a) * d;
    const y = r + Math.sin(a) * d;
    const br = r * (0.12 + Math.random() * 0.28);
    const shade = 200 + Math.floor(Math.random() * 55); // slight light/dark variation inside the puff
    const grad = g.createRadialGradient(x, y, 0, x, y, br);
    grad.addColorStop(0, `rgba(${shade},${shade},${shade},${0.16 + Math.random() * 0.14})`);
    grad.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  }
  // soft circular edge so the sprite square never shows
  g.globalCompositeOperation = "destination-in";
  const mask = g.createRadialGradient(r, r, 0, r, r, r);
  mask.addColorStop(0, "rgba(0,0,0,1)");
  mask.addColorStop(0.4, "rgba(0,0,0,0.8)");
  mask.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = mask;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------- particle layer (GPU drift)

// Motion runs entirely in the vertex shader (wind + gentle turbulence, wrapped in a box around
// the viewer), so the CPU does no per-particle work: cooler phones, steadier FPS.
const VERT = /* glsl */ `
  uniform float uTime;
  uniform float uSize;
  uniform float uScale;
  uniform float uNear;
  uniform float uFar;
  uniform float uSpin;
  uniform float uSway;
  uniform vec3 uBox;
  uniform vec3 uCenter;
  uniform vec3 uWind;
  attribute float aScale;
  attribute float aSeed;
  varying float vAlpha;
  varying float vRot;
  void main() {
    float s = aSeed * 6.2831;
    vec3 p = position + uWind * (0.7 + 0.6 * aSeed) * uTime;
    p += vec3(sin(uTime * 0.31 + s), 0.6 * sin(uTime * 0.23 + s * 1.7), cos(uTime * 0.27 + s * 1.3)) * uSway;
    p = mod(p - uCenter + uBox, 2.0 * uBox) - uBox + uCenter;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float dist = length(mv.xyz);
    gl_PointSize = uSize * aScale * uScale / max(-mv.z, 0.05);
    // fade out right next to the camera (no screen-filling blobs) and towards the box edge
    vAlpha = smoothstep(uNear, uNear * 2.5, dist) * (1.0 - smoothstep(uFar * 0.6, uFar, dist));
    vRot = s + uTime * (aSeed - 0.5) * uSpin;
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAlpha;
  varying float vRot;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float sn = sin(vRot);
    float cs = cos(vRot);
    c = mat2(cs, -sn, sn, cs) * c + 0.5;
    vec4 t = texture2D(uMap, c);
    float a = t.a * vAlpha * uOpacity;
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor * t.rgb, a);
    #include <colorspace_fragment>
  }
`;

function makeLayer({ max, box, center, wind, map, color, near, far, spin, sway, scaleMin, scaleMax }) {
  const pos = new Float32Array(max * 3);
  const scl = new Float32Array(max);
  const seed = new Float32Array(max);
  for (let i = 0; i < max; i++) {
    pos[i * 3] = center.x + (Math.random() * 2 - 1) * box.x;
    pos[i * 3 + 1] = center.y + (Math.random() * 2 - 1) * box.y;
    pos[i * 3 + 2] = center.z + (Math.random() * 2 - 1) * box.z;
    scl[i] = scaleMin + Math.random() * (scaleMax - scaleMin);
    seed[i] = Math.random();
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geom.setAttribute("aScale", new THREE.BufferAttribute(scl, 1));
  geom.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  geom.setDrawRange(0, 0);
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSize: { value: 0.1 },
      uScale: { value: 500 },
      uOpacity: { value: 0 },
      uNear: { value: near },
      uFar: { value: far },
      uSpin: { value: spin },
      uSway: { value: sway },
      uBox: { value: new THREE.Vector3(box.x, box.y, box.z) },
      uCenter: { value: new THREE.Vector3(center.x, center.y, center.z) },
      uWind: { value: new THREE.Vector3(wind.x, wind.y, wind.z) },
      uMap: { value: map },
      uColor: { value: color.clone() },
    },
  });
  const points = new THREE.Points(geom, material);
  points.frustumCulled = false;
  return { points, geom, material, max };
}

// ---------------------------------------------------------------- orientation -> quaternion

const zee = new THREE.Vector3(0, 0, 1);
const euler = new THREE.Euler();
const q0 = new THREE.Quaternion();
const q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -90° about X

// Standard mapping from W3C device orientation angles (degrees) to a camera quaternion.
function orientationToQuaternion(q, alpha, beta, gamma, screenAngle) {
  const d = THREE.MathUtils.DEG2RAD;
  euler.set(beta * d, alpha * d, -gamma * d, "YXZ");
  q.setFromEuler(euler);
  q.multiply(q1); // camera looks out the back of the device
  q.multiply(q0.setFromAxisAngle(zee, -screenAngle * d)); // screen rotation
}

function screenAngle() {
  return screen.orientation?.angle ?? window.orientation ?? 0;
}

// ---------------------------------------------------------------- scene

/**
 * @param {{canvas: HTMLCanvasElement, haze: HTMLElement, onStats?: (s:object)=>void}} opts
 */
export function createScene({ canvas, haze, onStats }) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 50);

  // Two layers driven by the same visual state: fine particles + large, slow smoke puffs.
  const dust = makeLayer({
    max: VISUAL.MAX_COUNT,
    box: { x: 8, y: 4, z: 8 },
    center: { x: 0, y: 0, z: 0 },
    wind: { x: 0.2, y: 0.01, z: 0.03 },
    map: makeDustSprite(),
    color: DUST_GREY,
    near: 0.25,
    far: 8,
    spin: 0,
    sway: 0.25,
    scaleMin: 0.5,
    scaleMax: 1.5,
  });
  const puffs = makeLayer({
    max: PUFF_MAX,
    box: { x: 9, y: 2.5, z: 9 },
    center: { x: 0, y: -0.6, z: 0 }, // smog hangs low
    wind: { x: 0.12, y: 0.005, z: 0.02 },
    map: makePuffSprite(),
    color: SMOKE_GREY,
    near: 0.9,
    far: 9,
    spin: 0.35,
    sway: 0.5,
    scaleMin: 0.6,
    scaleMax: 1.6,
  });
  scene.add(puffs.points);
  scene.add(dust.points);
  const layers = [dust, puffs];
  const t0 = performance.now();

  // ---- state
  let current = null; // visual currently shown
  let from = null;
  let target = null;
  let tStart = 0;
  let quality = 1; // multiplies particle count when FPS is low
  let running = false;
  let rafId = 0;
  let last = performance.now();
  const fps = { frames: 0, since: performance.now(), value: 0 };

  // ---- orientation / touch
  const orient = { active: false, alpha: 0, beta: 90, gamma: 0 };
  let dragYaw = 0;
  let dragPitch = 0;
  function onOrientation(e) {
    if (e.alpha == null) return;
    orient.active = true;
    orient.alpha = e.alpha;
    orient.beta = e.beta;
    orient.gamma = e.gamma;
  }
  let dragStart = null;
  function onPointerDown(e) {
    dragStart = { x: e.clientX, y: e.clientY, yaw: dragYaw, pitch: dragPitch };
  }
  function onPointerMove(e) {
    if (!dragStart || orient.active) return;
    dragYaw = dragStart.yaw - (e.clientX - dragStart.x) * 0.005;
    dragPitch = THREE.MathUtils.clamp(dragStart.pitch - (e.clientY - dragStart.y) * 0.005, -1.2, 1.2);
  }
  function onPointerUp() {
    dragStart = null;
  }

  // ---- sizing
  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    // same rule as PointsMaterial size attenuation: world size -> pixels at distance 1
    const scale = renderer.getDrawingBufferSize(new THREE.Vector2()).y * 0.5;
    for (const l of layers) l.material.uniforms.uScale.value = scale;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  // ---- apply a visual state to GPU objects + CSS haze
  function apply(v) {
    const count = Math.max(0, Math.min(dust.max, Math.round(v.count * quality)));
    dust.geom.setDrawRange(0, count);
    dust.material.uniforms.uSize.value = v.size;
    dust.material.uniforms.uOpacity.value = v.opacity;
    // Puffs grow and thicken faster than linearly so the mask toggle is clearly visible.
    puffs.geom.setDrawRange(0, Math.min(PUFF_MAX, Math.round(v.count * quality * PUFF_RATIO)));
    puffs.material.uniforms.uSize.value = v.size * PUFF_SIZE;
    puffs.material.uniforms.uOpacity.value = PUFF_OPACITY * Math.pow(v.opacity, 1.3);
    if (haze) haze.style.opacity = String(v.hazeAlpha);
  }

  function frame(now) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);

    // transition
    if (target) {
      const k = from ? Math.min(1, (now - tStart) / TRANSITION_MS) : 1;
      const ease = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      current = from ? blendVisual(from, target, ease) : target;
      if (k >= 1) { from = null; current = target; }
      apply(current);
    }

    // drift happens in the shader
    const time = (now - t0) / 1000;
    for (const l of layers) l.material.uniforms.uTime.value = time;

    // camera orientation
    if (orient.active) {
      orientationToQuaternion(camera.quaternion, orient.alpha, orient.beta, orient.gamma, screenAngle());
    } else {
      camera.quaternion.setFromEuler(euler.set(dragPitch, dragYaw, 0, "YXZ"));
    }

    renderer.render(scene, camera);

    // FPS guard: lower particle count if we can't hold 30 fps
    fps.frames++;
    if (now - fps.since >= FPS_WINDOW_MS) {
      fps.value = (fps.frames * 1000) / (now - fps.since);
      fps.frames = 0;
      fps.since = now;
      if (fps.value < FPS_FLOOR && quality > QUALITY_MIN) {
        quality = Math.max(QUALITY_MIN, quality * QUALITY_STEP);
        if (current) apply(current);
      }
      onStats?.({ fps: Math.round(fps.value), quality: Math.round(quality * 100) / 100, count: dust.geom.drawRange.count + puffs.geom.drawRange.count });
    }
  }

  function onVisibility() {
    if (document.hidden) pause();
    else resume();
  }

  function resume() {
    if (running) return;
    running = true;
    last = performance.now();
    fps.frames = 0;
    fps.since = last;
    rafId = requestAnimationFrame(frame);
  }

  function pause() {
    running = false;
    cancelAnimationFrame(rafId);
  }

  return {
    start() {
      resize();
      window.addEventListener("resize", resize);
      window.addEventListener("deviceorientation", onOrientation);
      canvas.addEventListener("pointerdown", onPointerDown);
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      document.addEventListener("visibilitychange", onVisibility);
      resume();
    },
    /** Animate to a new visual state (from visual.js). First call applies instantly. */
    setVisual(v) {
      from = current ? { ...current } : null;
      target = v;
      tStart = performance.now();
    },
    get orientationActive() {
      return orient.active;
    },
    dispose() {
      pause();
      window.removeEventListener("resize", resize);
      window.removeEventListener("deviceorientation", onOrientation);
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("visibilitychange", onVisibility);
      for (const l of layers) {
        l.geom.dispose();
        l.material.uniforms.uMap.value.dispose();
        l.material.dispose();
      }
      renderer.dispose();
    },
  };
}
