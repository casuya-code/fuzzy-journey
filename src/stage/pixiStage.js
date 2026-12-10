/**
 * pixiStage.js
 *
 * Sets up the main PixiJS rendering canvas with aspect-ratio presets and
 * background options.
 */

import { Application, Container, Graphics } from 'pixi.js';

const ASPECTS = {
  '9:16': { w: 1080, h: 1920 },
  '16:9': { w: 1920, h: 1080 },
  '1:1': { w: 1080, h: 1080 },
};

function parseAspect(aspect) {
  return ASPECTS[aspect] || ASPECTS['9:16'];
}

function normalizeColor(bg) {
  if (typeof bg === 'number') return bg;
  if (typeof bg === 'string') {
    const hex = bg.trim().replace('#', '');
    if (/^[0-9a-fA-F]{6}$/.test(hex)) return parseInt(hex, 16);
  }
  return 0x111318;
}

/**
 * Create the PixiJS stage.
 * @param {object} opts
 * @param {HTMLElement} opts.container
 * @param {'9:16'|'16:9'|'1:1'} [opts.aspect='9:16']
 * @param {number|string} [opts.background='#111318']
 */
export async function createStage({ container, aspect = '9:16', background = '#111318' }) {
  if (!container) throw new Error('createStage: container is required');

  const size = parseAspect(aspect);
  const app = new Application();
  await app.init({
    width: size.w,
    height: size.h,
    background: normalizeColor(background),
    antialias: true,
    autoDensity: true,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
  });

  app.canvas.style.width = '100%';
  app.canvas.style.height = '100%';
  app.canvas.style.display = 'block';
  container.innerHTML = '';
  container.appendChild(app.canvas);

  const world = new Container();
  world.label = 'world';
  app.stage.addChild(world);

  const bgLayer = new Graphics();
  world.addChild(bgLayer);

  function drawBackground(color = background) {
    const s = parseAspect(currentAspect);
    bgLayer.clear();
    bgLayer.rect(0, 0, s.w, s.h);
    bgLayer.fill({ color: normalizeColor(color) });
  }

  let currentAspect = aspect;
  drawBackground(background);

  return {
    app,
    world,
    get size() {
      return parseAspect(currentAspect);
    },
    setAspect(next) {
      if (!ASPECTS[next]) return;
      currentAspect = next;
      const s = ASPECTS[next];
      app.renderer.resize(s.w, s.h);
      drawBackground(background);
    },
    setBackground(next) {
      background = next;
      drawBackground(next);
    },
    destroy() {
      app.destroy(true, { children: true, texture: false, textureSource: false });
    },
  };
}

export const STAGE_ASPECTS = Object.freeze(Object.keys(ASPECTS));
