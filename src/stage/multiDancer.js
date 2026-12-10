/**
 * multiDancer.js
 * Manages multiple character rigs on stage and feeds them the same timestamped
 * pose frame for synchronized group choreography.
 */

export function createMultiDancer({ stage }) {
  const dancers = [];

  return {
    addDancer(rig) {
      dancers.push(rig);
      return rig;
    },
    removeDancer(rig) {
      const i = dancers.indexOf(rig);
      if (i >= 0) dancers.splice(i, 1);
    },
    applyFrame(frame) {
      for (const rig of dancers) {
        rig.applyPose?.(frame?.angles ?? null);
      }
    },
    clear() {
      dancers.length = 0;
    },
    get count() {
      return dancers.length;
    },
  };
}
