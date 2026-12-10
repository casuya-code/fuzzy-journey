import './style.css';
import { extractPoseFromVideo, loadPoseModel, computePoseAngles, buildMotionRecord, interpolateMotionFrames } from './engine/index.js';
import { createJointPinner } from './character/jointPinner.js';
import { createMeshRig } from './character/meshRig.js';
import { removeBackground } from './character/bgRemover.js';
import { autoDetectPins } from './character/autoPin.js';
import { createStage } from './stage/pixiStage.js';
import { createMultiDancer } from './stage/multiDancer.js';
import { createWatermarkOverlay } from './stage/watermarkOverlay.js';
import { exportVideo, downloadBlob } from './export/videoExporter.js';
import { extractAudioFromVideo, audioBufferToStream } from './export/audioExtractor.js';
import { initTimelineControls } from './ui/timelineControls.js';
import { openExportModal } from './ui/exportModal.js';
import { initUploadPanel, wireDropZone } from './ui/uploadPanel.js';
import { saveProjectToServer, loadProjectFromServer, transcodeExportToMp4 } from './services/backend.js';
import { Texture, Sprite, Assets } from 'pixi.js';

// --- Extraction UI ---
const videoInput = document.getElementById('video-input');
const videoEl = document.getElementById('source-video');
const overlay = document.getElementById('pose-overlay');
const extractBtn = document.getElementById('extract-btn');
const stopBtn = document.getElementById('stop-btn');
const statusEl = document.getElementById('extract-status');
const progressBar = document.getElementById('extract-progress');
const progressLabel = document.getElementById('extract-progress-label');
const frameScrub = document.getElementById('frame-scrub');
const cropEnable = document.getElementById('crop-enable');
const cropX = document.getElementById('crop-x');
const cropW = document.getElementById('crop-w');
const cropBox = document.getElementById('crop-box');
const anglesReadout = document.getElementById('angles-readout');
const downloadBtn = document.getElementById('download-btn');
const importMotionBtn = document.getElementById('import-motion-btn');
const motionImportInput = document.getElementById('motion-import-input');
const saveProjectBtn = document.getElementById('save-project-btn');
const loadProjectBtn = document.getElementById('load-project-btn');
const saveServerBtn = document.getElementById('save-server-btn');
const loadServerBtn = document.getElementById('load-server-btn');
const resetProjectBtn = document.getElementById('reset-project-btn');
const projectImportInput = document.getElementById('project-import-input');
const mirrorMotionToggle = document.getElementById('mirror-motion');
const engineStatus = document.getElementById('engine-status');
const statFrames = document.getElementById('stat-frames');
const statFps = document.getElementById('stat-fps');
const statDuration = document.getElementById('stat-duration');
const timelineHost = document.getElementById('timeline-host');

// --- Rig UI ---
const photoInput = document.getElementById('photo-input');
const autoPinBtn = document.getElementById('auto-pin-btn');
const resetPinsBtn = document.getElementById('reset-pins-btn');
const removeBgBtn = document.getElementById('remove-bg-btn');
const buildRigBtn = document.getElementById('build-rig-btn');
const addDancerBtn = document.getElementById('add-dancer-btn');
const pinnerStatus = document.getElementById('pinner-status');
const pinnerHost = document.getElementById('joint-pinner-host');
const playBtn = document.getElementById('play-btn');
const pauseBtn = document.getElementById('pause-btn');
const clearStageBtn = document.getElementById('clear-stage-btn');
const resetLayoutBtn = document.getElementById('reset-layout-btn');
const removeDancerBtn = document.getElementById('remove-dancer-btn');
const screenshotBtn = document.getElementById('screenshot-btn');
const exportBtn = document.getElementById('export-btn');
const dancerScaleInput = document.getElementById('dancer-scale');
const flipDancerBtn = document.getElementById('flip-dancer-btn');
const bgColorInput = document.getElementById('bg-color');
const bgImageInput = document.getElementById('bg-image-input');
const debugRigToggle = document.getElementById('debug-rig');
const aspectSelect = document.getElementById('aspect-select');
const speedSelect = document.getElementById('speed-select');
const stageStatus = document.getElementById('stage-status');
const stageHost = document.getElementById('stage-host');

let selectedFile = null;
let extraction = null;
let motionRecord = null;
let extractionCrop = null;
let motionAngles = []; // per-frame interpolated angles
let landmarker = null;
let abortController = null;
let currentVideoObjectUrl = null;

// Rig state
let photoObjectUrl = null;
let pinner = null;
let stage = null;
let rig = null; // last built rig (also in rigs[])
let rigs = [];
let selectedRig = null;
let watermark = null;
let bgSprite = null;
let bgImageTexture = null;
let dancerManager = null;
let playbackRaf = null;
let playbackStart = 0;
let playbackOffset = 0;
let isPlaying = false;
let isExporting = false;
let timeline = null;
let trimRange = { start: 0, end: 0 };
let mirrorMotion = false;
let debugRig = false;

function mirrorAngleDeg(a) {
  if (a == null) return a;
  // Horizontal mirror in screen coords: atan2(y, -x) = 180 - angle
  let v = 180 - a;
  while (v > 180) v -= 360;
  while (v < -180) v += 360;
  return Math.round(v * 100) / 100;
}

function mirrorAngles(angles) {
  if (!angles) return angles;
  const out = JSON.parse(JSON.stringify(angles));
  // Swap sides
  const la = out.leftArm; out.leftArm = out.rightArm; out.rightArm = la;
  const ll = out.leftLeg; out.leftLeg = out.rightLeg; out.rightLeg = ll;
  // Mirror directional angles
  if (out.torso) {
    out.torso.tilt = out.torso.tilt == null ? null : -out.torso.tilt;
    out.torso.angle = mirrorAngleDeg(out.torso.angle);
    out.torso.shoulderRoll = out.torso.shoulderRoll == null ? null : -out.torso.shoulderRoll;
    out.torso.hipRoll = out.torso.hipRoll == null ? null : -out.torso.hipRoll;
  }
  if (out.head) {
    out.head.tilt = out.head.tilt == null ? null : -out.head.tilt;
    out.head.angle = mirrorAngleDeg(out.head.angle);
  }
  for (const key of ['leftArm', 'rightArm']) {
    if (!out[key]) continue;
    out[key].upperAngle = mirrorAngleDeg(out[key].upperAngle);
    out[key].forearmAngle = mirrorAngleDeg(out[key].forearmAngle);
    out[key].upperRelToTorso = out[key].upperRelToTorso == null ? null : -out[key].upperRelToTorso;
  }
  for (const key of ['leftLeg', 'rightLeg']) {
    if (!out[key]) continue;
    out[key].thighAngle = mirrorAngleDeg(out[key].thighAngle);
    out[key].calfAngle = mirrorAngleDeg(out[key].calfAngle);
    out[key].thighRelToTorso = out[key].thighRelToTorso == null ? null : -out[key].thighRelToTorso;
  }
  return out;
}

function getFrameAngles(frame, index = null) {
  let base = null;
  if (index != null && motionAngles[index]) base = motionAngles[index];
  if (!base) base = computePoseAngles(frame?.landmarks || []);
  return mirrorMotion ? mirrorAngles(base) : base;
}

function setStatus(message, tone = 'info') {
  statusEl.textContent = message;
  statusEl.dataset.tone = tone;
}

function setProgress(percent) {
  const clamped = Math.max(0, Math.min(100, percent));
  progressBar.style.width = `${clamped}%`;
  progressLabel.textContent = `${Math.round(clamped)}%`;
}

function setEngineStatus(message, tone = 'info') {
  engineStatus.textContent = message;
  engineStatus.dataset.tone = tone;
}

function setPinnerStatus(message, tone = 'info') {
  pinnerStatus.textContent = message;
  pinnerStatus.dataset.tone = tone;
}

function setStageStatus(message, tone = 'info') {
  stageStatus.textContent = message;
  stageStatus.dataset.tone = tone;
}

function resetResults() {
  extraction = null;
  motionRecord = null;
  extractionCrop = null;
  frameScrub.value = '0';
  frameScrub.max = '0';
  frameScrub.disabled = true;
  downloadBtn.disabled = true;
  anglesReadout.textContent = 'No motion extracted yet.';
  statFrames.textContent = '0';
  statFps.textContent = '-';
  statDuration.textContent = '-';
  clearOverlay();
  stopPlayback();
  updatePlayControls();
}

function clearOverlay() {
  const ctx = overlay.getContext('2d');
  ctx.clearRect(0, 0, overlay.width, overlay.height);
}

function getCropSettings() {
  if (!cropEnable?.checked) return null;
  const xPct = clamp(Number(cropX?.value ?? 25), 0, 100) / 100;
  const wPct = clamp(Number(cropW?.value ?? 50), 10, 100) / 100;
  const x = clamp(xPct, 0, 1 - wPct);
  return { x, y: 0, w: wPct, h: 1 };
}

function updateCropBox() {
  if (!cropBox) return;
  const crop = getCropSettings();
  if (!crop || !videoEl.videoWidth) {
    cropBox.style.display = 'none';
    return;
  }
  const rect = getVideoContentRect(videoEl);
  cropBox.style.display = 'block';
  cropBox.style.left = `${rect.x + rect.w * crop.x}px`;
  cropBox.style.top = `${rect.y}px`;
  cropBox.style.width = `${rect.w * crop.w}px`;
  cropBox.style.height = `${rect.h}px`;
}

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

function getVideoContentRect(video) {
  const vw = video.videoWidth || 0;
  const vh = video.videoHeight || 0;
  const ew = video.clientWidth || 0;
  const eh = video.clientHeight || 0;
  if (!vw || !vh || !ew || !eh) return { x: 0, y: 0, w: ew, h: eh, scale: 1 };
  const scale = Math.min(ew / vw, eh / vh);
  const w = vw * scale;
  const h = vh * scale;
  return { x: (ew - w) / 2, y: (eh - h) / 2, w, h, scale };
}

function syncOverlaySize() {
  const w = videoEl.videoWidth || 0;
  const h = videoEl.videoHeight || 0;
  if (!w || !h) return;
  const rect = getVideoContentRect(videoEl);
  overlay.width = w;
  overlay.height = h;
  overlay.style.width = `${rect.w}px`;
  overlay.style.height = `${rect.h}px`;
  overlay.style.left = `${rect.x}px`;
  overlay.style.top = `${rect.y}px`;
  updateCropBox();
}

function drawPoseFrame(frame) {
  syncOverlaySize();
  const ctx = overlay.getContext('2d');
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  const landmarks = frame?.landmarks;
  if (!landmarks || landmarks.length === 0) return;

  const w = overlay.width;
  const h = overlay.height;
  const crop = extractionCrop;
  const mapX = (x) => ((crop ? (crop.x + x * crop.w) : x) * w);
  const mapY = (y) => ((crop ? (crop.y + y * crop.h) : y) * h);
  const connections = [
    [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
    [11, 23], [12, 24], [23, 24], [23, 25], [25, 27],
    [24, 26], [26, 28], [0, 11], [0, 12],
  ];

  ctx.lineWidth = Math.max(2, w * 0.004);
  ctx.strokeStyle = '#7cf2c4';
  ctx.fillStyle = '#ffcf5a';

  for (const [a, b] of connections) {
    const pa = landmarks[a];
    const pb = landmarks[b];
    if (!pa || !pb) continue;
    if ((pa.visibility ?? 1) < 0.2 || (pb.visibility ?? 1) < 0.2) continue;
    ctx.beginPath();
    ctx.moveTo(mapX(pa.x), mapY(pa.y));
    ctx.lineTo(mapX(pb.x), mapY(pb.y));
    ctx.stroke();
  }

  for (const i of [0,11,12,13,14,15,16,23,24,25,26,27,28]) {
    const p = landmarks[i];
    if (!p || (p.visibility ?? 1) < 0.2) continue;
    ctx.beginPath();
    ctx.arc(mapX(p.x), mapY(p.y), Math.max(3, w * 0.006), 0, Math.PI * 2);
    ctx.fill();
  }
}

function showFrame(index) {
  if (!extraction || !extraction.frames.length) return;
  const i = Math.max(0, Math.min(extraction.frames.length - 1, index));
  const frame = extraction.frames[i];
  frameScrub.value = String(i);
  drawPoseFrame(frame);

  const angles = getFrameAngles(frame, i);
  anglesReadout.textContent = JSON.stringify(
    {
      frame: i,
      timeSeconds: Number(frame.t.toFixed(3)),
      landmarkCount: (frame.landmarks || []).length,
      angles,
    },
    null,
    2,
  );

  if (Number.isFinite(frame.t)) {
    const delta = Math.abs((videoEl.currentTime || 0) - frame.t);
    if (delta > 0.04) videoEl.currentTime = frame.t;
  }

  // If rigs exist, pose them to this frame too (useful when paused/scrubbing).
  if (rigs.length && frame?.landmarks) {
    for (const r of rigs) r.applyPose(angles);
  }
}

async function ensureModelLoaded() {
  if (landmarker) return landmarker;
  setEngineStatus('Loading MediaPipe pose model...', 'loading');
  landmarker = await loadPoseModel({ runningMode: 'VIDEO' });
  setEngineStatus('Pose model ready.', 'ready');
  return landmarker;
}

async function handleVideoSelected(file) {
  selectedFile = file || null;
  resetResults();
  if (!file) {
    extractBtn.disabled = true;
    setStatus('Load a video to begin.');
    return;
  }

  if (currentVideoObjectUrl) {
    URL.revokeObjectURL(currentVideoObjectUrl);
    currentVideoObjectUrl = null;
  }

  const url = URL.createObjectURL(file);
  currentVideoObjectUrl = url;
  videoEl.src = url;
  videoEl.load();
  if (videoEl.readyState < 1) {
    await new Promise((resolve) => {
      videoEl.addEventListener('loadedmetadata', resolve, { once: true });
    });
  }
  syncOverlaySize();
  extractBtn.disabled = false;
  setStatus(`Video loaded: ${file.name} (${videoEl.videoWidth}x${videoEl.videoHeight}, ${videoEl.duration.toFixed(2)}s)`, 'ready');
}

async function handleExtract() {
  if (!selectedFile) return;

  extractBtn.disabled = true;
  stopBtn.disabled = false;
  downloadBtn.disabled = true;
  resetResults();
  setProgress(0);

  abortController = new AbortController();

  try {
    const model = await ensureModelLoaded();

    const crop = getCropSettings();
    extractionCrop = crop;
    const result = await extractPoseFromVideo({
      videoSource: selectedFile,
      landmarker: model,
      targetFps: 30,
      smooth: true,
      smoothing: { minCutoff: 1.0, beta: 0.02, dCutoff: 1.0 },
      crop,
      signal: abortController.signal,
      onProgress: (p) => {
        if (typeof p.percent === 'number') setProgress(p.percent);
        if (p.message) setStatus(p.message, p.phase === 'done' ? 'ready' : 'loading');
      },
    });

    extraction = result;
    motionAngles = interpolateMotionFrames(
      result.frames.map((f) => ({ t: f.t, landmarks: f.landmarks, angles: computePoseAngles(f.landmarks || []) }))
    ).map((f) => f.angles);

    motionRecord = buildMotionRecord({
      frames: result.frames,
      fps: result.meta.fps,
      duration: result.meta.duration,
      width: result.meta.width,
      height: result.meta.height,
      includeLandmarks: true,
    });
    // Also store interpolated angles in record for export/use.
    motionRecord.frames = motionRecord.frames.map((f, i) => ({ ...f, angles: motionAngles[i] || f.angles }));

    statFrames.textContent = String(result.meta.frameCount);
    statFps.textContent = String(result.meta.fps);
    statDuration.textContent = `${result.meta.duration.toFixed(2)}s`;

    frameScrub.max = String(Math.max(0, result.frames.length - 1));
    frameScrub.disabled = result.frames.length === 0;
    downloadBtn.disabled = result.frames.length === 0;

    trimRange = { start: 0, end: result.meta.duration || 0 };
    timeline?.setDuration(result.meta.duration || 0);
    timeline?.setRange(trimRange);
    playbackOffset = 0;

    if (result.frames.length > 0) {
      showFrame(0);
      setStatus(`Extracted ${result.frames.length} frames. Scrub frames or build a rig to preview.`, 'ready');
    } else {
      setStatus('No pose frames were detected in this video.', 'warn');
    }
    updatePlayControls();
  } catch (err) {
    if (err?.name === 'AbortError') {
      setStatus('Extraction cancelled.', 'warn');
    } else {
      console.error(err);
      setStatus(`Extraction failed: ${err?.message || err}`, 'error');
    }
  } finally {
    extractBtn.disabled = !selectedFile;
    stopBtn.disabled = true;
    abortController = null;
  }
}

function handleStop() {
  if (abortController) {
    abortController.abort();
    setStatus('Cancelling extraction...', 'warn');
  }
}

function handleDownload() {
  if (!motionRecord) return;
  const name = (selectedFile?.name || 'dance-motion').replace(/\.[^.]+$/, '');
  const blob = new Blob([JSON.stringify(motionRecord, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}.motion.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function buildProjectPayload() {
  return {
    version: 1,
    type: 'dance-motion-project',
    savedAt: new Date().toISOString(),
    motion: motionRecord || null,
    trimRange,
    mirrorMotion,
    aspect: aspectSelect?.value || '9:16',
    pins: pinner?.getPins?.() || null,
  };
}

function handleSaveProject() {
  const project = buildProjectPayload();
  const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
  downloadBlob(blob, 'dance-project.json');
  setStatus('Project saved (motion + settings + pins).', 'ready');
}

async function handleSaveProjectToServer() {
  try {
    setStatus('Saving project to server...', 'loading');
    const result = await saveProjectToServer(buildProjectPayload(), 'project.json');
    setStatus(`Saved to server: ${result.name}`, 'ready');
  } catch (err) {
    console.error(err);
    setStatus(`Server save failed: ${err?.message || err}. Is the backend running?`, 'error');
  }
}

function handleResetProject() {
  stopPlayback();
  resetResults();
  clearStageRigs();
  selectedFile = null;
  videoInput.value = '';
  photoInput.value = '';
  if (pinner) { pinner.destroy(); pinner = null; }
  pinnerHost.innerHTML = '<div class="pinner-placeholder">Photo preview will appear here.</div>';
  if (photoObjectUrl) { URL.revokeObjectURL(photoObjectUrl); photoObjectUrl = null; }
  motionRecord = null;
  extraction = null;
  trimRange = { start: 0, end: 0 };
  timeline?.setDuration(0);
  timeline?.setRange({ start: 0, end: 0 });
  mirrorMotion = false;
  if (mirrorMotionToggle) mirrorMotionToggle.checked = false;
  setStatus('Project reset.', 'info');
  setPinnerStatus('Upload a photo to place joint pins.');
  setStageStatus('Build a rig to preview animation.');
  updatePlayControls();
}

async function applyProjectData(data) {
  if (data?.type !== 'dance-motion-project') throw new Error('Not a project file.');
  if (data.motion) {
    const motionFile = new File([JSON.stringify(data.motion)], 'project.motion.json', { type: 'application/json' });
    await handleImportMotion(motionFile);
  }
  if (data.trimRange) {
    trimRange = data.trimRange;
    timeline?.setRange(trimRange);
  }
  if (typeof data.mirrorMotion === 'boolean') {
    mirrorMotion = data.mirrorMotion;
    if (mirrorMotionToggle) mirrorMotionToggle.checked = mirrorMotion;
  }
  if (data.aspect && aspectSelect) {
    aspectSelect.value = data.aspect;
    const s = await ensureStage();
    s.setAspect(data.aspect);
    if (watermark) watermark.layout(s.size.w, s.size.h);
    fitBackgroundImage();
    layoutRigsOnStage();
  }
  if (data.pins && pinner) {
    pinner.setPins(data.pins);
  }
}

async function handleLoadProject(file) {
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    await applyProjectData(data);
    setStatus('Project loaded.', 'ready');
  } catch (err) {
    console.error(err);
    setStatus(`Project load failed: ${err?.message || err}`, 'error');
  }
}

async function handleLoadProjectFromServer() {
  try {
    setStatus('Loading project from server...', 'loading');
    const data = await loadProjectFromServer('project.json');
    await applyProjectData(data);
    setStatus('Project loaded from server.', 'ready');
  } catch (err) {
    console.error(err);
    setStatus(`Server load failed: ${err?.message || err}. Is the backend running?`, 'error');
  }
}

async function handleImportMotion(file) {
  if (!file) return;
  try {
    stopPlayback();
    const text = await file.text();
    const data = JSON.parse(text);
    const frames = Array.isArray(data?.frames) ? data.frames : null;
    if (!frames || frames.length === 0) {
      throw new Error('Invalid motion JSON: missing frames[].');
    }

    // Normalize frames (support both extraction and motion record shapes).
    const normalized = frames.map((f, i) => ({
      index: i,
      t: Number(f.t) || 0,
      landmarks: Array.isArray(f.landmarks) ? f.landmarks.map((p) => ({
        x: p.x, y: p.y, z: p.z ?? 0,
        visibility: p.visibility ?? p.v ?? 1,
      })) : [],
      worldLandmarks: Array.isArray(f.worldLandmarks) ? f.worldLandmarks : [],
    }));

    const duration = Number(data?.meta?.duration) || normalized[normalized.length - 1]?.t || 0;
    const fps = Number(data?.meta?.fps) || 30;
    extraction = {
      version: 1,
      type: 'pose-extraction',
      meta: {
        duration,
        fps,
        frameCount: normalized.length,
        width: Number(data?.meta?.width) || 0,
        height: Number(data?.meta?.height) || 0,
        smoothed: true,
        source: file.name,
      },
      frames: normalized,
    };
    const baseAngles = normalized.map((f, i) => frames[i]?.angles || computePoseAngles(f.landmarks || []));
    motionAngles = interpolateMotionFrames(normalized.map((f, i) => ({ t: f.t, angles: baseAngles[i] }))).map((f) => f.angles);

    motionRecord = data?.type === 'dance-motion-record' ? data : buildMotionRecord({
      frames: normalized,
      fps,
      duration,
      width: extraction.meta.width,
      height: extraction.meta.height,
      includeLandmarks: true,
    });
    motionRecord.frames = (motionRecord.frames || []).map((f, i) => ({ ...f, angles: motionAngles[i] || f.angles || null }));

    statFrames.textContent = String(extraction.meta.frameCount);
    statFps.textContent = String(extraction.meta.fps);
    statDuration.textContent = `${duration.toFixed(2)}s`;
    frameScrub.max = String(Math.max(0, normalized.length - 1));
    frameScrub.disabled = normalized.length === 0;
    downloadBtn.disabled = normalized.length === 0;
    trimRange = { start: 0, end: duration };
    timeline?.setDuration(duration);
    timeline?.setRange(trimRange);
    playbackOffset = 0;
    showFrame(0);
    setStatus(`Imported motion: ${file.name} (${normalized.length} frames).`, 'ready');
    updatePlayControls();
  } catch (err) {
    console.error(err);
    setStatus(`Motion import failed: ${err?.message || err}`, 'error');
  }
}

// --- Character rigging ---

async function handlePhotoSelected(file) {
  if (!file) return;

  if (photoObjectUrl) {
    URL.revokeObjectURL(photoObjectUrl);
    photoObjectUrl = null;
  }
  photoObjectUrl = URL.createObjectURL(file);

  if (pinner) {
    pinner.destroy();
    pinner = null;
  }

  pinnerHost.innerHTML = '';
  pinner = createJointPinner({
    container: pinnerHost,
    imageUrl: photoObjectUrl,
    onChange: () => {
      setPinnerStatus('Pins updated. Click "Build rig" or "Add dancer to stage".', 'info');
    },
  });

  autoPinBtn.disabled = false;
  resetPinsBtn.disabled = false;
  removeBgBtn.disabled = false;
  buildRigBtn.disabled = false;
  addDancerBtn.disabled = false;
  setPinnerStatus('Drag pins onto the character joints, or use Auto-detect pins. Tip: remove background before building rig to avoid warping the background.', 'ready');
}

async function ensureStage() {
  if (stage) return stage;
  stage = await createStage({ container: stageHost, aspect: '9:16', background: '#111318' });
  dancerManager = createMultiDancer({ world: stage.world });
  watermark = createWatermarkOverlay({ text: 'Dance Motion Studio', visible: true });
  stage.app.stage.addChild(watermark.container);
  watermark.layout(stage.size.w, stage.size.h);

  // Simple drag-to-position for rigs on the stage.
  let dragging = null;
  const canvas = stage.app.canvas;
  const toWorld = (e) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * stage.size.w,
      y: ((e.clientY - rect.top) / rect.height) * stage.size.h,
    };
  };
  const pickRig = (p) => {
    let best = null;
    let bestDist = Infinity;
    for (const r of rigs) {
      const b = r.container.getBounds();
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      const d = Math.hypot(p.x - cx, p.y - cy);
      if (d < bestDist) { bestDist = d; best = r; }
    }
    return best;
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (!rigs.length) return;
    const p = toWorld(e);
    const target = pickRig(p) || rigs[rigs.length - 1];
    selectedRig = target;
    if (dancerScaleInput) {
      const base = target.baseScale || target.container.scale.x || 1;
      const pct = Math.round(((target.container.scale.x || base) / base) * 100);
      dancerScaleInput.value = String(Math.max(50, Math.min(150, pct)));
    }
    updatePlayControls();
    dragging = { target, offsetX: p.x - target.container.x, offsetY: p.y - target.container.y, id: e.pointerId };
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging || dragging.id !== e.pointerId) return;
    const p = toWorld(e);
    dragging.target.container.x = p.x - dragging.offsetX;
    dragging.target.container.y = p.y - dragging.offsetY;
  });
  const endDrag = (e) => {
    if (!dragging || (e && dragging.id !== e.pointerId)) return;
    dragging = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  return stage;
}

async function handleAutoPin() {
  if (!photoObjectUrl || !pinner) return;
  try {
    autoPinBtn.disabled = true;
    setPinnerStatus('Detecting pose on photo...', 'loading');
    const { pins, confidence } = await autoDetectPins(photoObjectUrl);
    pinner.setPins(pins);
    setPinnerStatus(`Auto-detected pins (${Math.round(confidence * 100)}% coverage). Adjust if needed, then build/add dancer.`, 'ready');
  } catch (err) {
    console.error(err);
    setPinnerStatus(`Auto-pin failed: ${err?.message || err}`, 'error');
  } finally {
    autoPinBtn.disabled = !photoObjectUrl;
  }
}

async function handleRemoveBackground() {
  if (!photoObjectUrl) return;
  try {
    removeBgBtn.disabled = true;
    setPinnerStatus('Removing background (local segmentation)...', 'loading');
    const result = await removeBackground(photoObjectUrl, {
      onProgress: (msg) => setPinnerStatus(msg, 'loading'),
    });

    // Replace photo with transparent PNG.
    if (photoObjectUrl) URL.revokeObjectURL(photoObjectUrl);
    photoObjectUrl = result.objectUrl;
    if (pinner) pinner.setImage(photoObjectUrl);
    setPinnerStatus('Background removed. Adjust pins if needed, then build/add dancer.', 'ready');
  } catch (err) {
    console.error(err);
    setPinnerStatus(`Background removal failed: ${err?.message || err}`, 'error');
  } finally {
    removeBgBtn.disabled = !photoObjectUrl;
  }
}

function clearStageRigs() {
  if (dancerManager) {
    dancerManager.clear();
  } else {
    for (const r of rigs) { try { r.destroy(); } catch {} }
  }
  rigs = dancerManager ? dancerManager.getDancers() : [];
  rig = null;
  selectedRig = null;
  // Also remove any stray rig containers except bg layer/sprite.
  if (stage) {
    const keep = new Set([stage.world.children[0], bgSprite].filter(Boolean));
    for (const child of [...stage.world.children]) {
      if (!keep.has(child)) {
        try { stage.world.removeChild(child); } catch {}
      }
    }
  }
  updatePlayControls();
}

function layoutRigsOnStage() {
  if (!stage || rigs.length === 0) return;
  const stageSize = stage.size;
  const pad = 80;
  const slotW = (stageSize.w - pad * 2) / rigs.length;
  const availH = stageSize.h - pad * 2;

  rigs.forEach((r, i) => {
    const container = r.container;
    container.position.set(0, 0);
    container.scale.set(1);
    const local = container.getLocalBounds();
    const bw = Math.max(1, local.width);
    const bh = Math.max(1, local.height);
    const scale = Math.min((slotW * 0.9) / bw, availH / bh);
    container.scale.set(scale);
    r.baseScale = scale;
    const b = container.getBounds();
    const targetCx = pad + slotW * i + slotW / 2;
    const targetCy = stageSize.h / 2;
    container.x += targetCx - (b.x + b.width / 2);
    container.y += targetCy - (b.y + b.height / 2);
  });
}

async function buildRigFromCurrentPhoto({ replace = false } = {}) {
  if (!pinner || !photoObjectUrl) return;
  const s = await ensureStage();

  if (replace) {
    clearStageRigs();
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = photoObjectUrl;
  await img.decode();
  const texture = Texture.from(img);
  const pins = pinner.getPins();
  const newRig = createMeshRig({ texture, pins, options: { showDebug: debugRig } });
  if (dancerManager) dancerManager.addDancer(newRig);
  else { s.world.addChild(newRig.container); rigs.push(newRig); }
  rigs = dancerManager ? dancerManager.getDancers() : rigs;
  rig = newRig;
  selectedRig = newRig;

  layoutRigsOnStage();

  // Apply current frame if available.
  if (extraction?.frames?.length) {
    const idx = Number(frameScrub.value) || 0;
    const frame = extraction.frames[idx];
    if (frame) {
      const angles = getFrameAngles(frame, idx);
      for (const r of rigs) r.applyPose(angles);
    }
  }

  updatePlayControls();
  return newRig;
}

async function handleBuildRig() {
  if (!pinner || !photoObjectUrl) return;
  try {
    buildRigBtn.disabled = true;
    addDancerBtn.disabled = true;
    setStageStatus('Building rig...', 'loading');
    await buildRigFromCurrentPhoto({ replace: true });
    setStageStatus('Rig built. Scrub frames or press Play to animate.', 'ready');
  } catch (err) {
    console.error(err);
    setStageStatus(`Failed to build rig: ${err?.message || err}`, 'error');
  } finally {
    buildRigBtn.disabled = !pinner;
    addDancerBtn.disabled = !pinner;
  }
}

async function handleAddDancer() {
  if (!pinner || !photoObjectUrl) return;
  try {
    addDancerBtn.disabled = true;
    buildRigBtn.disabled = true;
    setStageStatus('Adding dancer...', 'loading');
    await buildRigFromCurrentPhoto({ replace: false });
    setStageStatus(`Added dancer (${rigs.length} on stage). All dancers share the same motion.`, 'ready');
  } catch (err) {
    console.error(err);
    setStageStatus(`Failed to add dancer: ${err?.message || err}`, 'error');
  } finally {
    addDancerBtn.disabled = !pinner;
    buildRigBtn.disabled = !pinner;
  }
}

function handleClearStage() {
  stopPlayback();
  clearStageRigs();
  setStageStatus('Stage cleared.', 'info');
}

async function runExport({ preset, range }) {
  if (!stage || !extraction?.frames?.length || rigs.length === 0 || isExporting) return;
  let wasVideoPlaying = false;
  let stopAudio = null;
  try {
    isExporting = true;
    stopPlayback();
    updatePlayControls();

    const trim = range || getTrimRange();
    const startSec = Math.max(0, trim.start ?? 0);
    const endSec = Math.max(startSec + 0.1, trim.end ?? (extraction.meta.duration || 0));
    const durationMs = Math.max(500, (endSec - startSec) * 1000);

    // Apply aspect preset.
    if (preset?.aspect && stage.setAspect) {
      stage.setAspect(preset.aspect);
      if (aspectSelect) aspectSelect.value = preset.aspect;
      if (watermark) watermark.layout(stage.size.w, stage.size.h);
      layoutRigsOnStage();
    }

    setStageStatus(`Exporting ${preset?.label || 'video'} (${(durationMs/1000).toFixed(2)}s)...`, 'loading');

    // Best-effort audio sync: play source video from trim start during recording.
    try {
      videoEl.muted = true; // keep silent locally; captureStream can still provide audio track
      videoEl.currentTime = startSec;
      await new Promise((resolve) => {
        const done = () => resolve();
        videoEl.addEventListener('seeked', done, { once: true });
        setTimeout(done, 300);
      });
      await videoEl.play();
      wasVideoPlaying = true;
    } catch {
      // Audio capture may still work in some browsers; continue without synced playback.
    }

    // Prefer decoded audio from source file for export; fall back to captureStream.
    let audioStream = null;
    if (selectedFile) {
      try {
        const audio = await extractAudioFromVideo(selectedFile);
        if (audio?.audioBuffer) {
          const out = audioBufferToStream(audio.audioBuffer, { startOffset: startSec });
          audioStream = out.stream;
          stopAudio = out.stop;
        }
      } catch {
        // fallback below
      }
    }

    // Start recording.
    const recordPromise = exportVideo({
      canvas: stage.app.canvas,
      fps: preset?.fps || extraction.meta.fps || 30,
      durationMs,
      audioSourceVideo: audioStream ? null : videoEl,
      audioStream,
      mimeType: 'auto',
      onProgress: (p) => {
        if (p.phase === 'recording') setStageStatus(`Recording ${(durationMs/1000).toFixed(1)}s (${preset?.label || 'custom'})...`, 'loading');
        if (p.phase === 'stopping') setStageStatus('Finalizing export...', 'loading');
      },
    });

    // Drive animation over trim range.
    const wallStart = performance.now();
    await new Promise((resolve) => {
      function tick() {
        const elapsed = performance.now() - wallStart;
        const tSec = startSec + Math.min(durationMs, elapsed) / 1000;
        const fps = extraction.meta.fps || 30;
        const idx = Math.min(extraction.frames.length - 1, Math.max(0, Math.round(tSec * fps)));
        const frame = extraction.frames[idx];
        if (frame) {
          const angles = getFrameAngles(frame, idx);
          for (const r of rigs) r.applyPose(angles);
        }
        if (elapsed >= durationMs) return resolve();
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });

    const result = await recordPromise;
    const name = (selectedFile?.name || 'dance-motion').replace(/\.[^.]+$/, '');
    const presetTag = preset?.id ? `-${preset.id}` : '';
    let outBlob = result.blob;
    let ext = result.extension;
    let note = '';
    // Optional backend ffmpeg transcode for better MP4 compatibility.
    if (ext !== 'mp4') {
      try {
        setStageStatus('Transcoding export to MP4 on backend...', 'loading');
        outBlob = await transcodeExportToMp4(result.blob);
        ext = 'mp4';
        note = ' (transcoded via backend ffmpeg)';
      } catch {
        // Keep original recording.
      }
    }
    downloadBlob(outBlob, `${name}${presetTag}.${ext}`);
    setStageStatus(`Exported ${(outBlob.size / (1024*1024)).toFixed(2)} MB (${ext}, ${preset?.label || 'custom'})${note}.`, 'ready');
  } catch (err) {
    console.error(err);
    setStageStatus(`Export failed: ${err?.message || err}`, 'error');
  } finally {
    if (wasVideoPlaying) {
      try { videoEl.pause(); } catch { /* ignore */ }
    }
    if (typeof stopAudio === 'function') {
      try { await stopAudio(); } catch {}
    }
    isExporting = false;
    updatePlayControls();
  }
}

function handleExport() {
  if (!stage || !extraction?.frames?.length || rigs.length === 0 || isExporting) return;
  openExportModal({
    range: getTrimRange(),
    onExport: ({ preset, range }) => {
      runExport({ preset, range });
    },
  });
}

function fitRigToStage() {
  if (!rig || !stage) return;
  const container = rig.container;
  container.position.set(0, 0);
  container.scale.set(1);

  const local = container.getLocalBounds();
  const stageSize = stage.size;
  const pad = 120;
  const availW = stageSize.w - pad * 2;
  const availH = stageSize.h - pad * 2;
  const bw = Math.max(1, local.width);
  const bh = Math.max(1, local.height);
  const scale = Math.min(availW / bw, availH / bh);
  container.scale.set(scale);

  // Center using world bounds after scaling.
  const b = container.getBounds();
  const targetCx = stageSize.w / 2;
  const targetCy = stageSize.h / 2;
  const currentCx = b.x + b.width / 2;
  const currentCy = b.y + b.height / 2;
  container.x += targetCx - currentCx;
  container.y += targetCy - currentCy;
}

function updatePlayControls() {
  const hasMotion = !!(extraction && extraction.frames && extraction.frames.length > 0);
  const hasRig = rigs.length > 0;
  playBtn.disabled = !(hasMotion && hasRig) || isPlaying || isExporting;
  pauseBtn.disabled = !isPlaying || isExporting;
  clearStageBtn.disabled = rigs.length === 0 || isExporting;
  resetLayoutBtn.disabled = rigs.length === 0 || isExporting;
  removeDancerBtn.disabled = !selectedRig || isExporting;
  flipDancerBtn.disabled = !selectedRig || isExporting;
  screenshotBtn.disabled = !hasRig || isExporting;
  exportBtn.disabled = !(hasMotion && hasRig) || isExporting;
}

function stopPlayback() {
  if (playbackRaf) {
    cancelAnimationFrame(playbackRaf);
    playbackRaf = null;
  }
  isPlaying = false;
  updatePlayControls();
}

function getPlaybackTimeMs() {
  const speed = Number(speedSelect.value) || 1;
  const now = performance.now();
  return playbackOffset + (now - playbackStart) * speed;
}

function playbackTick() {
  if (!isPlaying || !extraction?.frames?.length || rigs.length === 0) return;

  const range = getTrimRange();
  const startMs = range.start * 1000;
  const endMs = range.end * 1000;
  const loopMs = Math.max(100, endMs - startMs);
  let tMs = getPlaybackTimeMs();
  // Loop within trim range.
  if (tMs < startMs) tMs = startMs;
  if (tMs >= endMs) {
    tMs = startMs + ((tMs - startMs) % loopMs);
  }

  const fps = extraction.meta.fps || 30;
  const idx = Math.min(extraction.frames.length - 1, Math.max(0, Math.round((tMs / 1000) * fps)));
  const frame = extraction.frames[idx];
  if (frame) {
    const angles = getFrameAngles(frame, idx);
    for (const r of rigs) r.applyPose(angles);
    frameScrub.value = String(idx);
    drawPoseFrame(frame);
    anglesReadout.textContent = JSON.stringify({
      frame: idx,
      timeSeconds: Number(frame.t.toFixed(3)),
      landmarkCount: (frame.landmarks || []).length,
      angles,
    }, null, 2);
  }

  playbackRaf = requestAnimationFrame(playbackTick);
}

function handlePlay() {
  if (!extraction?.frames?.length || rigs.length === 0) return;
  if (isPlaying) return;
  const range = getTrimRange();
  const startMs = range.start * 1000;
  const endMs = range.end * 1000;
  if (playbackOffset < startMs || playbackOffset >= endMs) playbackOffset = startMs;
  isPlaying = true;
  playbackStart = performance.now();
  updatePlayControls();
  setStageStatus(`Playing trim ${range.start.toFixed(2)}s–${range.end.toFixed(2)}s...`, 'ready');
  playbackTick();
}

function handlePause() {
  if (!isPlaying) return;
  playbackOffset = getPlaybackTimeMs();
  stopPlayback();
  setStageStatus('Paused.', 'info');
}

// --- Wire events ---
initUploadPanel({
  videoInput,
  photoInput,
  onVideoSelected: (file) => {
    handleVideoSelected(file).catch((err) => {
      console.error(err);
      setStatus(`Could not load video: ${err?.message || err}`, 'error');
    });
  },
  onPhotosSelected: (files) => {
    const file = files?.[0] || null;
    handlePhotoSelected(file).catch((err) => {
      console.error(err);
      setPinnerStatus(`Could not load photo: ${err?.message || err}`, 'error');
    });
  },
});

wireDropZone(document.querySelector('.video-wrap'), (file) => {
  if (file?.type?.startsWith('video/')) handleVideoSelected(file);
});
wireDropZone(pinnerHost, (file) => {
  if (file?.type?.startsWith('image/')) handlePhotoSelected(file);
});

extractBtn.addEventListener('click', () => { handleExtract(); });
stopBtn.addEventListener('click', handleStop);
downloadBtn.addEventListener('click', handleDownload);
importMotionBtn.addEventListener('click', () => motionImportInput.click());
motionImportInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0] || null;
  handleImportMotion(file);
  motionImportInput.value = '';
});
saveProjectBtn.addEventListener('click', handleSaveProject);
loadProjectBtn.addEventListener('click', () => projectImportInput.click());
projectImportInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0] || null;
  handleLoadProject(file);
  projectImportInput.value = '';
});
saveServerBtn.addEventListener('click', () => { handleSaveProjectToServer(); });
loadServerBtn.addEventListener('click', () => { handleLoadProjectFromServer(); });
resetProjectBtn.addEventListener('click', handleResetProject);
for (const el of [cropEnable, cropX, cropW]) {
  el?.addEventListener('input', updateCropBox);
  el?.addEventListener('change', updateCropBox);
}
mirrorMotionToggle.addEventListener('change', () => {
  mirrorMotion = !!mirrorMotionToggle.checked;
  // Refresh current frame/rig pose.
  if (extraction?.frames?.length) {
    const idx = Number(frameScrub.value) || 0;
    showFrame(idx);
  }
});

window.addEventListener('resize', () => {
  syncOverlaySize();
  if (extraction?.frames?.length) {
    const idx = Number(frameScrub.value) || 0;
    const frame = extraction.frames[idx];
    if (frame) drawPoseFrame(frame);
  }
});

window.addEventListener('keydown', (e) => {
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (isPlaying) handlePause();
    else handlePlay();
  }
});

frameScrub.addEventListener('input', (e) => {
  const idx = Number(e.target.value);
  // When scrubbing manually, pause and sync offset.
  if (isPlaying) {
    playbackOffset = getPlaybackTimeMs();
    stopPlayback();
  }
  const frame = extraction?.frames?.[idx];
  if (frame) playbackOffset = frame.t * 1000;
  showFrame(idx);
});

videoEl.addEventListener('loadedmetadata', syncOverlaySize);
videoEl.addEventListener('resize', syncOverlaySize);

// photo input wired via initUploadPanel()

autoPinBtn.addEventListener('click', () => { handleAutoPin(); });
resetPinsBtn.addEventListener('click', () => {
  if (pinner) {
    pinner.resetPins();
    setPinnerStatus('Pins reset to defaults. Adjust and rebuild rig.', 'info');
  }
});

removeBgBtn.addEventListener('click', () => { handleRemoveBackground(); });
buildRigBtn.addEventListener('click', () => { handleBuildRig(); });
addDancerBtn.addEventListener('click', () => { handleAddDancer(); });
clearStageBtn.addEventListener('click', handleClearStage);
resetLayoutBtn.addEventListener('click', () => { layoutRigsOnStage(); setStageStatus('Stage layout reset.', 'info'); });
removeDancerBtn.addEventListener('click', () => {
  if (!selectedRig) return;
  if (dancerManager) dancerManager.removeDancer(selectedRig);
  else {
    const idx = rigs.indexOf(selectedRig);
    if (idx >= 0) { try { selectedRig.destroy(); } catch {} rigs.splice(idx, 1); }
  }
  rigs = dancerManager ? dancerManager.getDancers() : rigs;
  selectedRig = rigs[rigs.length - 1] || null;
  rig = selectedRig;
  updatePlayControls();
  setStageStatus(`Removed dancer. ${rigs.length} remaining.`, 'info');
});

flipDancerBtn.addEventListener('click', () => {
  if (!selectedRig) return;
  const b = selectedRig.container.getBounds();
  const cx = b.x + b.width / 2;
  selectedRig.container.scale.x *= -1;
  const b2 = selectedRig.container.getBounds();
  const cx2 = b2.x + b2.width / 2;
  selectedRig.container.x += cx - cx2;
});
dancerScaleInput.addEventListener('input', () => {
  if (!selectedRig) return;
  const base = selectedRig.baseScale || Math.abs(selectedRig.container.scale.x) || 1;
  const factor = base * (Number(dancerScaleInput.value) / 100);
  const sign = selectedRig.container.scale.x < 0 ? -1 : 1;
  const b = selectedRig.container.getBounds();
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  selectedRig.container.scale.set(Math.max(0.05, factor) * sign, Math.max(0.05, factor));
  const b2 = selectedRig.container.getBounds();
  const cx2 = b2.x + b2.width / 2;
  const cy2 = b2.y + b2.height / 2;
  selectedRig.container.x += cx - cx2;
  selectedRig.container.y += cy - cy2;
});

bgColorInput.addEventListener('input', async () => {
  const s = await ensureStage();
  s.setBackground(bgColorInput.value);
});

debugRigToggle.addEventListener('change', () => {
  debugRig = !!debugRigToggle.checked;
  for (const r of rigs) r.setDebug?.(debugRig);
});

function fitBackgroundImage() {
  if (!bgSprite || !stage || !bgImageTexture) return;
  const ss = stage.size;
  const texW = bgImageTexture.width || 1;
  const texH = bgImageTexture.height || 1;
  const scale = Math.max(ss.w / texW, ss.h / texH);
  bgSprite.scale.set(scale);
  bgSprite.x = (ss.w - texW * scale) / 2;
  bgSprite.y = (ss.h - texH * scale) / 2;
}

bgImageInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const s = await ensureStage();
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    const texture = Texture.from(img);
    bgImageTexture = texture;
    if (bgSprite) {
      try { s.world.removeChild(bgSprite); bgSprite.destroy(); } catch {}
      bgSprite = null;
    }
    bgSprite = new Sprite(texture);
    bgSprite.label = 'bg-image';
    s.world.addChildAt(bgSprite, 1);
    fitBackgroundImage();
    setStageStatus('Background image applied.', 'ready');
  } finally {
    // keep url for texture
  }
});

screenshotBtn.addEventListener('click', async () => {
  if (!stage) return;
  stage.app.renderer.render(stage.app.stage);
  const canvas = stage.app.canvas;
  canvas.toBlob((blob) => {
    if (!blob) return;
    downloadBlob(blob, `dance-frame-${Date.now()}.png`);
  }, 'image/png');
});
exportBtn.addEventListener('click', () => { handleExport(); });
playBtn.addEventListener('click', handlePlay);
pauseBtn.addEventListener('click', handlePause);

speedSelect.addEventListener('change', () => {
  if (isPlaying) {
    // Rebase offset at new speed.
    playbackOffset = getPlaybackTimeMs();
    playbackStart = performance.now();
  }
});

aspectSelect.addEventListener('change', async () => {
  const aspect = aspectSelect.value;
  const s = await ensureStage();
  s.setAspect(aspect);
  if (watermark) watermark.layout(s.size.w, s.size.h);
  fitBackgroundImage();
  layoutRigsOnStage();
});

function getTrimRange() {
  const dur = extraction?.meta?.duration || 0;
  const start = Math.max(0, Math.min(trimRange.start || 0, dur));
  const endRaw = trimRange.end || dur;
  const end = Math.max(start + 0.1, Math.min(endRaw, dur || endRaw));
  return { start, end, duration: dur };
}

// Init
timeline = initTimelineControls({
  container: timelineHost,
  duration: 0,
  minGap: 0.5,
  onChange: (range) => {
    trimRange = { start: range.start, end: range.end };
    // When paused, keep preview inside range.
    if (!isPlaying) playbackOffset = trimRange.start * 1000;
  },
});

setStatus('Load a dance video to begin.');
setEngineStatus('Model loads on first extraction (CDN).', 'info');
setProgress(0);
setPinnerStatus('Upload a photo to place joint pins.');
setStageStatus('Build a rig to preview animation.');
updatePlayControls();
