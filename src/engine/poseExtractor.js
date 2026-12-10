/**
 * poseExtractor.js
 *
 * Loads a dance video into a hidden HTML5 <video> element, steps through it
 * frame-by-frame, and uses MediaPipe Pose Landmarker to record 33 body
 * landmarks per frame into a lightweight JSON array.
 *
 * Runs 100% locally in the browser (no server).
 */

import { PoseLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { smoothLandmarks } from './motionSmoother.js';

const DEFAULT_WASM_ROOT =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';

const DEFAULT_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

/**
 * Create (or reuse) a hidden video element for offline frame stepping.
 * @returns {HTMLVideoElement}
 */
export function createHiddenVideo() {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  // Keep it out of layout but attached so decoding works reliably.
  video.style.position = 'fixed';
  video.style.left = '-9999px';
  video.style.top = '0';
  video.style.width = '1px';
  video.style.height = '1px';
  video.style.opacity = '0';
  video.style.pointerEvents = 'none';
  document.body.appendChild(video);
  return video;
}

/**
 * Load the MediaPipe PoseLandmarker model.
 *
 * @param {object} [opts]
 * @param {string} [opts.wasmRoot] - URL to the MediaPipe tasks-vision wasm assets.
 * @param {string} [opts.modelAssetPath] - URL/path to the .task model.
 * @param {number} [opts.numPoses] - Max poses to detect (1 for a single dancer).
 * @param {'IMAGE'|'VIDEO'} [opts.runningMode]
 * @returns {Promise<PoseLandmarker>}
 */
export async function loadPoseModel(opts = {}) {
  const {
    wasmRoot = DEFAULT_WASM_ROOT,
    modelAssetPath = DEFAULT_MODEL_URL,
    numPoses = 3,
    runningMode = 'VIDEO',
  } = opts;

  const vision = await FilesetResolver.forVisionTasks(wasmRoot);
  const landmarker = await PoseLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath,
      delegate: 'GPU',
    },
    runningMode,
    numPoses,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputSegmentationMasks: false,
  });

  return landmarker;
}

/**
 * Load a video source (File, Blob, or URL string) into a video element and
 * wait until metadata is ready.
 *
 * @param {HTMLVideoElement} video
 * @param {File|Blob|string} source
 * @returns {Promise<{duration:number,width:number,height:number,objectUrl:string|null}>}
 */
export async function loadVideoSource(video, source) {
  let objectUrl = null;
  let src;

  if (source instanceof Blob) {
    objectUrl = URL.createObjectURL(source);
    src = objectUrl;
  } else if (typeof source === 'string') {
    src = source;
  } else {
    throw new Error('videoSource must be a File, Blob, or URL string.');
  }

  await new Promise((resolve, reject) => {
    const onMeta = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('Failed to load video. The format may not be supported by this browser.'));
    };
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onMeta);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadedmetadata', onMeta, { once: true });
    video.addEventListener('error', onErr, { once: true });
    video.src = src;
    video.load();
  });

  // Wait for dimensions to be available (some browsers report 0 briefly).
  if (!video.videoWidth || !video.videoHeight) {
    await waitForEvent(video, 'loadeddata');
  }

  return {
    duration: video.duration,
    width: video.videoWidth,
    height: video.videoHeight,
    objectUrl,
  };
}

function waitForEvent(target, name) {
  return new Promise((resolve) => target.addEventListener(name, resolve, { once: true }));
}

function seekTo(video, timeSeconds) {
  return new Promise((resolve, reject) => {
    const t = Math.min(Math.max(0, timeSeconds), Math.max(0, video.duration - 0.001));
    if (Math.abs(video.currentTime - t) < 0.0005) {
      // Already at the requested time.
      requestAnimationFrame(() => resolve());
      return;
    }

    const onSeeked = () => {
      cleanup();
      // Give the decoder a tick to present the frame.
      requestAnimationFrame(() => resolve());
    };
    const onErr = () => {
      cleanup();
      reject(new Error(`Seek failed at t=${t.toFixed(3)}s`));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onErr);
    };

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onErr, { once: true });
    video.currentTime = t;
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function pickCenterPose(poses, preferredIndex = null) {
  if (!Array.isArray(poses) || poses.length === 0) return null;
  if (preferredIndex != null && poses[preferredIndex]) {
    const p = poses[preferredIndex];
    p._sourceIndex = preferredIndex;
    return p;
  }
  // Pick pose whose hip midpoint is closest to horizontal center (x=0.5).
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < poses.length; i++) {
    const lm = poses[i];
    if (!lm || lm.length < 25) continue;
    const leftHip = lm[23];
    const rightHip = lm[24];
    const cx = (leftHip && rightHip) ? ((leftHip.x + rightHip.x) / 2) : (lm[0]?.x ?? 0.5);
    const dist = Math.abs(cx - 0.5);
    // Prefer more visible pose when distances are similar.
    const vis = ((leftHip?.visibility ?? 0) + (rightHip?.visibility ?? 0)) / 2;
    const score = dist - vis * 0.05;
    if (score < bestDist) {
      bestDist = score;
      best = lm;
      best._sourceIndex = i;
    }
  }
  return best || poses[0] || null;
}

/**
 * Extract pose landmarks from a video source frame-by-frame.
 *
 * @param {object} params
 * @param {File|Blob|string} params.videoSource - Video file, blob, or URL.
 * @param {PoseLandmarker} [params.landmarker] - Preloaded landmarker (optional).
 * @param {HTMLVideoElement} [params.videoElement] - Existing video element to use.
 * @param {number} [params.targetFps=30] - Sampling rate.
 * @param {number} [params.maxDuration] - Cap duration (seconds) for long videos.
 * @param {boolean} [params.smooth=true] - Apply One Euro smoothing to landmarks.
 * @param {object} [params.smoothing] - Smoothing options {minCutoff,beta,dCutoff}.
 * @param {(progress: object) => void} [params.onProgress] - Progress callback.
 * @param {(frame: object) => void} [params.onFrame] - Per-frame callback.
 * @param {AbortSignal} [params.signal] - Abort/cancel extraction.
 * @returns {Promise<object>} Motion extraction result.
 */
export async function extractPoseFromVideo({
  videoSource,
  landmarker: providedLandmarker,
  videoElement,
  targetFps = 30,
  maxDuration,
  smooth = true,
  smoothing = {},
  crop = null, // {x,y,w,h} normalized 0..1
  onProgress,
  onFrame,
  signal,
}) {
  if (!videoSource) throw new Error('videoSource is required.');

  const ownVideo = !videoElement;
  const video = videoElement || createHiddenVideo();
  let ownLandmarker = null;
  let objectUrl = null;

  const throwIfAborted = () => {
    if (signal?.aborted) {
      const err = new Error('Pose extraction cancelled.');
      err.name = 'AbortError';
      throw err;
    }
  };

  try {
    throwIfAborted();
    onProgress?.({ phase: 'loading-video', percent: 0, message: 'Loading video...' });

    const meta = await loadVideoSource(video, videoSource);
    objectUrl = meta.objectUrl;

    const duration = Math.max(0, Math.min(meta.duration, maxDuration ?? meta.duration));
    const fps = clampNumber(targetFps, 1, 60);
    const frameInterval = 1 / fps;
    const totalFrames = Math.max(1, Math.floor(duration * fps) + 1);

    let landmarker = providedLandmarker;
    if (!landmarker) {
      onProgress?.({ phase: 'loading-model', percent: 2, message: 'Loading pose model...' });
      ownLandmarker = await loadPoseModel({ runningMode: 'VIDEO' });
      landmarker = ownLandmarker;
    }

    throwIfAborted();
    onProgress?.({
      phase: 'extracting',
      percent: 5,
      message: `Extracting poses (0/${totalFrames})...`,
      totalFrames,
      duration,
      fps,
      width: meta.width,
      height: meta.height,
    });

    const frames = [];
    // MediaPipe VIDEO mode requires monotonically increasing timestamps across the
    // lifetime of the landmarker instance. Offset if this instance was used before.
    let lastTimestampMs = Number(landmarker.__dmLastTimestampMs ?? -1);

    // Optional crop canvas (helps isolate one dancer in multi-person videos).
    let cropCanvas = null;
    let cropCtx = null;
    if (crop && crop.w > 0 && crop.h > 0) {
      cropCanvas = document.createElement('canvas');
      cropCtx = cropCanvas.getContext('2d');
    }

    for (let i = 0; i < totalFrames; i++) {
      throwIfAborted();

      const t = Math.min(duration, i * frameInterval);
      await seekTo(video, t);

      // MediaPipe VIDEO mode requires monotonically increasing timestamps.
      let timestampMs = Math.round(t * 1000);
      // Ensure monotonic increase within and across runs for this landmarker.
      if (timestampMs <= lastTimestampMs) timestampMs = lastTimestampMs + 1;
      // Also ensure we start above any previous run's last timestamp.
      if (landmarker.__dmLastTimestampMs != null && timestampMs <= landmarker.__dmLastTimestampMs) {
        timestampMs = landmarker.__dmLastTimestampMs + 1;
      }
      lastTimestampMs = timestampMs;
      landmarker.__dmLastTimestampMs = timestampMs;

      let detectSource = video;
      if (cropCanvas && cropCtx) {
        const sx = Math.floor((crop.x || 0) * video.videoWidth);
        const sy = Math.floor((crop.y || 0) * video.videoHeight);
        const sw = Math.floor((crop.w || 1) * video.videoWidth);
        const sh = Math.floor((crop.h || 1) * video.videoHeight);
        cropCanvas.width = Math.max(1, sw);
        cropCanvas.height = Math.max(1, sh);
        cropCtx.drawImage(video, sx, sy, sw, sh, 0, 0, cropCanvas.width, cropCanvas.height);
        detectSource = cropCanvas;
      }

      const result = landmarker.detectForVideo(detectSource, timestampMs);
      const pose = pickCenterPose(result?.landmarks || []);
      const world = pickCenterPose(result?.worldLandmarks || [], pose?._sourceIndex);

      const frame = {
        index: i,
        t,
        timestampMs,
        landmarks: pose ? normalizeLandmarks(pose) : [],
        worldLandmarks: world ? normalizeLandmarks(world) : [],
        present: Boolean(pose && pose.length > 0),
      };

      frames.push(frame);
      onFrame?.(frame);

      if (i % 2 === 0 || i === totalFrames - 1) {
        const percent = 5 + ((i + 1) / totalFrames) * 90;
        onProgress?.({
          phase: 'extracting',
          percent,
          message: `Extracting poses (${i + 1}/${totalFrames})...`,
          frameIndex: i,
          totalFrames,
          t,
        });
        // Yield to the UI thread so progress renders.
        await sleep(0);
      }

      // Stop if we've reached the end of the video.
      if (t >= duration) break;
    }

    throwIfAborted();
    onProgress?.({ phase: 'smoothing', percent: 96, message: 'Smoothing motion...' });

    const outputFrames = smooth ? smoothLandmarks(frames, smoothing) : frames;

    const extraction = {
      version: 1,
      type: 'pose-extraction',
      meta: {
        duration,
        fps,
        frameCount: outputFrames.length,
        width: meta.width,
        height: meta.height,
        smoothed: smooth,
        smoothing: smooth ? { minCutoff: 1.0, beta: 0.02, dCutoff: 1.0, ...smoothing } : null,
        model: 'mediapipe-pose-landmarker-lite',
        createdAt: new Date().toISOString(),
      },
      frames: outputFrames,
    };

    onProgress?.({ phase: 'done', percent: 100, message: 'Motion extraction complete.', extraction });
    return extraction;
  } finally {
    // Only close models/videos we created.
    if (ownLandmarker) {
      try { ownLandmarker.close(); } catch { /* ignore */ }
    }
    if (objectUrl) {
      try { URL.revokeObjectURL(objectUrl); } catch { /* ignore */ }
    }
    if (ownVideo && video.parentNode) {
      video.parentNode.removeChild(video);
    } else if (ownVideo) {
      // Detached but safe.
      video.src = '';
    }
  }
}

function clampNumber(v, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

/**
 * Normalize MediaPipe landmarks to plain JSON-friendly objects.
 * @param {Array} landmarks
 */
function normalizeLandmarks(landmarks) {
  return landmarks.map((p) => {
    const out = {
      x: p.x,
      y: p.y,
      z: typeof p.z === 'number' ? p.z : 0,
    };
    if (typeof p.visibility === 'number') out.visibility = p.visibility;
    if (typeof p.presence === 'number') out.presence = p.presence;
    return out;
  });
}

/**
 * Convenience: extract and also return a compact motion record (angles included).
 * @param {object} params - Same as extractPoseFromVideo, plus build options.
 * @param {boolean} [params.includeLandmarks=true]
 */
export async function extractMotionRecord(params) {
  const { includeLandmarks = true, ...extractParams } = params;
  const extraction = await extractPoseFromVideo(extractParams);
  // Lazy import to keep module boundaries clean.
  const { buildMotionRecord } = await import('./retargetMath.js');
  return {
    extraction,
    motion: buildMotionRecord({
      frames: extraction.frames,
      fps: extraction.meta.fps,
      duration: extraction.meta.duration,
      width: extraction.meta.width,
      height: extraction.meta.height,
      includeLandmarks,
    }),
  };
}
