/**
 * watermarkOverlay.js
 * Renders a corner studio logo and optional choreography credit badge.
 */

import { Container, Text, Graphics } from 'pixi.js';

export function createWatermarkOverlay({ text = 'Dance Motion Studio', credit = '', visible = true } = {}) {
  const container = new Container();
  container.label = 'watermark';
  container.zIndex = 1000;
  container.visible = visible;

  const bg = new Graphics();
  const label = new Text({
    text,
    style: {
      fontFamily: 'Arial, sans-serif',
      fontSize: 28,
      fill: 0xffffff,
      fontWeight: '700',
    },
  });
  label.alpha = 0.85;

  const creditLabel = new Text({
    text: credit ? `Choreo: ${credit}` : '',
    style: {
      fontFamily: 'Arial, sans-serif',
      fontSize: 20,
      fill: 0xffffff,
      fontWeight: '500',
    },
  });
  creditLabel.alpha = 0.8;

  container.addChild(bg);
  container.addChild(label);
  container.addChild(creditLabel);

  function layout(stageWidth, stageHeight, margin = 24) {
    label.position.set(margin, stageHeight - margin - label.height - (credit ? creditLabel.height + 6 : 0));
    creditLabel.position.set(margin, stageHeight - margin - creditLabel.height);

    bg.clear();
    const padX = 10;
    const padY = 8;
    const w = Math.max(label.width, creditLabel.width) + padX * 2;
    const h = label.height + (credit ? creditLabel.height + 6 : 0) + padY * 2;
    const x = margin - padX;
    const y = stageHeight - margin - h + padY;
    bg.roundRect(x, y, w, h, 8);
    bg.fill({ color: 0x000000, alpha: 0.28 });
  }

  return {
    container,
    layout,
    setVisible(v) { container.visible = !!v; },
    setText(t) { label.text = t; },
    setCredit(c) {
      credit = c || '';
      creditLabel.text = credit ? `Choreo: ${credit}` : '';
    },
    destroy() { container.destroy({ children: true }); },
  };
}
