/**
 * uploadPanel.js
 * Wires the two-step upload flow: reference dance video + character photos.
 */

export function initUploadPanel({ videoInput, photoInput, onVideoSelected, onPhotosSelected }) {
  const cleanups = [];

  if (videoInput) {
    const handler = () => onVideoSelected?.(videoInput.files?.[0] ?? null);
    videoInput.addEventListener('change', handler);
    cleanups.push(() => videoInput.removeEventListener('change', handler));
  }

  if (photoInput) {
    const handler = () => onPhotosSelected?.([...(photoInput.files || [])]);
    photoInput.addEventListener('change', handler);
    cleanups.push(() => photoInput.removeEventListener('change', handler));
  }

  return {
    destroy() { for (const fn of cleanups) fn(); },
  };
}

export function wireDropZone(element, onFile) {
  if (!element) return () => {};
  const prevent = (e) => { e.preventDefault(); e.stopPropagation(); };
  const drop = (e) => {
    prevent(e);
    const file = e.dataTransfer?.files?.[0];
    if (file) onFile?.(file);
  };
  element.addEventListener('dragenter', prevent);
  element.addEventListener('dragover', prevent);
  element.addEventListener('drop', drop);
  return () => {
    element.removeEventListener('dragenter', prevent);
    element.removeEventListener('dragover', prevent);
    element.removeEventListener('drop', drop);
  };
}
