/**
 * jointPinner.js
 *
 * Displays an uploaded photo with draggable joint pins. Pins define the
 * character skeleton used by meshRig.js for retargeted animation.
 *
 * Pins are stored in normalized image coordinates (0..1) so they remain valid
 * if the preview is resized.
 */

export const DEFAULT_JOINTS = Object.freeze([
  'head',
  'neck',
  'left_shoulder', 'right_shoulder',
  'left_elbow', 'right_elbow',
  'left_wrist', 'right_wrist',
  'hip_center',
  'left_hip', 'right_hip',
  'left_knee', 'right_knee',
  'left_ankle', 'right_ankle',
]);

/** Skeleton connections for drawing the pin overlay. */
export const PIN_CONNECTIONS = Object.freeze([
  ['head', 'neck'],
  ['neck', 'left_shoulder'],
  ['neck', 'right_shoulder'],
  ['left_shoulder', 'right_shoulder'],
  ['left_shoulder', 'left_elbow'],
  ['left_elbow', 'left_wrist'],
  ['right_shoulder', 'right_elbow'],
  ['right_elbow', 'right_wrist'],
  ['left_shoulder', 'hip_center'],
  ['right_shoulder', 'hip_center'],
  ['hip_center', 'left_hip'],
  ['hip_center', 'right_hip'],
  ['left_hip', 'right_hip'],
  ['left_hip', 'left_knee'],
  ['left_knee', 'left_ankle'],
  ['right_hip', 'right_knee'],
  ['right_knee', 'right_ankle'],
]);

/**
 * Default pin layout for a front-facing standing person (normalized coords).
 * @returns {Record<string,{x:number,y:number}>}
 */
export function createDefaultPins() {
  return {
    head: { x: 0.5, y: 0.12 },
    neck: { x: 0.5, y: 0.22 },
    left_shoulder: { x: 0.42, y: 0.26 },
    right_shoulder: { x: 0.58, y: 0.26 },
    left_elbow: { x: 0.34, y: 0.42 },
    right_elbow: { x: 0.66, y: 0.42 },
    left_wrist: { x: 0.28, y: 0.56 },
    right_wrist: { x: 0.72, y: 0.56 },
    hip_center: { x: 0.5, y: 0.52 },
    left_hip: { x: 0.44, y: 0.54 },
    right_hip: { x: 0.56, y: 0.54 },
    left_knee: { x: 0.43, y: 0.72 },
    right_knee: { x: 0.57, y: 0.72 },
    left_ankle: { x: 0.42, y: 0.92 },
    right_ankle: { x: 0.58, y: 0.92 },
  };
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function toLocalPoint(clientX, clientY, rect) {
  return {
    x: clamp01((clientX - rect.left) / rect.width),
    y: clamp01((clientY - rect.top) / rect.height),
  };
}

/**
 * Create a draggable joint-pin editor over an image.
 *
 * @param {object} opts
 * @param {HTMLElement} opts.container - Element that will host the editor.
 * @param {string} opts.imageUrl - Image URL/object URL to display.
 * @param {Record<string,{x:number,y:number}>} [opts.initialPins]
 * @param {(pins: Record<string,{x:number,y:number}>) => void} [opts.onChange]
 * @returns {{getPins: Function, setPins: Function, resetPins: Function, destroy: Function, setImage: Function}}
 */
export function createJointPinner({ container, imageUrl, initialPins, onChange }) {
  if (!container) throw new Error('jointPinner: container is required.');

  const state = {
    pins: { ...createDefaultPins(), ...(initialPins || {}) },
    activeJoint: null,
    pointerId: null,
    destroyed: false,
  };

  container.innerHTML = '';
  container.classList.add('joint-pinner');

  const stage = document.createElement('div');
  stage.className = 'jp-stage';
  stage.style.position = 'relative';
  stage.style.width = '100%';
  stage.style.userSelect = 'none';
  stage.style.touchAction = 'none';

  const img = document.createElement('img');
  img.className = 'jp-image';
  img.src = imageUrl || '';
  img.alt = 'Character to pin';
  img.draggable = false;
  img.style.display = 'block';
  img.style.width = '100%';
  img.style.height = 'auto';

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('jp-overlay');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.style.position = 'absolute';
  svg.style.left = '0';
  svg.style.top = '0';
  svg.style.width = '100%';
  svg.style.height = '100%';
  svg.style.overflow = 'visible';

  stage.appendChild(img);
  stage.appendChild(svg);
  container.appendChild(stage);

  function emitChange() {
    onChange?.(getPins());
  }

  function getPins() {
    const out = {};
    for (const [k, v] of Object.entries(state.pins)) out[k] = { x: v.x, y: v.y };
    return out;
  }

  function setPins(next) {
    if (!next) return;
    for (const [k, v] of Object.entries(next)) {
      if (!v) continue;
      state.pins[k] = { x: clamp01(v.x), y: clamp01(v.y) };
    }
    render();
  }

  function resetPins() {
    state.pins = createDefaultPins();
    render();
    emitChange();
  }

  function render() {
    if (state.destroyed) return;
    svg.innerHTML = '';

    // Draw connections.
    for (const [a, b] of PIN_CONNECTIONS) {
      const pa = state.pins[a];
      const pb = state.pins[b];
      if (!pa || !pb) continue;
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', `${pa.x * 100}%`);
      line.setAttribute('y1', `${pa.y * 100}%`);
      line.setAttribute('x2', `${pb.x * 100}%`);
      line.setAttribute('y2', `${pb.y * 100}%`);
      line.setAttribute('stroke', 'rgba(124, 242, 196, 0.9)');
      line.setAttribute('stroke-width', '2');
      line.setAttribute('stroke-linecap', 'round');
      svg.appendChild(line);
    }

    // Draw pins.
    for (const name of DEFAULT_JOINTS) {
      const p = state.pins[name];
      if (!p) continue;
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.style.cursor = 'grab';

      const hit = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      hit.setAttribute('cx', `${p.x * 100}%`);
      hit.setAttribute('cy', `${p.y * 100}%`);
      hit.setAttribute('r', '14');
      hit.setAttribute('fill', 'transparent');
      hit.dataset.joint = name;

      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', `${p.x * 100}%`);
      dot.setAttribute('cy', `${p.y * 100}%`);
      dot.setAttribute('r', name === 'head' ? '7' : '6');
      dot.setAttribute('fill', name === 'head' ? '#ffcf5a' : '#7cf2c4');
      dot.setAttribute('stroke', '#0f1a16');
      dot.setAttribute('stroke-width', '2');
      dot.style.pointerEvents = 'none';

      const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      label.setAttribute('x', `${p.x * 100}%`);
      label.setAttribute('y', `${p.y * 100}%`);
      label.setAttribute('dx', '10');
      label.setAttribute('dy', '-10');
      label.setAttribute('fill', '#eef2f7');
      label.setAttribute('font-size', '10');
      label.setAttribute('font-family', 'system-ui, sans-serif');
      label.style.pointerEvents = 'none';
      label.textContent = name.replace(/_/g, ' ');

      g.appendChild(hit);
      g.appendChild(dot);
      g.appendChild(label);
      svg.appendChild(g);
    }
  }

  function getJointFromEventTarget(target) {
    if (!(target instanceof Element)) return null;
    return target.getAttribute('data-joint');
  }

  function onPointerDown(e) {
    const joint = getJointFromEventTarget(e.target);
    if (!joint) return;
    state.activeJoint = joint;
    state.pointerId = e.pointerId;
    try { svg.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault();
  }

  function onPointerMove(e) {
    if (!state.activeJoint) return;
    if (state.pointerId !== null && e.pointerId !== state.pointerId) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    state.pins[state.activeJoint] = toLocalPoint(e.clientX, e.clientY, rect);
    render();
  }

  function endDrag(e) {
    if (state.pointerId !== null && e?.pointerId !== undefined && e.pointerId !== state.pointerId) return;
    if (!state.activeJoint) return;
    state.activeJoint = null;
    state.pointerId = null;
    emitChange();
  }

  svg.addEventListener('pointerdown', onPointerDown);
  svg.addEventListener('pointermove', onPointerMove);
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);
  svg.addEventListener('lostpointercapture', endDrag);
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  render();

  return {
    getPins,
    setPins,
    resetPins,
    setImage(nextUrl) {
      img.src = nextUrl || '';
    },
    destroy() {
      state.destroyed = true;
      svg.removeEventListener('pointerdown', onPointerDown);
      svg.removeEventListener('pointermove', onPointerMove);
      svg.removeEventListener('pointerup', endDrag);
      svg.removeEventListener('pointercancel', endDrag);
      svg.removeEventListener('lostpointercapture', endDrag);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
      container.innerHTML = '';
    },
  };
}
