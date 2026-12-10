/**
 * multiDancer.js
 * Manages multiple character rigs on stage and feeds them the same pose frame.
 */

export function createMultiDancer({ world }) {
  const dancers = [];

  function addDancer(rig) {
    if (!rig) return null;
    dancers.push(rig);
    if (world && rig.container && !rig.container.parent) {
      world.addChild(rig.container);
    }
    return rig;
  }

  function removeDancer(rig) {
    const i = dancers.indexOf(rig);
    if (i >= 0) dancers.splice(i, 1);
    if (rig?.container?.parent) rig.container.parent.removeChild(rig.container);
    try { rig?.destroy?.(); } catch {}
    return rig;
  }

  function clear() {
    for (const rig of [...dancers]) removeDancer(rig);
    dancers.length = 0;
  }

  function applyFrame(frame, anglesForFrame) {
    const angles = typeof anglesForFrame === 'function'
      ? anglesForFrame(frame)
      : (anglesForFrame || frame?.angles || null);
    for (const rig of dancers) {
      rig.applyPose?.(angles);
    }
  }

  function getDancers() {
    return [...dancers];
  }

  return {
    addDancer,
    removeDancer,
    applyFrame,
    clear,
    getDancers,
    get count() { return dancers.length; },
  };
}
