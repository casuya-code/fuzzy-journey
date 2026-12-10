/**
 * audioExtractor.js
 * Extracts/decodes audio from a reference dance video using Web Audio API.
 */

export async function extractAudioFromVideo(videoSource) {
  const arrayBuffer = await readSourceAsArrayBuffer(videoSource);
  const audioContext = new (window.AudioContext || window.webkitAudioContext)();
  try {
    const audioBuffer = await audioContext.decodeAudioData(arrayBuffer.slice(0));
    return { audioBuffer, duration: audioBuffer.duration, sampleRate: audioBuffer.sampleRate };
  } finally {
    try { await audioContext.close(); } catch {}
  }
}

async function readSourceAsArrayBuffer(source) {
  if (source instanceof Blob) return await source.arrayBuffer();
  if (typeof source === 'string') {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`Failed to fetch audio source: ${res.status}`);
    return await res.arrayBuffer();
  }
  throw new Error('Unsupported video source for audio extraction.');
}

/**
 * Create a MediaStream audio track from an AudioBuffer for recording.
 * @param {AudioBuffer} audioBuffer
 * @param {object} [opts]
 * @param {number} [opts.startOffset=0] seconds
 * @returns {{stream: MediaStream, stop: Function, context: AudioContext}}
 */
export function audioBufferToStream(audioBuffer, opts = {}) {
  const startOffset = Math.max(0, opts.startOffset || 0);
  const context = new (window.AudioContext || window.webkitAudioContext)();
  const source = context.createBufferSource();
  source.buffer = audioBuffer;
  const dest = context.createMediaStreamDestination();
  source.connect(dest);
  source.start(0, startOffset);
  return {
    stream: dest.stream,
    context,
    stop: async () => {
      try { source.stop(); } catch {}
      try { source.disconnect(); } catch {}
      try { await context.close(); } catch {}
    },
  };
}
