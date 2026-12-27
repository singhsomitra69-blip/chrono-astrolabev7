const canvas = document.getElementById("sim-canvas");
const ctx = canvas.getContext("2d");

let width = 1;
let height = 1;

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = Math.max(1, window.innerWidth);
  height = Math.max(1, window.innerHeight);
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resize);
resize();

// --- DOM References ---
const welcomeScreen = document.getElementById("welcome-screen");
const unifiedDrawer = document.getElementById("unified-drawer");
const inspectorRail = document.getElementById("inspector-rail");
const activeModeBadge = document.getElementById("active-mode-badge");
const modeDescEl = document.getElementById("mode-desc");

const playPauseBtn = document.getElementById("play-pause-btn");
const undoBtn = document.getElementById("undo-btn");
const audioBtn = document.getElementById("audio-toggle-btn");
const inspectorToggleBtn = document.getElementById("inspector-toggle-btn");

const massSlider = document.getElementById("mass-slider");
const massVal = document.getElementById("mass-val");
const spinSlider = document.getElementById("spin-slider");
const spinVal = document.getElementById("spin-val");
const speedSlider = document.getElementById("speed-slider");
const speedVal = document.getElementById("speed-val");

const bodyCountEl = document.getElementById("body-count");
const dilationEl = document.getElementById("dilation-readout");
const escapeEl = document.getElementById("escape-readout");
const zoomReadout = document.getElementById("zoom-readout");

const arsenalSlotsEl = document.getElementById("arsenal-slots");
const arsenalTabs = document.querySelectorAll(".arsenal-tab");
const modeTabs = document.querySelectorAll(".mode-tab");

// --- Drawer & Overlay Controls ---
function openDrawer() {
  unifiedDrawer.classList.add("open");
  unifiedDrawer.setAttribute("aria-hidden", "false");
}

function closeDrawer() {
  unifiedDrawer.classList.remove("open");
  unifiedDrawer.setAttribute("aria-hidden", "true");
}

function setInspectorOpen(open) {
  inspectorRail.classList.toggle("collapsed", !open);
  inspectorToggleBtn.setAttribute("aria-expanded", String(open));
}

document.getElementById("enter-sim-btn").addEventListener("click", () => {
  welcomeScreen.classList.add("hidden");
  closeDrawer();
  activeModeBadge.textContent = "SANDBOX // FREE MANIFOLD";
  clearManifold(true);
});

document.getElementById("open-presets-btn").addEventListener("click", () => {
  welcomeScreen.classList.add("hidden");
  openDrawer();
});

document.getElementById("menu-trigger-btn").addEventListener("click", (e) => {
  e.stopPropagation();
  openDrawer();
});

document.getElementById("close-drawer-btn").addEventListener("click", closeDrawer);

document.getElementById("back-welcome-btn").addEventListener("click", () => {
  closeDrawer();
  welcomeScreen.classList.remove("hidden");
});

inspectorToggleBtn.addEventListener("click", () => {
  const isOpen = !inspectorRail.classList.contains("collapsed");
  setInspectorOpen(!isOpen);
});

// --- Simulation & Camera State ---
let isPaused = false;
let massScale = 150;
let spinParam = 0.0; // Kerr dimensionless spin a/M in [0, 0.99]
let speedMultiplier = 1.0;
let currentMode = "sandbox";
let activeArsenalCategory = "planets";
let simTime = 0;

const G = 0.075;
const softening = 3.8;

let rotY = 0.6;
let rotX = 0.55;
let zoom = 1.0;
let isDragging = false;
let lastMouse = { x: 0, y: 0 };
let lastPinchDist = null;

let stars = [];
let probes = [];
let accretionStream = [];
let diskParticles = [];
let undoStack = [];

function updateZoomDisplay() {
  if (zoomReadout) zoomReadout.textContent = zoom.toFixed(2) + "x";
}

function pushUndoSnapshot() {
  undoStack.push({
    mode: currentMode,
    stars: stars.map((s) => ({ ...s, trail: s.trail.map((pt) => ({ ...pt })) })),
    probes: probes.map((p) => ({ ...p, trail: p.trail.map((pt) => ({ ...pt })) }))
  });
  if (undoStack.length > 25) undoStack.shift();
}

function undoLastAction() {
  const snap = undoStack.pop();
  if (!snap) return;
  currentMode = snap.mode;
  stars = snap.stars;
  probes = snap.probes;
  updateTelemetry();
}

undoBtn.addEventListener("click", undoLastAction);

playPauseBtn.addEventListener("click", () => {
  isPaused = !isPaused;
  playPauseBtn.textContent = isPaused ? "PLAY" : "PAUSE";
  playPauseBtn.setAttribute("aria-pressed", String(isPaused));
});

// --- Canvas Pointer & Touch Camera ---
canvas.addEventListener("pointerdown", (e) => {
  if (unifiedDrawer.classList.contains("open")) {
    closeDrawer();
  }
});

canvas.addEventListener("mousedown", (e) => {
  isDragging = true;
  lastMouse = { x: e.clientX, y: e.clientY };
});

window.addEventListener("mouseup", () => {
  isDragging = false;
});

window.addEventListener("mousemove", (e) => {
  if (!isDragging) return;
  rotY += (e.clientX - lastMouse.x) * 0.007;
  rotX = Math.max(-1.4, Math.min(1.4, rotX + (e.clientY - lastMouse.y) * 0.007));
  lastMouse = { x: e.clientX, y: e.clientY };
});

canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    zoom = Math.max(0.35, Math.min(3.5, zoom * factor));
    updateZoomDisplay();
  },
  { passive: false }
);

function getTouchDistance(touches) {
  return Math.hypot(
    touches[0].clientX - touches[1].clientX,
    touches[0].clientY - touches[1].clientY
  );
}

canvas.addEventListener(
  "touchstart",
  (e) => {
    e.preventDefault();
    if (e.touches.length === 1) {
      isDragging = true;
      lastMouse = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    } else if (e.touches.length === 2) {
      isDragging = false;
      lastPinchDist = getTouchDistance(e.touches);
    }
  },
  { passive: false }
);

canvas.addEventListener(
  "touchmove",
  (e) => {
    e.preventDefault();
    if (e.touches.length === 1 && isDragging) {
      const x = e.touches[0].clientX;
      const y = e.touches[0].clientY;
      rotY += (x - lastMouse.x) * 0.008;
      rotX = Math.max(-1.4, Math.min(1.4, rotX + (y - lastMouse.y) * 0.008));
      lastMouse = { x, y };
    } else if (e.touches.length === 2 && lastPinchDist !== null) {
      const dist = getTouchDistance(e.touches);
      zoom = Math.max(0.35, Math.min(3.5, zoom * (dist / lastPinchDist)));
      lastPinchDist = dist;
      updateZoomDisplay();
    }
  },
  { passive: false }
);

canvas.addEventListener("touchend", () => {
  isDragging = false;
  lastPinchDist = null;
});

// --- Optional Ambient Interstellar Synth (Web Audio API) ---
let audioCtx = null;
let audioEnabled = false;
let droneFilter = null;
let droneGain = null;

function toggleInterstellarAudio() {
  if (!audioEnabled) {
    if (!audioCtx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AudioContext();
      droneFilter = audioCtx.createBiquadFilter();
      droneFilter.type = "lowpass";
      droneFilter.frequency.value = 380;

      droneGain = audioCtx.createGain();
      droneGain.gain.value = 0.0001;

      [55, 82.41, 110, 164.81].forEach((freq, idx) => {
        const osc = audioCtx.createOscillator();
        osc.type = idx % 2 === 0 ? "sine" : "triangle";
        osc.frequency.value = freq;
        const voiceGain = audioCtx.createGain();
        voiceGain.gain.value = idx === 0 ? 0.14 : 0.05;
        osc.connect(voiceGain);
        voiceGain.connect(droneFilter);
        osc.start();
      });

      droneFilter.connect(droneGain);
      droneGain.connect(audioCtx.destination);
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
    droneGain.gain.setTargetAtTime(0.25, audioCtx.currentTime, 0.35);
    audioEnabled = true;
    audioBtn.setAttribute("aria-pressed", "true");
    audioBtn.textContent = "AUDIO ON";
  } else {
    if (droneGain && audioCtx) {
      droneGain.gain.setTargetAtTime(0.0001, audioCtx.currentTime, 0.25);
    }
    audioEnabled = false;
    audioBtn.setAttribute("aria-pressed", "false");
    audioBtn.textContent = "AUDIO";
  }
}
audioBtn.addEventListener("click", toggleInterstellarAudio);

// --- Arsenal Tabs (Blank Slot Grid Preserved) ---
arsenalTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    arsenalTabs.forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    activeArsenalCategory = tab.dataset.cat || "planets";
    arsenalSlotsEl.dataset.category = activeArsenalCategory;
    arsenalSlotsEl.dataset.empty = "true";
  });
});

// --- Presets & Manifold Setup ---
const modeDescriptions = {
  sandbox: "Blank spacetime manifold ready for custom placement. Open Presets to load a calibrated system.",
  binary: "Two stellar wells locked in mutual orbit, radiating ripples across spacetime.",
  accretion: "A bloated crimson giant spills luminous plasma across the Roche lobe onto its dense companion.",
  slingshot: "Two rogue stars execute a hyperbolic close encounter, violently warping the metric.",
  threebody: "Three equal masses locked in an unstable relativistic dance with no closed solution.",
  blackhole: "A non-rotating Schwarzschild singularity: inside the photon sphere, light itself orbits.",
  kerrdisk: "A spinning Kerr black hole drags spacetime into a vortex, beaming its plasma accretion disk."
};

const modeShortTitles = {
  sandbox: "SANDBOX // FREE MANIFOLD",
  binary: "I. BINARY WAVES",
  accretion: "II. ROCHE TRANSFER",
  slingshot: "III. HYPERBOLIC FLYBY",
  threebody: "IV. THREE-BODY CHAOS",
  blackhole: "V. SCHWARZSCHILD HOLE",
  kerrdisk: "VI. KERR & DISK"
};

function isBlackHoleMode() {
  return currentMode === "blackhole" || currentMode === "kerrdisk";
}

function getEffectiveSpin() {
  if (currentMode === "blackhole") return 0;
  if (currentMode === "kerrdisk") return Math.max(spinParam, 0.35);
  return spinParam;
}

function getSchwarzschildRadius() {
  return 1.8 + (massScale / 320) * 2.4;
}

function clearManifold(recordUndo = false) {
  if (recordUndo) pushUndoSnapshot();
  stars = [];
  probes = [];
  accretionStream = [];
  diskParticles = [];
  currentMode = "sandbox";
  if (modeDescEl) modeDescEl.textContent = modeDescriptions.sandbox;
  if (activeModeBadge) activeModeBadge.textContent = modeShortTitles.sandbox;
  updateTelemetry();
}

function initAccretionDisk() {
  diskParticles = [];
  const rs = getSchwarzschildRadius();
  for (let i = 0; i < 160; i++) {
    const radius = rs * 1.65 + Math.random() * 14.5;
    const angle = Math.random() * Math.PI * 2;
    const speed = Math.sqrt((G * 220 * (massScale / 150)) / radius);
    diskParticles.push({
      r: radius,
      angle,
      omega: speed / radius,
      size: Math.random() * 1.8 + 0.9
    });
  }
}

function setupStellarSystem(mode) {
  pushUndoSnapshot();
  currentMode = mode;
  if (modeDescEl) modeDescEl.textContent = modeDescriptions[mode] || modeDescriptions.sandbox;
  if (activeModeBadge) activeModeBadge.textContent = modeShortTitles[mode] || modeShortTitles.sandbox;

  stars = [];
  probes = [];
  accretionStream = [];
  diskParticles = [];

  const mFactor = massScale / 150;

  if (mode === "sandbox") {
    updateTelemetry();
    return;
  }

  if (mode === "binary") {
    const sep = 7.5;
    const baseM = 110;
    const vOrb = Math.sqrt((G * baseM * mFactor) / (4 * sep));
    stars.push(
      { x: -sep, z: 0, vx: 0, vz: vOrb, baseMass: baseM, coreColor: "#fff8e7", glowColor: "#d4a24c", trail: [] },
      { x: sep, z: 0, vx: 0, vz: -vOrb, baseMass: baseM, coreColor: "#e0faff", glowColor: "#00f0ff", trail: [] }
    );
    spawnProbe(21, false);
    spawnProbe(25, false);
  } else if (mode === "accretion") {
    const r1 = 4.2;
    const r2 = 8.8;
    const totalSep = r1 + r2;
    const mDonor = 140;
    const mAccretor = 70;
    const omega = Math.sqrt((G * (mDonor + mAccretor) * mFactor) / Math.pow(totalSep, 3));
    stars.push(
      { x: -r1, z: 0, vx: 0, vz: omega * r1, baseMass: mDonor, coreColor: "#ffd6e0", glowColor: "#ff2a6d", trail: [] },
      { x: r2, z: 0, vx: 0, vz: -omega * r2, baseMass: mAccretor, coreColor: "#e0faff", glowColor: "#00f0ff", trail: [] }
    );
    spawnProbe(22, false);
  } else if (mode === "slingshot") {
    const vFly = 0.65 * Math.sqrt(mFactor);
    stars.push(
      { x: -24, z: -6.5, vx: vFly, vz: 0.05, baseMass: 130, coreColor: "#fff8e7", glowColor: "#c5a059", trail: [] },
      { x: 24, z: 6.5, vx: -vFly, vz: -0.05, baseMass: 130, coreColor: "#ffd6e0", glowColor: "#ff2a6d", trail: [] }
    );
    spawnProbe(14, false);
  } else if (mode === "threebody") {
    const r = 9.0;
    const m = 85;
    const v = Math.sqrt((G * m * mFactor) / (Math.sqrt(3) * r)) * 0.88;
    const palettes = [
      { core: "#fff8e7", glow: "#c5a059" },
      { core: "#e0faff", glow: "#00f0ff" },
      { core: "#ffd6e0", glow: "#ff2a6d" }
    ];
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI * 2) / 3;
      const pal = palettes[k];
      stars.push({
        x: Math.cos(a) * r,
        z: Math.sin(a) * r,
        vx: -Math.sin(a) * v,
        vz: Math.cos(a) * v,
        baseMass: m,
        coreColor: pal.core,
        glowColor: pal.glow,
        trail: []
      });
    }
    spawnProbe(23, false);
  } else if (mode === "blackhole") {
    stars.push({ x: 0, z: 0, vx: 0, vz: 0, baseMass: 240, isBlackHole: true, trail: [] });
    spawnProbe(11.5, false);
    spawnProbe(17.5, false);
  } else if (mode === "kerrdisk") {
    stars.push({ x: 0, z: 0, vx: 0, vz: 0, baseMass: 240, isBlackHole: true, isSpinning: true, trail: [] });
    initAccretionDisk();
    spawnProbe(15.5, false);
  }
  updateTelemetry();
}

function updateTelemetry() {
  if (bodyCountEl) {
    const label = isBlackHoleMode() ? "1 SINGULARITY" : `${stars.length} STARS`;
    bodyCountEl.textContent = `${label} / ${probes.length} PROBES`;
  }

  const rs = getSchwarzschildRadius();
  const minR = stars.length > 0
    ? Math.min(...stars.map((s) => Math.hypot(s.x, s.z) + (s.isBlackHole ? rs : 4)))
    : 999;
  const factor = stars.length > 0
    ? Math.sqrt(Math.max(0.05, 1 - Math.min(0.95, rs / Math.max(rs + 0.4, minR))))
    : 1.0;

  if (dilationEl) dilationEl.textContent = `${factor.toFixed(2)}x CLOCK`;
  if (escapeEl) {
    escapeEl.textContent = isBlackHoleMode()
      ? "1.00 c (HORIZON)"
      : `${speedMultiplier.toFixed(2)} v/c`;
  }

  if (audioEnabled && droneFilter && audioCtx) {
    const targetCutoff = isBlackHoleMode()
      ? 240 + getEffectiveSpin() * 680
      : 340 + (massScale / 320) * 320;
    droneFilter.frequency.setTargetAtTime(targetCutoff, audioCtx.currentTime, 0.3);
  }
}

function getWellDepth(x, z) {
  let depth = 0;
  const mFactor = massScale / 150;
  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    const dx = x - s.x;
    const dz = z - s.z;
    const r = Math.hypot(dx, dz);
    const wellSoft = s.isBlackHole ? 2.1 : softening;
    const multiplier = s.isBlackHole ? 0.17 : 0.13;
    depth += (s.baseMass * mFactor * multiplier) / Math.hypot(r, wellSoft);
  }

  if (currentMode === "binary" && stars.length === 2) {
    const leadStar = stars[0];
    const rCenter = Math.hypot(x, z);
    const angle = Math.atan2(z, x);
    const starAngle = Math.atan2(leadStar.z, leadStar.x);
    const waveAmp =
      Math.min(1.1, (rCenter / 32) * 0.85) *
      (mFactor * 0.65) *
      Math.max(0, 1 - rCenter / 90);
    depth += Math.sin(rCenter * 0.55 - simTime * 0.14 + 2 * (angle - starAngle)) * waveAmp;
  }
  return depth;
}

function applyFrameDrag(x, z) {
  const spin = getEffectiveSpin();
  if (spin <= 0.01) return { x, z };
  const r = Math.hypot(x, z);
  const twist = (14.0 * spin * (massScale / 150)) / (r * r + 18.0);
  const cosT = Math.cos(twist);
  const sinT = Math.sin(twist);
  return {
    x: x * cosT - z * sinT,
    z: z * cosT + x * sinT
  };
}

function project(x, y, z) {
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const x1 = x * cosY - z * sinY;
  const z1 = z * cosY + x * sinY;

  const cosX = Math.cos(rotX);
  const sinX = Math.sin(rotX);
  const y2 = y * cosX - z1 * sinX;
  const z2 = z1 * cosX + y * sinX;

  const baseScale = 13.5;
  const fov = 550;
  const denom = Math.max(40, fov + z2 * baseScale + 350);
  const finalScale = (fov / denom) * zoom;

  return {
    sx: width / 2 + x1 * baseScale * finalScale,
    sy: height / 2 + y2 * baseScale * finalScale,
    scale: finalScale
  };
}

const probeColors = ["#00f0ff", "#e5b869", "#b87cff", "#39ff14"];

function spawnProbe(radius = 18, recordUndo = true) {
  if (recordUndo) pushUndoSnapshot();
  const angle = Math.random() * Math.PI * 2;
  const x = Math.cos(angle) * radius;
  const z = Math.sin(angle) * radius;
  const totalMass = stars.reduce((acc, s) => acc + s.baseMass * (massScale / 150), 0) || 150;
  const vCircular = Math.sqrt((G * totalMass) / radius) * speedMultiplier;

  probes.push({
    x,
    z,
    vx: -Math.sin(angle) * vCircular,
    vz: Math.cos(angle) * vCircular,
    color: probeColors[probes.length % probeColors.length],
    trail: []
  });
  updateTelemetry();
}

// --- Drawer Preset Tabs & Sliders ---
modeTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    modeTabs.forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    setupStellarSystem(tab.dataset.mode);
    closeDrawer();
  });
});

if (massSlider) {
  massSlider.addEventListener("input", (e) => {
    massScale = parseFloat(e.target.value);
    if (massVal) massVal.textContent = String(massScale);
    if (currentMode !== "sandbox") setupStellarSystem(currentMode);
    else updateTelemetry();
  });
}

if (spinSlider) {
  spinSlider.addEventListener("input", (e) => {
    spinParam = parseFloat(e.target.value);
    if (spinVal) spinVal.textContent = spinParam.toFixed(2);
    updateTelemetry();
  });
}

if (speedSlider) {
  speedSlider.addEventListener("input", (e) => {
    speedMultiplier = parseFloat(e.target.value);
    if (speedVal) speedVal.textContent = speedMultiplier.toFixed(1);
    updateTelemetry();
  });
}

document.getElementById("launch-btn").addEventListener("click", () => {
  const rs = getSchwarzschildRadius();
  spawnProbe(Math.max(rs * 2.2, 11 + Math.random() * 12), true);
});

document.getElementById("reset-btn").addEventListener("click", () => {
  if (currentMode === "sandbox") clearManifold(true);
  else setupStellarSystem(currentMode);
});

// --- Background Stars & Grid ---
const bgStars = Array.from({ length: 85 }, () => ({
  x: Math.random(),
  y: Math.random(),
  r: Math.random() * 1.3 + 0.3,
  alpha: Math.random() * 0.4 + 0.1
}));

function drawInfiniteSpacetimeGrid() {
  const maxExtent = 84;
  const step = 3.0;
  ctx.lineWidth = 1;

  for (let x = -maxExtent; x <= maxExtent; x += step) {
    const isCore = Math.abs(x) <= 6.0;
    for (let z = -maxExtent; z < maxExtent; z += step) {
      const zNext = z + step;
      const midR = Math.hypot(x, (z + zNext) * 0.5);
      const fade = Math.max(0, 1 - midR / maxExtent);
      if (fade <= 0.02) continue;

      const t1 = applyFrameDrag(x, z);
      const t2 = applyFrameDrag(x, zNext);
      const p1 = project(t1.x, getWellDepth(x, z), t1.z);
      const p2 = project(t2.x, getWellDepth(x, zNext), t2.z);

      if (
        (p1.sx < -40 && p2.sx < -40) ||
        (p1.sx > width + 40 && p2.sx > width + 40) ||
        (p1.sy < -40 && p2.sy < -40) ||
        (p1.sy > height + 40 && p2.sy > height + 40)
      ) {
        continue;
      }

      ctx.strokeStyle = isCore
        ? `rgba(0, 240, 255, ${(0.34 * fade).toFixed(3)})`
        : `rgba(197, 160, 89, ${(0.24 * fade).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      ctx.stroke();
    }
  }

  for (let z = -maxExtent; z <= maxExtent; z += step) {
    const isCore = Math.abs(z) <= 6.0;
    for (let x = -maxExtent; x < maxExtent; x += step) {
      const xNext = x + step;
      const midR = Math.hypot((x + xNext) * 0.5, z);
      const fade = Math.max(0, 1 - midR / maxExtent);
      if (fade <= 0.02) continue;

      const t1 = applyFrameDrag(x, z);
      const t2 = applyFrameDrag(xNext, z);
      const p1 = project(t1.x, getWellDepth(x, z), t1.z);
      const p2 = project(t2.x, getWellDepth(xNext, z), t2.z);

      if (
        (p1.sx < -40 && p2.sx < -40) ||
        (p1.sx > width + 40 && p2.sx > width + 40) ||
        (p1.sy < -40 && p2.sy < -40) ||
        (p1.sy > height + 40 && p2.sy > height + 40)
      ) {
        continue;
      }

      ctx.strokeStyle = isCore
        ? `rgba(0, 240, 255, ${(0.34 * fade).toFixed(3)})`
        : `rgba(197, 160, 89, ${(0.24 * fade).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      ctx.stroke();
    }
  }
}

function drawBlackHoleSystem() {
  const rs = getSchwarzschildRadius();
  const photonR = rs * 1.5;
  const bhY = getWellDepth(0, 0) - 1.2;
  const centerProj = project(0, bhY, 0);
  const spin = getEffectiveSpin();

  if (currentMode === "kerrdisk") {
    diskParticles.forEach((dp) => {
      if (!isPaused) dp.angle += dp.omega * (0.25 + spin * 0.45);
      const px = Math.cos(dp.angle) * dp.r;
      const pz = Math.sin(dp.angle) * dp.r;
      const py = getWellDepth(px, pz) - 0.6;
      const proj = project(px, py, pz);

      const tangentX = -Math.sin(dp.angle);
      const tangentZ = Math.cos(dp.angle);
      const camDirX = -Math.sin(rotY);
      const camDirZ = -Math.cos(rotY);
      const doppler = tangentX * camDirX + tangentZ * camDirZ;

      if (doppler > 0.15) {
        ctx.fillStyle = `rgba(0, 240, 255, ${0.45 + doppler * 0.5})`;
      } else if (doppler < -0.15) {
        ctx.fillStyle = `rgba(255, 42, 109, ${0.35 + Math.abs(doppler) * 0.45})`;
      } else {
        ctx.fillStyle = "rgba(212, 162, 76, 0.65)";
      }

      if (Number.isFinite(proj.sx) && Number.isFinite(proj.sy)) {
        ctx.beginPath();
        ctx.arc(proj.sx, proj.sy, Math.max(0.7, dp.size * proj.scale), 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  ctx.strokeStyle = currentMode === "kerrdisk" ? "rgba(0, 240, 255, 0.7)" : "rgba(197, 160, 89, 0.75)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let a = 0; a <= Math.PI * 2 + 0.15; a += 0.15) {
    const rx = Math.cos(a) * photonR;
    const rz = Math.sin(a) * photonR;
    const p = project(rx, getWellDepth(rx, rz) - 0.8, rz);
    if (a === 0) ctx.moveTo(p.sx, p.sy);
    else ctx.lineTo(p.sx, p.sy);
  }
  ctx.stroke();

  if (Number.isFinite(centerProj.sx) && Number.isFinite(centerProj.sy)) {
    const horizonPx = Math.max(6, rs * 11.5 * centerProj.scale);
    const halo = ctx.createRadialGradient(
      centerProj.sx, centerProj.sy, horizonPx * 0.85,
      centerProj.sx, centerProj.sy, horizonPx * 1.95
    );
    halo.addColorStop(0, currentMode === "kerrdisk" ? "#00f0ff" : "#e5b869");
    halo.addColorStop(0.35, "rgba(255, 42, 109, 0.35)");
    halo.addColorStop(1, "rgba(8, 7, 11, 0)");

    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(centerProj.sx, centerProj.sy, horizonPx * 1.95, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#020104";
    ctx.beginPath();
    ctx.arc(centerProj.sx, centerProj.sy, horizonPx, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = currentMode === "kerrdisk" ? "#00f0ff" : "#f5d08a";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

// --- Main Physics & Render Loop ---
function animate() {
  if (!isPaused) simTime += 1;

  ctx.fillStyle = "#08070b";
  ctx.fillRect(0, 0, width, height);

  bgStars.forEach((s) => {
    ctx.fillStyle = `rgba(230, 222, 200, ${s.alpha})`;
    ctx.beginPath();
    ctx.arc(s.x * width, s.y * height, s.r, 0, Math.PI * 2);
    ctx.fill();
  });

  drawInfiniteSpacetimeGrid();

  const dt = 0.38;
  const mFactor = massScale / 150;

  if (!isPaused && !isBlackHoleMode() && stars.length > 0) {
    const starSoftSq = currentMode === "threebody" ? 12.0 : 4.5;
    for (let i = 0; i < stars.length; i++) {
      let ax = 0;
      let az = 0;
      const s1 = stars[i];
      for (let j = 0; j < stars.length; j++) {
        if (i === j) continue;
        const s2 = stars[j];
        const dx = s2.x - s1.x;
        const dz = s2.z - s1.z;
        const rSq = dx * dx + dz * dz;
        const r = Math.sqrt(rSq) || 0.001;
        const accel = (G * s2.baseMass * mFactor) / (rSq + starSoftSq);
        ax += accel * (dx / r);
        az += accel * (dz / r);
      }
      s1.vx += ax * dt;
      s1.vz += az * dt;
    }

    let escaped = false;
    stars.forEach((s) => {
      s.x += s.vx * dt;
      s.z += s.vz * dt;
      const y = getWellDepth(s.x, s.z) - 1.3;
      s.trail.push({ x: s.x, y, z: s.z });
      if (s.trail.length > 55) s.trail.shift();

      if (!Number.isFinite(s.x) || !Number.isFinite(s.z) || Math.hypot(s.x, s.z) > 42) {
        escaped = true;
      }
    });

    if (escaped && currentMode !== "sandbox") {
      setupStellarSystem(currentMode);
    }
  }

  if (currentMode === "accretion" && stars.length === 2) {
    const donor = stars[0];
    const accretor = stars[1];
    if (!isPaused && Math.random() < 0.7 && accretionStream.length < 90) {
      const dx = accretor.x - donor.x;
      const dz = accretor.z - donor.z;
      const dist = Math.hypot(dx, dz) || 1;
      accretionStream.push({
        x: donor.x + (dx / dist) * 2.2,
        z: donor.z + (dz / dist) * 2.2,
        vx: donor.vx + (dx / dist) * 0.25 - (dz / dist) * 0.14,
        vz: donor.vz + (dz / dist) * 0.25 + (dx / dist) * 0.14,
        life: 60
      });
    }

    for (let i = accretionStream.length - 1; i >= 0; i--) {
      const p = accretionStream[i];
      const dx = accretor.x - p.x;
      const dz = accretor.z - p.z;
      const rSq = dx * dx + dz * dz;
      const r = Math.sqrt(rSq) || 0.001;

      if (!isPaused) {
        p.life--;
        const pull = (G * accretor.baseMass * mFactor * 1.4) / (rSq + 1.5);
        p.vx += pull * (dx / r) * dt;
        p.vz += pull * (dz / r) * dt;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
      }

      if (r < 1.5 || p.life <= 0 || !Number.isFinite(p.x)) {
        accretionStream.splice(i, 1);
        continue;
      }

      const proj = project(p.x, getWellDepth(p.x, p.z) - 0.8, p.z);
      if (Number.isFinite(proj.sx) && Number.isFinite(proj.sy)) {
        ctx.fillStyle = "rgba(255, 110, 160, 0.85)";
        ctx.beginPath();
        ctx.arc(proj.sx, proj.sy, Math.max(0.5, 2.3 * proj.scale), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if (isBlackHoleMode()) {
    drawBlackHoleSystem();
  } else {
    stars.forEach((s) => {
      if (s.trail.length > 1) {
        ctx.strokeStyle = s.glowColor;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        s.trail.forEach((pt, idx) => {
          const projPt = project(pt.x, pt.y, pt.z);
          if (idx === 0) ctx.moveTo(projPt.sx, projPt.sy);
          else ctx.lineTo(projPt.sx, projPt.sy);
        });
        ctx.stroke();
        ctx.globalAlpha = 1.0;
      }

      const starY = getWellDepth(s.x, s.z) - 1.3;
      const starProj = project(s.x, starY, s.z);
      const starRadius = Math.max(1, (6.5 + s.baseMass * mFactor * 0.035) * starProj.scale);

      if (Number.isFinite(starProj.sx) && Number.isFinite(starProj.sy)) {
        const grad = ctx.createRadialGradient(
          starProj.sx, starProj.sy, starRadius * 0.1,
          starProj.sx, starProj.sy, starRadius * 2.3
        );
        grad.addColorStop(0, s.coreColor);
        grad.addColorStop(0.35, s.glowColor);
        grad.addColorStop(1, "rgba(8, 7, 11, 0)");

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(starProj.sx, starProj.sy, starRadius * 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  let probeRemoved = false;
  const rs = getSchwarzschildRadius();
  const spin = getEffectiveSpin();

  for (let i = probes.length - 1; i >= 0; i--) {
    const p = probes[i];
    let ax = 0;
    let az = 0;
    let swallowed = false;

    for (const s of stars) {
      const dx = s.x - p.x;
      const dz = s.z - p.z;
      const rSq = dx * dx + dz * dz;
      const r = Math.sqrt(rSq) || 0.001;

      const captureRadius = s.isBlackHole ? rs : 1.8;
      if (r < captureRadius) swallowed = true;

      let accel = (G * s.baseMass * mFactor) / (rSq + (s.isBlackHole ? 0.4 : 1.5));

      if (s.isBlackHole) {
        const angularMom = p.x * p.vz - p.z * p.vx;
        accel += (3.2 * rs * angularMom * angularMom) / (rSq * rSq + 2.0);

        if (s.isSpinning || spin > 0.01) {
          const dragForce = (0.45 * spin * rs) / (rSq + 4.0);
          ax += -dragForce * (dz / r);
          az += dragForce * (dx / r);
        }
      }

      ax += accel * (dx / r);
      az += accel * (dz / r);
    }

    if (!isPaused) {
      if (swallowed || !Number.isFinite(p.x) || Math.hypot(p.x, p.z) > 65) {
        probes.splice(i, 1);
        probeRemoved = true;
        continue;
      }

      p.vx += ax * dt;
      p.vz += az * dt;
      p.x += p.vx * dt;
      p.z += p.vz * dt;

      const y = getWellDepth(p.x, p.z) - 0.5;
      p.trail.push({ x: p.x, y, z: p.z });
      if (p.trail.length > 65) p.trail.shift();
    }

    const y = getWellDepth(p.x, p.z) - 0.5;

    if (p.trail.length > 1) {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      p.trail.forEach((pt, idx) => {
        const projPt = project(pt.x, pt.y, pt.z);
        if (idx === 0) ctx.moveTo(projPt.sx, projPt.sy);
        else ctx.lineTo(projPt.sx, projPt.sy);
      });
      ctx.stroke();
    }

    const proj = project(p.x, y, p.z);
    if (Number.isFinite(proj.sx) && Number.isFinite(proj.sy)) {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(proj.sx, proj.sy, Math.max(1, 4.0 * proj.scale), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (probeRemoved || simTime % 15 === 0) updateTelemetry();
  requestAnimationFrame(animate);
}

updateZoomDisplay();
updateTelemetry();
animate();
