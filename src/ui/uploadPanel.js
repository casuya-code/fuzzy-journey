/**
 * uploadPanel.js
 * UI wiring for the two-step upload flow: reference dance video + character photos.
 */

export function initUploadPanel({ videoInput, photoInput, onVideoSelected, onPhotosSelected }) {
  // TODO: wire file inputs and emit selected files.
  if (videoInput) {
    videoInput.addEventListener('change', () => onVideoSelected?.(videoInput.files?.[0] ?? null));
  }
  if (photoInput) {
    photoInput.addEventListener('change', () => onPhotosSelected?.([...(photoInput.files || [])]));
  }
}
