/**
 * videoExporter.js
 *
 * Records the PixiJS stage canvas (+ optional audio from a source video)
 * using MediaRecorder and returns a downloadable Blob.
 *
 * Note: Browser MediaRecorder typically outputs WebM. MP4 is used when supported.
 */

function pickMimeType(preferred = 'auto') {
  if (preferred && preferred !== 'auto') return preferred;
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  for (const type of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

function extForMime(mime) {
  if (!mime) return 'webm';
  if (mime.includes('mp4')) return 'mp4';
  return 'webm';
}

/**
 * Capture an audio MediaStreamTrack from a playing/muted HTMLVideoElement.
 * Uses captureStream when available.
 */
export function captureAudioStreamFromVideo(videoEl) {
  if (!videoEl) return null;
  const stream = videoEl.captureStream?.() || videoEl.mozCaptureStream?.();
  if (!stream) return null;
  const tracks = stream.getAudioTracks();
  if (!tracks.length) return null;
  return new MediaStream(tracks);
}

/**
 * Export a canvas animation as a video blob.
 *
 * @param {object} opts
 * @param {HTMLCanvasElement} opts.canvas
 * @param {number} [opts.fps=30]
 * @param {number} [opts.durationMs=0] - Stop automatically after duration.
 * @param {HTMLVideoElement} [opts.audioSourceVideo] - Optional video to pull audio from.
 * @param {string} [opts.mimeType='auto']
 * @param {number} [opts.videoBitsPerSecond=5000000]
 * @param {(state:object)=>void} [opts.onProgress]
 * @returns {Promise<{blob: Blob, mimeType: string, extension: string, stop: Function}>}
 */
export async function exportVideo({
  canvas,
  fps = 30,
  durationMs = 0,
  audioSourceVideo = null,
  audioStream = null,
  mimeType = 'auto',
  videoBitsPerSecond = 5000000,
  onProgress,
}) {
  if (!canvas) throw new Error('exportVideo: canvas is required');
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder is not supported in this browser.');
  }

  const chosenMime = pickMimeType(mimeType);
  const canvasStream = canvas.captureStream(fps);
  const tracks = [...canvasStream.getVideoTracks()];

  // Add audio if available.
  const audio = audioStream || (audioSourceVideo ? captureAudioStreamFromVideo(audioSourceVideo) : null);
  if (audio) {
    for (const t of audio.getAudioTracks()) tracks.push(t);
  }

  const stream = new MediaStream(tracks);
  const options = { videoBitsPerSecond };
  if (chosenMime) options.mimeType = chosenMime;

  const recorder = new MediaRecorder(stream, options);
  const chunks = [];

  const done = new Promise((resolve, reject) => {
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    recorder.onerror = (e) => reject(e.error || new Error('Recording failed'));
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: recorder.mimeType || chosenMime || 'video/webm' });
      resolve(blob);
    };
  });

  let timeoutId = null;
  const stop = () => {
    if (timeoutId) { clearTimeout(timeoutId); timeoutId = null; }
    if (recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* ignore */ }
    }
  };

  recorder.start(100); // collect chunks every 100ms
  onProgress?.({ phase: 'recording', mimeType: recorder.mimeType || chosenMime });

  if (durationMs > 0) {
    timeoutId = setTimeout(() => {
      onProgress?.({ phase: 'stopping' });
      stop();
    }, durationMs);
  }

  const blob = await done;
  const finalMime = blob.type || recorder.mimeType || chosenMime || 'video/webm';
  return {
    blob,
    mimeType: finalMime,
    extension: extForMime(finalMime),
    stop,
  };
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
