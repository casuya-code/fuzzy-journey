/**
 * motionSmoother.js
 *
 * Smooths pose landmark streams to reduce jitter from frame-by-frame detection.
 * Includes a One Euro filter (adaptive, low-latency) and a simple moving average.
 *
 * Usage:
 *   import { smoothLandmarks, OneEuroFilter } from './motionSmoother.js';
 *   const smoothedFrames = smoothLandmarks(frames, { minCutoff: 1.0, beta: 0.02 });
 */

/**
 * A One Euro filter for a single scalar value.
 * Based on: Casiez et al., "1€ Filter" (CHI 2012).
 */
export class OneEuroFilter {
  /**
   * @param {object} opts
   * @param {number} opts.minCutoff - Minimum cutoff frequency (Hz). Lower = more smoothing.
   * @param {number} opts.beta - Speed coefficient. Higher = less lag during fast motion.
   * @param {number} opts.dCutoff - Cutoff frequency for derivative.
   */
  constructor({ minCutoff = 1.0, beta = 0.02, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this._xPrev = null;
    this._dxPrev = 0;
    this._tPrev = null;
  }

  reset() {
    this._xPrev = null;
    this._dxPrev = 0;
    this._tPrev = null;
  }

  /**
   * @param {number} t - Timestamp in seconds.
   * @param {number} x - Raw value.
   * @returns {number} Filtered value.
   */
  filter(t, x) {
    if (this._tPrev === null || this._xPrev === null) {
      this._tPrev = t;
      this._xPrev = x;
      this._dxPrev = 0;
      return x;
    }

    const dt = Math.max(t - this._tPrev, 1e-6);
    const freq = 1 / dt;

    // Estimate derivative.
    const dx = (x - this._xPrev) * freq;
    const dxHat = this._lowPass(dx, this._dxPrev, this._alpha(freq, this.dCutoff));

    // Adaptive cutoff based on speed.
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const xHat = this._lowPass(x, this._xPrev, this._alpha(freq, cutoff));

    this._xPrev = xHat;
    this._dxPrev = dxHat;
    this._tPrev = t;

    return xHat;
  }

  _alpha(freq, cutoff) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau * freq);
  }

  _lowPass(x, xPrev, alpha) {
    return alpha * x + (1 - alpha) * xPrev;
  }
}

/**
 * Smooth a sequence of pose frames in place-friendly manner (returns new frames).
 *
 * Each frame is expected to have:
 *   { t: number (seconds), landmarks: Array<{x,y,z,visibility?}>, worldLandmarks?: Array<{x,y,z,visibility?}> }
 *
 * @param {Array<object>} frames
 * @param {object} opts
 * @param {number} opts.minCutoff
 * @param {number} opts.beta
 * @param {number} opts.dCutoff
 * @param {number} opts.visibilityThreshold - Landmarks below this visibility are passed through unsmoothed.
 * @returns {Array<object>} Smoothed frames (new objects, original not mutated).
 */
export function smoothLandmarks(frames, opts = {}) {
  const {
    minCutoff = 1.0,
    beta = 0.02,
    dCutoff = 1.0,
    visibilityThreshold = 0.01,
  } = opts;

  if (!frames || frames.length === 0) return [];

  const landmarkFilters = new Map();
  const worldFilters = new Map();

  const getFilter = (map, key) => {
    if (!map.has(key)) {
      map.set(key, new OneEuroFilter({ minCutoff, beta, dCutoff }));
    }
    return map.get(key);
  };

  return frames.map((frame) => {
    const t = frame.t;
    const smoothed = {
      ...frame,
      landmarks: smoothPointArray(frame.landmarks, t, landmarkFilters, getFilter, visibilityThreshold),
    };
    if (frame.worldLandmarks) {
      smoothed.worldLandmarks = smoothPointArray(
        frame.worldLandmarks,
        t,
        worldFilters,
        getFilter,
        visibilityThreshold,
      );
    }
    return smoothed;
  });
}

function smoothPointArray(points, t, filterMap, getFilter, visibilityThreshold) {
  if (!Array.isArray(points)) return points;
  return points.map((p, i) => {
    if (!p) return p;
    const vis = typeof p.visibility === 'number' ? p.visibility : 1;
    // Skip smoothing for very low-visibility points to avoid dragging ghosts around.
    if (vis < visibilityThreshold) return { ...p };

    const x = getFilter(filterMap, `${i}:x`).filter(t, p.x);
    const y = getFilter(filterMap, `${i}:y`).filter(t, p.y);
    const z = getFilter(filterMap, `${i}:z`).filter(t, typeof p.z === 'number' ? p.z : 0);

    const out = { x, y, z };
    if (typeof p.visibility === 'number') out.visibility = p.visibility;
    if (typeof p.presence === 'number') out.presence = p.presence;
    return out;
  });
}

/**
 * Simple moving-average smoother (alternative to One Euro).
 * Useful when you want predictable, uniform smoothing.
 *
 * @param {Array<object>} frames
 * @param {object} opts
 * @param {number} opts.window - Odd window size (number of frames). Default 5.
 * @returns {Array<object>}
 */
export function smoothLandmarksMovingAverage(frames, opts = {}) {
  const window = Math.max(1, Math.floor(opts.window ?? 5));
  const half = Math.floor(window / 2);
  if (!frames || frames.length === 0) return [];

  return frames.map((frame, idx) => {
    const start = Math.max(0, idx - half);
    const end = Math.min(frames.length - 1, idx + half);
    const count = end - start + 1;

    const landmarks = (frame.landmarks || []).map((p, i) => {
      if (!p) return p;
      let sx = 0, sy = 0, sz = 0, sv = 0;
      for (let j = start; j <= end; j++) {
        const q = frames[j].landmarks && frames[j].landmarks[i];
        if (!q) continue;
        sx += q.x;
        sy += q.y;
        sz += typeof q.z === 'number' ? q.z : 0;
        sv += typeof q.visibility === 'number' ? q.visibility : 1;
      }
      const out = { x: sx / count, y: sy / count, z: sz / count };
      if (typeof p.visibility === 'number') out.visibility = sv / count;
      return out;
    });

    return { ...frame, landmarks };
  });
}
