/**
 * exportModal.js
 * Simple export preset modal for TikTok/Reels/Shorts/YouTube.
 */

export const EXPORT_PRESETS = Object.freeze([
  { id: 'tiktok', label: 'TikTok', aspect: '9:16', fps: 30, maxSeconds: 60 },
  { id: 'reels', label: 'Instagram / Facebook Reels', aspect: '9:16', fps: 30, maxSeconds: 90 },
  { id: 'shorts', label: 'YouTube Shorts', aspect: '9:16', fps: 30, maxSeconds: 60 },
  { id: 'youtube', label: 'YouTube (Landscape)', aspect: '16:9', fps: 30, maxSeconds: 120 },
]);

/**
 * Open an export preset modal.
 * @param {object} opts
 * @param {Array} [opts.presets]
 * @param {object} [opts.range] - {start,end}
 * @param {(selection:{preset:object, range:{start:number,end:number}})=>void} opts.onExport
 * @param {()=>void} [opts.onCancel]
 */
export function openExportModal({ presets = EXPORT_PRESETS, range, onExport, onCancel } = {}) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Export video">
      <div class="modal-header">
        <h3>Export video</h3>
        <button class="secondary modal-close" type="button" aria-label="Close">Close</button>
      </div>
      <p class="hint" style="margin-top:0;">Choose a preset. The current trim range will be exported.</p>
      <div class="modal-presets"></div>
      <div class="modal-range"></div>
      <div class="actions" style="margin-top:16px;">
        <button class="primary modal-export" type="button">Export</button>
        <button class="secondary modal-cancel" type="button">Cancel</button>
      </div>
    </div>
  `;

  const presetsHost = overlay.querySelector('.modal-presets');
  const rangeHost = overlay.querySelector('.modal-range');
  let selectedId = presets[0]?.id;

  function renderPresets() {
    presetsHost.innerHTML = '';
    presets.forEach((p) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn' + (p.id === selectedId ? ' selected' : '');
      btn.innerHTML = `<strong>${p.label}</strong><span>${p.aspect} · ${p.fps}fps · up to ${p.maxSeconds}s</span>`;
      btn.addEventListener('click', () => {
        selectedId = p.id;
        renderPresets();
      });
      presetsHost.appendChild(btn);
    });
  }

  function renderRange() {
    const s = range?.start ?? 0;
    const e = range?.end ?? 0;
    rangeHost.textContent = `Trim range: ${s.toFixed(2)}s – ${e.toFixed(2)}s (${Math.max(0, e - s).toFixed(2)}s)`;
    rangeHost.style.color = 'var(--muted)';
    rangeHost.style.fontSize = '0.9rem';
    rangeHost.style.marginTop = '12px';
  }

  function close() {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
  }

  function onKey(e) {
    if (e.key === 'Escape') { close(); onCancel?.(); }
  }

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) { close(); onCancel?.(); }
  });
  overlay.querySelector('.modal-close').addEventListener('click', () => { close(); onCancel?.(); });
  overlay.querySelector('.modal-cancel').addEventListener('click', () => { close(); onCancel?.(); });
  overlay.querySelector('.modal-export').addEventListener('click', () => {
    const preset = presets.find((p) => p.id === selectedId) || presets[0];
    close();
    onExport?.({ preset, range: { start: range?.start ?? 0, end: range?.end ?? 0 } });
  });

  document.addEventListener('keydown', onKey);
  renderPresets();
  renderRange();
  document.body.appendChild(overlay);
}
