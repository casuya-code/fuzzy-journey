/**
 * retargetMath.js
 *
 * Converts MediaPipe Pose landmarks (33 points) into size-invariant joint angles
 * that can be retargeted onto any character rig.
 *
 * MediaPipe landmark indices used:
 *   11 left_shoulder, 12 right_shoulder
 *   13 left_elbow,    14 right_elbow
 *   15 left_wrist,    16 right_wrist
 *   23 left_hip,      24 right_hip
 *   25 left_knee,     26 right_knee
 *   27 left_ankle,    28 right_ankle
 *   0  nose (for head direction)
 *
 * Coordinate note: MediaPipe image landmarks use normalized image coords
 * (x right, y down, z depth toward camera). Angles are computed in 2D (x,y)
 * which works well for front-facing dance videos.
 */

export const LM = Object.freeze({
  NOSE: 0,
  LEFT_EYE_INNER: 1,
  LEFT_EYE: 2,
  LEFT_EYE_OUTER: 3,
  RIGHT_EYE_INNER: 4,
  RIGHT_EYE: 5,
  RIGHT_EYE_OUTER: 6,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  MOUTH_LEFT: 9,
  MOUTH_RIGHT: 10,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_PINKY: 17,
  RIGHT_PINKY: 18,
  LEFT_INDEX: 19,
  RIGHT_INDEX: 20,
  LEFT_THUMB: 21,
  RIGHT_THUMB: 22,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
  LEFT_HEEL: 29,
  RIGHT_HEEL: 30,
  LEFT_FOOT_INDEX: 31,
  RIGHT_FOOT_INDEX: 32,
});

/** Names for the 33 MediaPipe pose landmarks (index-aligned). */
export const POSE_LANDMARK_NAMES = Object.freeze([
  'nose',
  'left_eye_inner', 'left_eye', 'left_eye_outer',
  'right_eye_inner', 'right_eye', 'right_eye_outer',
  'left_ear', 'right_ear',
  'mouth_left', 'mouth_right',
  'left_shoulder', 'right_shoulder',
  'left_elbow', 'right_elbow',
  'left_wrist', 'right_wrist',
  'left_pinky', 'right_pinky',
  'left_index', 'right_index',
  'left_thumb', 'right_thumb',
  'left_hip', 'right_hip',
  'left_knee', 'right_knee',
  'left_ankle', 'right_ankle',
  'left_heel', 'right_heel',
  'left_foot_index', 'right_foot_index',
]);

const DEG = 180 / Math.PI;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * @typedef {{x:number,y:number,z?:number,visibility?:number}} Point
 */

function getPoint(landmarks, index) {
  const p = landmarks?.[index];
  if (!p) return null;
  if (typeof p.visibility === 'number' && p.visibility < 0.15) return null;
  return p;
}

function midPoint(a, b) {
  if (!a || !b) return null;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z ?? 0) + (b.z ?? 0)) / 2 };
}

function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y };
}

function len(v) {
  return Math.hypot(v.x, v.y);
}

function normalize(v) {
  const l = len(v);
  if (l < 1e-8) return { x: 0, y: 0 };
  return { x: v.x / l, y: v.y / l };
}

/**
 * Angle of vector (a -> b) in degrees, measured from the +X axis.
 * Screen coords: +X right, +Y down.
 */
function segmentAngleDeg(a, b) {
  if (!a || !b) return null;
  const v = sub(b, a);
  if (len(v) < 1e-8) return null;
  return Math.atan2(v.y, v.x) * DEG;
}

/**
 * Signed angle at point B between BA and BC, in degrees.
 * Returns the smaller turn from BA to BC in [-180, 180].
 */
function jointAngleDeg(a, b, c) {
  if (!a || !b || !c) return null;
  const ba = sub(a, b);
  const bc = sub(c, b);
  if (len(ba) < 1e-8 || len(bc) < 1e-8) return null;
  const dot = ba.x * bc.x + ba.y * bc.y;
  const cross = ba.x * bc.y - ba.y * bc.x;
  return Math.atan2(cross, dot) * DEG;
}

/**
 * Unsigned bend angle at joint B (0 = fully folded, 180 = straight).
 */
function bendAngleDeg(a, b, c) {
  const signed = jointAngleDeg(a, b, c);
  if (signed === null) return null;
  return Math.abs(signed);
}

/**
 * Angle of a limb segment relative to a reference axis direction (in degrees).
 * Useful for retargeting: "how far does this limb rotate from the torso?"
 */
function relativeAngleDeg(segmentDeg, referenceDeg) {
  if (segmentDeg === null || referenceDeg === null) return null;
  let diff = segmentDeg - referenceDeg;
  // Wrap to [-180, 180]
  while (diff > 180) diff -= 360;
  while (diff < -180) diff += 360;
  return diff;
}

/**
 * Compute a confidence score for a group of landmark indices.
 * @param {Array<Point>} landmarks
 * @param {number[]} indices
 * @returns {number} 0..1
 */
function confidence(landmarks, indices) {
  let sum = 0;
  let count = 0;
  for (const i of indices) {
    const p = landmarks?.[i];
    if (!p) continue;
    const v = typeof p.visibility === 'number' ? p.visibility : 1;
    sum += clamp(v, 0, 1);
    count++;
  }
  return count === 0 ? 0 : sum / count;
}

/**
 * Extract the core body points from landmarks.
 * @param {Array<Point>} landmarks
 */
export function extractBodyPoints(landmarks) {
  const leftShoulder = getPoint(landmarks, LM.LEFT_SHOULDER);
  const rightShoulder = getPoint(landmarks, LM.RIGHT_SHOULDER);
  const leftElbow = getPoint(landmarks, LM.LEFT_ELBOW);
  const rightElbow = getPoint(landmarks, LM.RIGHT_ELBOW);
  const leftWrist = getPoint(landmarks, LM.LEFT_WRIST);
  const rightWrist = getPoint(landmarks, LM.RIGHT_WRIST);
  const leftHip = getPoint(landmarks, LM.LEFT_HIP);
  const rightHip = getPoint(landmarks, LM.RIGHT_HIP);
  const leftKnee = getPoint(landmarks, LM.LEFT_KNEE);
  const rightKnee = getPoint(landmarks, LM.RIGHT_KNEE);
  const leftAnkle = getPoint(landmarks, LM.LEFT_ANKLE);
  const rightAnkle = getPoint(landmarks, LM.RIGHT_ANKLE);
  const nose = getPoint(landmarks, LM.NOSE);

  const shoulderMid = midPoint(leftShoulder, rightShoulder);
  const hipMid = midPoint(leftHip, rightHip);

  return {
    nose,
    leftShoulder, rightShoulder,
    leftElbow, rightElbow,
    leftWrist, rightWrist,
    leftHip, rightHip,
    leftKnee, rightKnee,
    leftAnkle, rightAnkle,
    shoulderMid, hipMid,
  };
}

/**
 * Compute size-invariant pose angles from a single frame's landmarks.
 *
 * @param {Array<Point>} landmarks - MediaPipe pose landmarks (33).
 * @param {object} [opts]
 * @param {number} [opts.minConfidence=0.25] - Below this, angle fields may be null.
 * @returns {object} Pose angles and metadata suitable for retargeting.
 */
export function computePoseAngles(landmarks, opts = {}) {
  const minConfidence = opts.minConfidence ?? 0.25;
  const p = extractBodyPoints(landmarks);

  // Torso axis: hip midpoint -> shoulder midpoint (upward along body).
  const torsoAngle = segmentAngleDeg(p.hipMid, p.shoulderMid);
  // Tilt relative to straight up (-90 degrees in screen coords = pointing up).
  const torsoTilt = torsoAngle === null ? null : relativeAngleDeg(torsoAngle, -90);

  // Hip axis: left hip -> right hip (used for shoulder/hip roll).
  const hipLineAngle = segmentAngleDeg(p.leftHip, p.rightHip);
  const shoulderLineAngle = segmentAngleDeg(p.leftShoulder, p.rightShoulder);
  const shoulderRoll = relativeAngleDeg(shoulderLineAngle, 0);
  const hipRoll = relativeAngleDeg(hipLineAngle, 0);

  // Segment angles (absolute, screen coords).
  const leftUpperArmAngle = segmentAngleDeg(p.leftShoulder, p.leftElbow);
  const rightUpperArmAngle = segmentAngleDeg(p.rightShoulder, p.rightElbow);
  const leftForearmAngle = segmentAngleDeg(p.leftElbow, p.leftWrist);
  const rightForearmAngle = segmentAngleDeg(p.rightElbow, p.rightWrist);
  const leftThighAngle = segmentAngleDeg(p.leftHip, p.leftKnee);
  const rightThighAngle = segmentAngleDeg(p.rightHip, p.rightKnee);
  const leftCalfAngle = segmentAngleDeg(p.leftKnee, p.leftAnkle);
  const rightCalfAngle = segmentAngleDeg(p.rightKnee, p.rightAnkle);

  // Joint bend angles (180 = straight).
  const leftElbowBend = bendAngleDeg(p.leftShoulder, p.leftElbow, p.leftWrist);
  const rightElbowBend = bendAngleDeg(p.rightShoulder, p.rightElbow, p.rightWrist);
  const leftKneeBend = bendAngleDeg(p.leftHip, p.leftKnee, p.leftAnkle);
  const rightKneeBend = bendAngleDeg(p.rightHip, p.rightKnee, p.rightAnkle);

  // Limb angles relative to torso axis (for retargeting onto a character).
  // For arms, reference is the torso "downward" direction from shoulders.
  const torsoDown = torsoAngle === null ? null : torsoAngle + 180;
  const torsoUp = torsoAngle;

  const leftUpperArmRel = relativeAngleDeg(leftUpperArmAngle, torsoDown);
  const rightUpperArmRel = relativeAngleDeg(rightUpperArmAngle, torsoDown);
  const leftThighRel = relativeAngleDeg(leftThighAngle, torsoUp === null ? null : torsoUp + 180);
  const rightThighRel = relativeAngleDeg(rightThighAngle, torsoUp === null ? null : torsoUp + 180);

  // Head direction relative to torso.
  const headAngle = segmentAngleDeg(p.shoulderMid, p.nose);
  const headTilt = relativeAngleDeg(headAngle, torsoUp);

  // Body scale (normalized distances, for proportions/debugging).
  const torsoLen = (p.hipMid && p.shoulderMid) ? len(sub(p.shoulderMid, p.hipMid)) : null;
  const shoulderWidth = (p.leftShoulder && p.rightShoulder) ? len(sub(p.rightShoulder, p.leftShoulder)) : null;
  const hipWidth = (p.leftHip && p.rightHip) ? len(sub(p.rightHip, p.leftHip)) : null;

  const overallConfidence = confidence(landmarks, [
    LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER,
    LM.LEFT_HIP, LM.RIGHT_HIP,
    LM.LEFT_ELBOW, LM.RIGHT_ELBOW,
    LM.LEFT_KNEE, LM.RIGHT_KNEE,
  ]);

  const result = {
    confidence: round(overallConfidence),
    torso: {
      tilt: round(torsoTilt),
      angle: round(torsoAngle),
      shoulderRoll: round(shoulderRoll),
      hipRoll: round(hipRoll),
      length: round(torsoLen, 5),
      shoulderWidth: round(shoulderWidth, 5),
      hipWidth: round(hipWidth, 5),
    },
    head: {
      angle: round(headAngle),
      tilt: round(headTilt),
    },
    leftArm: {
      upperAngle: round(leftUpperArmAngle),
      upperRelToTorso: round(leftUpperArmRel),
      forearmAngle: round(leftForearmAngle),
      elbowBend: round(leftElbowBend),
    },
    rightArm: {
      upperAngle: round(rightUpperArmAngle),
      upperRelToTorso: round(rightUpperArmRel),
      forearmAngle: round(rightForearmAngle),
      elbowBend: round(rightElbowBend),
    },
    leftLeg: {
      thighAngle: round(leftThighAngle),
      thighRelToTorso: round(leftThighRel),
      calfAngle: round(leftCalfAngle),
      kneeBend: round(leftKneeBend),
    },
    rightLeg: {
      thighAngle: round(rightThighAngle),
      thighRelToTorso: round(rightThighRel),
      calfAngle: round(rightCalfAngle),
      kneeBend: round(rightKneeBend),
    },
  };

  // Null out low-confidence side data to avoid wild retargeting.
  if (overallConfidence < minConfidence) {
    result.lowConfidence = true;
  }

  return result;
}

function round(v, digits = 2) {
  if (v === null || v === undefined || Number.isNaN(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/**
 * Compute pose angles for a sequence of frames.
 *
 * @param {Array<{t:number, landmarks:Array<Point>}>} frames
 * @param {object} [opts]
 * @returns {Array<{t:number, angles: object}>}
 */
export function computePoseAnglesForFrames(frames, opts = {}) {
  if (!Array.isArray(frames)) return [];
  return frames.map((frame) => ({
    t: frame.t,
    angles: computePoseAngles(frame.landmarks || [], opts),
  }));
}

function isFiniteNumber(v) { return typeof v === 'number' && Number.isFinite(v); }

function deepLerpAngles(a, b, t) {
  if (isFiniteNumber(a) && isFiniteNumber(b)) return lerp(a, b, t);
  if (a && typeof a === 'object' && b && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const out = { ...a, ...b };
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) out[k] = deepLerpAngles(a[k], b[k], t);
    return out;
  }
  if (isFiniteNumber(a)) return a;
  if (isFiniteNumber(b)) return b;
  return a ?? b ?? null;
}

function fillNullAnglesFromPrevious(prev, next) {
  if (!prev) return next;
  if (!next) return prev;
  if (isFiniteNumber(prev) && !isFiniteNumber(next)) return prev;
  if (isFiniteNumber(next)) return next;
  if (prev && typeof prev === 'object' && next && typeof next === 'object' && !Array.isArray(prev) && !Array.isArray(next)) {
    const out = { ...next };
    const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
    for (const k of keys) out[k] = fillNullAnglesFromPrevious(prev[k], next[k]);
    return out;
  }
  return next ?? prev;
}

function hasLandmarks(frame) {
  return Array.isArray(frame?.landmarks) && frame.landmarks.length > 0;
}

/**
 * Recompute per-frame angles from landmarks. Frames without landmarks keep angles null.
 * This is the safe "source of truth" before interpolation.
 */
export function recomputeAnglesFromLandmarks(frames, opts = {}) {
  if (!Array.isArray(frames)) return [];
  return frames.map((frame) => {
    const out = { ...frame };
    if (hasLandmarks(frame)) {
      out.angles = computePoseAngles(frame.landmarks, opts);
      // Mark as not interpolated (real computed frame).
      if (out.angles && typeof out.angles === 'object') out.angles.interpolated = false;
    } else {
      out.angles = frame.angles ?? null;
    }
    return out;
  });
}

/**
 * Interpolate missing/empty-landmark frames and fill null limb values.
 * IMPORTANT: frames with landmarks keep their computed angles (never overwritten).
 * @param {Array<{t:number, angles:object, landmarks?:any}>} frames
 * @returns {Array<{t:number, angles:object, landmarks?:any}>}
 */
export function interpolateMotionFrames(frames) {
  if (!Array.isArray(frames) || frames.length === 0) return [];

  // Always compute angles from landmarks first when available.
  const out = recomputeAnglesFromLandmarks(frames).map((f) => ({
    ...f,
    angles: f.angles ? structuredCloneSafe(f.angles) : null,
  }));

  // A frame is usable for interpolation anchors if it has landmarks-derived angles.
  const isAnchor = (f) => hasLandmarks(f) && f?.angles;

  // Interpolate only frames that have NO landmarks (or no angles at all).
  for (let i = 0; i < out.length; i++) {
    if (hasLandmarks(out[i]) && out[i].angles) continue; // keep real frame
    if (out[i].angles && !out[i].angles.lowConfidence) continue;

    let prev = i - 1;
    while (prev >= 0 && !isAnchor(out[prev])) prev--;
    let next = i + 1;
    while (next < out.length && !isAnchor(out[next])) next++;

    if (prev >= 0 && next < out.length) {
      const t0 = out[prev].t ?? prev;
      const t1 = out[next].t ?? next;
      const t = out[i].t ?? i;
      const span = (t1 - t0) || 1;
      const alpha = clamp01((t - t0) / span);
      out[i].angles = deepLerpAngles(out[prev].angles, out[next].angles, alpha);
      if (out[i].angles && typeof out[i].angles === 'object') {
        out[i].angles.interpolated = true;
        out[i].angles.lowConfidence = false;
      }
    } else if (prev >= 0) {
      out[i].angles = structuredCloneSafe(out[prev].angles);
      if (out[i].angles) out[i].angles.interpolated = true;
    } else if (next < out.length) {
      out[i].angles = structuredCloneSafe(out[next].angles);
      if (out[i].angles) out[i].angles.interpolated = true;
    }
  }

  // Fill per-limb nulls (including in lowConfidence landmark frames) from previous.
  let prevAngles = null;
  for (let i = 0; i < out.length; i++) {
    if (!out[i].angles) {
      out[i].angles = prevAngles ? structuredCloneSafe(prevAngles) : null;
      continue;
    }
    out[i].angles = fillNullAnglesFromPrevious(prevAngles, out[i].angles);
    prevAngles = out[i].angles;
  }

  // Forward fill if start was null.
  let nextAngles = null;
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].angles) {
      out[i].angles = fillNullAnglesFromPrevious(out[i].angles, nextAngles);
      nextAngles = out[i].angles;
    } else if (nextAngles) {
      out[i].angles = structuredCloneSafe(nextAngles);
    }
  }

  return out;
}

/**
 * Quick-fix helper for an existing motion JSON record:
 * recompute angles from landmarks, then interpolate only missing-landmark gaps.
 */
export function repairMotionRecord(record) {
  if (!record || !Array.isArray(record.frames)) return record;
  const frames = interpolateMotionFrames(record.frames);
  return { ...record, frames };
}

function structuredCloneSafe(v) {
  if (v == null) return v;
  if (typeof structuredClone === 'function') return structuredClone(v);
  return JSON.parse(JSON.stringify(v));
}

function clamp01(v) { return Math.max(0, Math.min(1, v)); }

/**
 * Build a compact, serializable motion record from extracted frames.
 * Includes both raw landmarks (optional) and retargeted angles.
 *
 * @param {object} params
 * @param {Array} params.frames - Smoothed frames with landmarks.
 * @param {number} params.fps - Sampling FPS.
 * @param {number} params.duration - Source video duration (seconds).
 * @param {number} params.width - Source video width.
 * @param {number} params.height - Source video height.
 * @param {boolean} [params.includeLandmarks=true]
 * @returns {object}
 */
export function buildMotionRecord({ frames, fps, duration, width, height, includeLandmarks = true }) {
  const angleFrames = computePoseAnglesForFrames(frames);

  return {
    version: 1,
    type: 'dance-motion-record',
    meta: {
      fps,
      duration,
      width,
      height,
      frameCount: frames.length,
      createdAt: new Date().toISOString(),
    },
    frames: frames.map((frame, i) => {
      const entry = {
        t: round(frame.t, 4),
        angles: angleFrames[i]?.angles ?? null,
      };
      if (includeLandmarks) {
        entry.landmarks = (frame.landmarks || []).map((p) => compactPoint(p));
      }
      return entry;
    }),
  };
}

function compactPoint(p) {
  if (!p) return null;
  const out = { x: round(p.x, 5), y: round(p.y, 5) };
  if (typeof p.z === 'number') out.z = round(p.z, 5);
  if (typeof p.visibility === 'number') out.v = round(p.visibility, 3);
  return out;
}
