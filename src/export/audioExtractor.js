/**
 * audioExtractor.js
 * Extracts the original audio track from the reference dance video using the
 * Web Audio / Media APIs so exports can be muxed in sync.
 */

/**
 * @param {File|Blob|string} videoSource
 * @returns {Promise<{audioBuffer: AudioBuffer|null, mimeType: string|null}>}
 */
export async function extractAudioFromVideo(videoSource) {
  // TODO: decode audio track via AudioContext.decodeAudioData or capture stream.
  return { audioBuffer: null, mimeType: null };
}
