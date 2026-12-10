/**
 * autoPin.js
 * Auto-detect character joint pins from a photo using MediaPipe Pose Landmarker (IMAGE mode).
 */

import { PoseLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

const DEFAULT_WASM_ROOT =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';
const DEFAULT_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

let landmarkerPromise = null;

async function getLandmarker() {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(DEFAULT_WASM_ROOT);
      return await PoseLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: DEFAULT_MODEL_URL, delegate: 'GPU' },
        runningMode: 'IMAGE',
        numPoses: 1,
        minPoseDetectionConfidence: 0.4,
        minPosePresenceConfidence: 0.4,
        minTrackingConfidence: 0.4,
      });
    })().catch((err) => {
      landmarkerPromise = null;
      throw err;
    });
  }
  return landmarkerPromise;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for auto-pin'));
    img.src = src;
  });
}

function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function pt(lm) { return lm ? { x: clamp01(lm.x), y: clamp01(lm.y), v: lm.visibility ?? 1 } : null; }
function mid(a, b) {
  if (!a || !b) return a || b || null;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.min(a.v, b.v) };
}

/**
 * Detect pins from a photo.
 * @param {string|HTMLImageElement} imageSource - URL or image element.
 * @returns {Promise<{pins: Record<string,{x:number,y:number}>, confidence:number}>}
 */
export async function autoDetectPins(imageSource) {
  const img = typeof imageSource === 'string' ? await loadImage(imageSource) : imageSource;
  const landmarker = await getLandmarker();
  const result = landmarker.detect(img);
  const lm = result?.landmarks?.[0];
  if (!lm || lm.length < 33) {
    throw new Error('No person detected in the photo. Try a clearer front-facing photo, or place pins manually.');
  }

  const nose = pt(lm[0]);
  const lShoulder = pt(lm[11]);
  const rShoulder = pt(lm[12]);
  const lElbow = pt(lm[13]);
  const rElbow = pt(lm[14]);
  const lWrist = pt(lm[15]);
  const rWrist = pt(lm[16]);
  const lHip = pt(lm[23]);
  const rHip = pt(lm[24]);
  const lKnee = pt(lm[25]);
  const rKnee = pt(lm[26]);
  const lAnkle = pt(lm[27]);
  const rAnkle = pt(lm[28]);

  const shoulderMid = mid(lShoulder, rShoulder);
  const hipMid = mid(lHip, rHip);
  const neck = shoulderMid && nose ? { x: shoulderMid.x, y: (shoulderMid.y * 0.7 + nose.y * 0.3), v: shoulderMid.v } : shoulderMid;
  const head = nose ? { x: nose.x, y: Math.max(0, nose.y - (neck ? (neck.y - nose.y) * 0.6 : 0.08)), v: nose.v } : null;

  const pins = {};
  const set = (name, p) => { if (p) pins[name] = { x: clamp01(p.x), y: clamp01(p.y) }; };

  set('head', head || nose);
  set('neck', neck);
  set('left_shoulder', lShoulder);
  set('right_shoulder', rShoulder);
  set('left_elbow', lElbow);
  set('right_elbow', rElbow);
  set('left_wrist', lWrist);
  set('right_wrist', rWrist);
  set('hip_center', hipMid);
  set('left_hip', lHip);
  set('right_hip', rHip);
  set('left_knee', lKnee);
  set('right_knee', rKnee);
  set('left_ankle', lAnkle);
  set('right_ankle', rAnkle);

  const vals = Object.values(pins);
  const confidence = vals.length / 15;
  return { pins, confidence };
}
