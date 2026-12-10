/**
 * bgRemover.js
 *
 * Removes background from a character photo using MediaPipe Image Segmenter.
 * Runs locally in the browser.
 */

import { ImageSegmenter, FilesetResolver } from '@mediapipe/tasks-vision';

const DEFAULT_WASM_ROOT =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';

// Selfie segmenter model (small, good for person photos).
const DEFAULT_SEGMENTER_MODEL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

let segmenterPromise = null;

export async function loadImageSegmenter(opts = {}) {
  const {
    wasmRoot = DEFAULT_WASM_ROOT,
    modelAssetPath = DEFAULT_SEGMENTER_MODEL,
  } = opts;

  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(wasmRoot);
      return await ImageSegmenter.createFromOptions(vision, {
        baseOptions: { modelAssetPath, delegate: 'GPU' },
        runningMode: 'IMAGE',
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      });
    })().catch((err) => {
      segmenterPromise = null;
      throw err;
    });
  }

  return segmenterPromise;
}

function loadImage(source) {
  return new Promise((resolve, reject) => {
    if (source instanceof HTMLImageElement) {
      if (source.complete && source.naturalWidth) return resolve(source);
      source.addEventListener('load', () => resolve(source), { once: true });
      source.addEventListener('error', () => reject(new Error('Image failed to load')), { once: true });
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image failed to load'));
    if (source instanceof Blob) img.src = URL.createObjectURL(source);
    else if (typeof source === 'string') img.src = source;
    else reject(new Error('Unsupported image source'));
  });
}

/**
 * Remove background from an image source.
 * @param {HTMLImageElement|HTMLCanvasElement|Blob|string} source
 * @param {object} [opts]
 * @param {(msg:string)=>void} [opts.onProgress]
 * @returns {Promise<{blob: Blob, canvas: HTMLCanvasElement, objectUrl: string}>}
 */
export async function removeBackground(source, opts = {}) {
  const onProgress = opts.onProgress || (() => {});
  onProgress('Loading segmentation model...');
  const segmenter = await loadImageSegmenter(opts);

  onProgress('Preparing image...');
  const image = source instanceof HTMLCanvasElement ? source : await loadImage(source);
  const w = image.naturalWidth || image.width;
  const h = image.naturalHeight || image.height;
  if (!w || !h) throw new Error('Image has no dimensions');

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, w, h);

  onProgress('Segmenting person...');
  const result = segmenter.segment(image);
  const mask = result.categoryMask;
  if (!mask) {
    // No mask; return original.
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return { blob, canvas, objectUrl: URL.createObjectURL(blob) };
  }

  try {
    const maskData = mask.getAsUint8Array();
    const imageData = ctx.getImageData(0, 0, w, h);
    const pixels = imageData.data;
    const maskW = mask.width;
    const maskH = mask.height;

    // Build alpha map (with simple edge feather).
    // Determine which category is "person" by sampling center vs corners.
    const sample = (nx, ny) => {
      const mx = Math.min(maskW - 1, Math.max(0, Math.floor(nx * maskW)));
      const my = Math.min(maskH - 1, Math.max(0, Math.floor(ny * maskH)));
      return maskData[my * maskW + mx];
    };
    const centerVal = sample(0.5, 0.5);
    const cornerAvg = (sample(0.05,0.05) + sample(0.95,0.05) + sample(0.05,0.95) + sample(0.95,0.95)) / 4;
    // Person is usually at center; background at corners.
    // If center matches "nonzero" but corners are zero, person=nonzero.
    // If inverted, flip.
    const personIsNonZero = Math.abs(centerVal - 0) >= Math.abs(centerVal - cornerAvg)
      ? (centerVal !== 0)
      : (centerVal === 0 ? false : true);
    // More robust: choose value that appears more in center region.
    let centerNonZero = 0, centerTotal = 0;
    for (let yy = 0.35; yy <= 0.65; yy += 0.05) {
      for (let xx = 0.35; xx <= 0.65; xx += 0.05) {
        centerTotal++;
        if (sample(xx, yy) > 0) centerNonZero++;
      }
    }
    let cornerNonZero = 0, cornerTotal = 0;
    for (const [xx,yy] of [[0.05,0.05],[0.1,0.1],[0.9,0.05],[0.95,0.1],[0.05,0.9],[0.1,0.95],[0.9,0.9]]) {
      cornerTotal++;
      if (sample(xx, yy) > 0) cornerNonZero++;
    }
    const personCategoryIsNonZero = (centerNonZero / Math.max(1, centerTotal)) >= (cornerNonZero / Math.max(1, cornerTotal));

    const alpha = new Uint8ClampedArray(w * h);
    for (let y = 0; y < h; y++) {
      const my = Math.min(maskH - 1, Math.floor((y / h) * maskH));
      for (let x = 0; x < w; x++) {
        const mx = Math.min(maskW - 1, Math.floor((x / w) * maskW));
        const maskVal = maskData[my * maskW + mx];
        const isPerson = personCategoryIsNonZero ? (maskVal > 0) : (maskVal === 0);
        alpha[y * w + x] = isPerson ? 255 : 0;
      }
    }
    // Feather edges (small box blur on alpha).
    const feather = 2;
    const blurred = new Uint8ClampedArray(alpha);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0, count = 0;
        for (let dy = -feather; dy <= feather; dy++) {
          const yy = y + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -feather; dx <= feather; dx++) {
            const xx = x + dx; if (xx < 0 || xx >= w) continue;
            sum += alpha[yy * w + xx]; count++;
          }
        }
        blurred[y * w + x] = Math.round(sum / (count || 1));
      }
    }

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        pixels[idx + 3] = blurred[y * w + x];
      }
    }

    ctx.putImageData(imageData, 0, 0);
  } finally {
    try { mask.close(); } catch { /* ignore */ }
  }

  onProgress('Background removed.');
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return { blob, canvas, objectUrl: URL.createObjectURL(blob) };
}
