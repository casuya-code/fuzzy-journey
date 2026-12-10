/**
 * timelineControls.js
 *
 * Trim/select a loop range from a longer dance video.
 * Provides start/end sliders and a compact visual range bar.
 */

export function initTimelineControls({ container, duration = 0, minGap = 0.5, onChange }) {
  if (!container) throw new Error('timelineControls: container is required');

  let dur = Math.max(0, Number(duration) || 0);
  let start = 0;
  let end = dur;

  container.innerHTML = '';
  container.classList.add('timeline-controls');

  const label = document.createElement('div');
  label.className = 'timeline-label';
  label.style.display = 'flex';
  label.style.justifyContent = 'space-between';
  label.style.gap = '10px';
  label.style.fontSize = '0.85rem';
  label.style.color = 'var(--muted)';
  label.style.marginBottom = '8px';

  const rangeText = document.createElement('span');
  const durText = document.createElement('span');
  label.append(rangeText, durText);

  const track = document.createElement('div');
  track.style.position = 'relative';
  track.style.height = '28px';
  track.style.marginBottom = '8px';

  const barBg = document.createElement('div');
  barBg.style.position = 'absolute';
  barBg.style.left = '0';
  barBg.style.right = '0';
  barBg.style.top = '10px';
  barBg.style.height = '8px';
  barBg.style.borderRadius = '999px';
  barBg.style.background = '#0f1217';
  barBg.style.border = '1px solid var(--border)';

  const barSel = document.createElement('div');
  barSel.style.position = 'absolute';
  barSel.style.top = '10px';
  barSel.style.height = '8px';
  barSel.style.borderRadius = '999px';
  barSel.style.background = 'linear-gradient(90deg, #4ad6a3, #7cf2c4)';

  track.append(barBg, barSel);

  const sliders = document.createElement('div');
  sliders.style.display = 'grid';
  sliders.style.gridTemplateColumns = '1fr 1fr';
  sliders.style.gap = '10px';

  function makeSlider(labelText) {
    const wrap = document.createElement('label');
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.gap = '4px';
    wrap.style.fontSize = '0.8rem';
    wrap.style.color = 'var(--muted)';
    const span = document.createElement('span');
    span.textContent = labelText;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = '0';
    input.max = String(dur || 0);
    input.step = '0.01';
    input.value = '0';
    input.style.width = '100%';
    wrap.append(span, input);
    return { wrap, input, span };
  }

  const startSlider = makeSlider('Start');
  const endSlider = makeSlider('End');
  sliders.append(startSlider.wrap, endSlider.wrap);

  container.append(label, track, sliders);

  function fmt(s) {
    const n = Math.max(0, Number(s) || 0);
    const m = Math.floor(n / 60);
    const sec = (n % 60).toFixed(2).padStart(5, '0');
    return `${m}:${sec}`;
  }

  function render() {
    startSlider.input.max = String(dur);
    endSlider.input.max = String(dur);
    startSlider.input.value = String(start);
    endSlider.input.value = String(end);
    startSlider.span.textContent = `Start: ${fmt(start)}`;
    endSlider.span.textContent = `End: ${fmt(end)}`;
    rangeText.textContent = `Loop: ${fmt(start)} – ${fmt(end)} (${Math.max(0, end - start).toFixed(2)}s)`;
    durText.textContent = `Duration: ${fmt(dur)}`;

    const pctStart = dur > 0 ? (start / dur) * 100 : 0;
    const pctEnd = dur > 0 ? (end / dur) * 100 : 100;
    barSel.style.left = `${pctStart}%`;
    barSel.style.width = `${Math.max(0, pctEnd - pctStart)}%`;
  }

  function emit() {
    onChange?.({ start, end, duration: dur });
  }

  function clampValues() {
    start = Math.max(0, Math.min(start, dur));
    end = Math.max(0, Math.min(end, dur));
    if (end - start < minGap) {
      // Adjust end if possible, else start.
      if (start + minGap <= dur) end = start + minGap;
      else start = Math.max(0, end - minGap);
    }
  }

  startSlider.input.addEventListener('input', () => {
    start = Number(startSlider.input.value);
    if (start > end - minGap) start = Math.max(0, end - minGap);
    clampValues();
    render();
    emit();
  });

  endSlider.input.addEventListener('input', () => {
    end = Number(endSlider.input.value);
    if (end < start + minGap) end = Math.min(dur, start + minGap);
    clampValues();
    render();
    emit();
  });

  render();

  return {
    setDuration(nextDuration) {
      dur = Math.max(0, Number(nextDuration) || 0);
      if (end <= 0 || end > dur) end = dur;
      if (start > end) start = 0;
      clampValues();
      render();
    },
    getRange() {
      return { start, end, duration: dur };
    },
    setRange(next) {
      if (typeof next?.start === 'number') start = next.start;
      if (typeof next?.end === 'number') end = next.end;
      clampValues();
      render();
    },
    destroy() {
      container.innerHTML = '';
    },
  };
}
