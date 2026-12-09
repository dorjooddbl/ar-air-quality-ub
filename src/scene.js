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
const SMOKE_GREY = new THREE.Color("#a8a39c");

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

// ---------------------------------------------------------------- particle sprite

function makeSprite() {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.4, "rgba(255,255,255,0.45)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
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

  // Particles fill a box around the viewer; drawRange controls the visible count.
  const MAX = VISUAL.MAX_COUNT;
  const BOX = { x: 8, y: 4, z: 8 }; // half-extents, metres-ish
  const pos = new Float32Array(MAX * 3);
  const vel = new Float32Array(MAX * 3);
  for (let i = 0; i < MAX; i++) {
    pos[i * 3] = (Math.random() * 2 - 1) * BOX.x;
    pos[i * 3 + 1] = (Math.random() * 2 - 1) * BOX.y;
    pos[i * 3 + 2] = (Math.random() * 2 - 1) * BOX.z;
    vel[i * 3] = 0.15 + Math.random() * 0.1; // slow drift, like wind
    vel[i * 3 + 1] = (Math.random() - 0.5) * 0.05;
    vel[i * 3 + 2] = (Math.random() - 0.5) * 0.1;
  }
  // Keep a small empty bubble around the camera so particles don't fill the screen.
  for (let i = 0; i < MAX; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    const r = Math.hypot(x, y, z);
    if (r < 0.6) {
      const k = 0.6 / (r || 1);
      pos[i * 3] *= k; pos[i * 3 + 1] *= k; pos[i * 3 + 2] *= k;
    }
  }
  const geom = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pos, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geom.setAttribute("position", posAttr);
  geom.setDrawRange(0, 0);

  const material = new THREE.PointsMaterial({
    map: makeSprite(),
    size: VISUAL.SIZE_MIN,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    color: SMOKE_GREY.clone(),
  });
  const points = new THREE.Points(geom, material);
  points.frustumCulled = false;
  scene.add(points);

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
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  // ---- apply a visual state to GPU objects + CSS haze
  function apply(v) {
    const count = Math.max(0, Math.min(MAX, Math.round(v.count * quality)));
    geom.setDrawRange(0, count);
    material.size = v.size;
    material.opacity = v.opacity;
    if (haze) haze.style.opacity = String(v.hazeAlpha);
  }

  function frame(now) {
    if (!running) return;
    rafId = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;

    // transition
    if (target) {
      const k = from ? Math.min(1, (now - tStart) / TRANSITION_MS) : 1;
      const ease = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      current = from ? blendVisual(from, target, ease) : target;
      if (k >= 1) { from = null; current = target; }
      apply(current);
    }

    // drift only the visible particles
    const n = geom.drawRange.count;
    for (let i = 0; i < n; i++) {
      const j = i * 3;
      pos[j] += vel[j] * dt;
      pos[j + 1] += vel[j + 1] * dt;
      pos[j + 2] += vel[j + 2] * dt;
      if (pos[j] > BOX.x) pos[j] -= 2 * BOX.x;
      if (pos[j + 1] > BOX.y) pos[j + 1] -= 2 * BOX.y;
      else if (pos[j + 1] < -BOX.y) pos[j + 1] += 2 * BOX.y;
      if (pos[j + 2] > BOX.z) pos[j + 2] -= 2 * BOX.z;
      else if (pos[j + 2] < -BOX.z) pos[j + 2] += 2 * BOX.z;
    }
    posAttr.addUpdateRange(0, n * 3);
    posAttr.needsUpdate = true;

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
      onStats?.({ fps: Math.round(fps.value), quality: Math.round(quality * 100) / 100, count: geom.drawRange.count });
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
      geom.dispose();
      material.map?.dispose();
      material.dispose();
      renderer.dispose();
    },
  };
}
