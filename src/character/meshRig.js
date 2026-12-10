/**
 * meshRig.js
 *
 * 2D mesh-warp rig (simple linear blend skinning) for a photo character.
 * Subdivides the photo into a grid mesh and deforms vertices based on bone
 * rotations derived from pose angles.
 *
 * API is compatible with the previous puppet rig:
 *   createMeshRig({ texture, pins, options }) -> { container, applyPose, resetPose, destroy, ... }
 */

import { Container, MeshPlane, Graphics } from 'pixi.js';

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
function dist(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }
function angleDeg(a, b) { return Math.atan2(b.y - a.y, b.x - a.x) * (180 / Math.PI); }
function toRad(deg) { return (deg * Math.PI) / 180; }
function mid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
function lerp(a, b, t) { return a + (b - a) * t; }

function rotatePoint(point, origin, radians) {
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: origin.x + dx * cos - dy * sin, y: origin.y + dx * sin + dy * cos };
}

function ensurePins(pins) {
  const d = {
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
  return { ...d, ...(pins || {}) };
}

function px(p, w, h) { return { x: p.x * w, y: p.y * h }; }

function closestPointOnSegment(p, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abLen2 = abx * abx + aby * aby;
  if (abLen2 < 1e-6) return { point: { ...a }, t: 0 };
  let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / abLen2;
  t = clamp(t, 0, 1);
  return { point: { x: a.x + abx * t, y: a.y + aby * t }, t };
}

function distanceToSegment(p, a, b) {
  const { point } = closestPointOnSegment(p, a, b);
  return dist(p, point);
}

export function createMeshRig({ texture, pins, options = {} }) {
  const p = ensurePins(pins);
  const imgW = texture.width || texture.source?.width || 512;
  const imgH = texture.height || texture.source?.height || 512;

  const P = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, px(v, imgW, imgH)]));
  P.shoulder_center = mid(P.left_shoulder, P.right_shoulder);
  P.hip_center = P.hip_center || mid(P.left_hip, P.right_hip);

  const root = new Container();
  root.label = 'character-mesh-rig';

  // Mesh resolution (higher = smoother, more CPU)
  const segX = options.segmentsX ?? 18;
  const segY = options.segmentsY ?? 28;
  const plane = new MeshPlane({ texture, verticesX: segX, verticesY: segY });
  plane.width = imgW;
  plane.height = imgH;
  root.addChild(plane);

  const debugGfx = new Graphics();
  debugGfx.visible = !!options.showDebug;
  root.addChild(debugGfx);

  // Bone definitions (parent-child)
  const bones = [
    { name: 'torso', a: 'hip_center', b: 'shoulder_center', parent: null },
    { name: 'head', a: 'neck', b: 'head', parent: 'torso' },
    { name: 'leftUpperArm', a: 'left_shoulder', b: 'left_elbow', parent: 'torso' },
    { name: 'leftForearm', a: 'left_elbow', b: 'left_wrist', parent: 'leftUpperArm' },
    { name: 'rightUpperArm', a: 'right_shoulder', b: 'right_elbow', parent: 'torso' },
    { name: 'rightForearm', a: 'right_elbow', b: 'right_wrist', parent: 'rightUpperArm' },
    { name: 'leftThigh', a: 'left_hip', b: 'left_knee', parent: 'torso' },
    { name: 'leftCalf', a: 'left_knee', b: 'left_ankle', parent: 'leftThigh' },
    { name: 'rightThigh', a: 'right_hip', b: 'right_knee', parent: 'torso' },
    { name: 'rightCalf', a: 'right_knee', b: 'right_ankle', parent: 'rightThigh' },
  ];

  const boneByName = Object.fromEntries(bones.map((b) => [b.name, b]));
  for (const bone of bones) {
    bone.aPt = { ...P[bone.a] };
    bone.bPt = { ...P[bone.b] };
    bone.restAngle = angleDeg(bone.aPt, bone.bPt);
    bone.length = Math.max(1, dist(bone.aPt, bone.bPt));
  }

  // Access vertex buffer.
  const pos = plane.geometry.getBuffer('aPosition');
  // Pixi v8 MeshPlane stores positions in local mesh coords.
  const original = new Float32Array(pos.data.length);
  original.set(pos.data);

  // Precompute vertex bone weights.
  const vertCount = original.length / 2;
  const weights = new Array(vertCount);

  function boneInfluence(v, bone) {
    const d = distanceToSegment(v, bone.aPt, bone.bPt);
    // Influence radius based on bone length.
    const radius = Math.max(40, bone.length * 0.75);
    const w = Math.exp(-(d * d) / (2 * radius * radius));
    // Slight bias toward the bone's segment area.
    return w;
  }

  for (let i = 0; i < vertCount; i++) {
    const vx = original[i * 2];
    const vy = original[i * 2 + 1];
    const v = { x: vx, y: vy };

    // Compute raw weights.
    const raw = bones.map((bone) => ({ name: bone.name, w: boneInfluence(v, bone) }));

    // Add a weak torso/root anchor so far-away pixels don't fly off.
    raw.push({ name: '__root__', w: 0.12 });

    // Keep top 3 bones for performance/stability.
    raw.sort((a, b) => b.w - a.w);
    const top = raw.slice(0, 4);
    const sum = top.reduce((s, x) => s + x.w, 0) || 1;
    weights[i] = top.map((x) => ({ name: x.name, w: x.w / sum }));
  }

  function boneTransformForAngle(name, targetAngle) {
    const bone = boneByName[name];
    if (!bone || targetAngle == null) return 0;
    return toRad(targetAngle - bone.restAngle);
  }

  function computeBoneWorldRotations(angles) {
    // Returns rotation delta (radians) per bone in world space.
    const rot = {};
    // Torso
    const torsoTarget = angles?.torso?.angle != null ? angles.torso.angle : (angles?.torso?.tilt != null ? (-90 + angles.torso.tilt) : null);
    rot.torso = boneTransformForAngle('torso', torsoTarget);

    const headTarget = angles?.head?.angle ?? null;
    rot.head = headTarget != null ? boneTransformForAngle('head', headTarget) : rot.torso;

    // Arms
    rot.leftUpperArm = angles?.leftArm?.upperAngle != null ? boneTransformForAngle('leftUpperArm', angles.leftArm.upperAngle) : rot.torso;
    rot.leftForearm = angles?.leftArm?.forearmAngle != null ? boneTransformForAngle('leftForearm', angles.leftArm.forearmAngle) : rot.leftUpperArm;
    rot.rightUpperArm = angles?.rightArm?.upperAngle != null ? boneTransformForAngle('rightUpperArm', angles.rightArm.upperAngle) : rot.torso;
    rot.rightForearm = angles?.rightArm?.forearmAngle != null ? boneTransformForAngle('rightForearm', angles.rightArm.forearmAngle) : rot.rightUpperArm;

    // Legs
    rot.leftThigh = angles?.leftLeg?.thighAngle != null ? boneTransformForAngle('leftThigh', angles.leftLeg.thighAngle) : 0;
    rot.leftCalf = angles?.leftLeg?.calfAngle != null ? boneTransformForAngle('leftCalf', angles.leftLeg.calfAngle) : rot.leftThigh;
    rot.rightThigh = angles?.rightLeg?.thighAngle != null ? boneTransformForAngle('rightThigh', angles.rightLeg.thighAngle) : 0;
    rot.rightCalf = angles?.rightLeg?.calfAngle != null ? boneTransformForAngle('rightCalf', angles.rightLeg.calfAngle) : rot.rightThigh;

    return rot;
  }

  function computeJointPositions(rot) {
    // Compute rotated pivots/joints via FK so child bones follow.
    const j = {};
    j.hip_center = { ...P.hip_center };
    j.left_hip = rotatePoint(P.left_hip, P.hip_center, rot.torso);
    j.right_hip = rotatePoint(P.right_hip, P.hip_center, rot.torso);
    j.neck = rotatePoint(P.neck, P.hip_center, rot.torso);
    j.left_shoulder = rotatePoint(P.left_shoulder, P.hip_center, rot.torso);
    j.right_shoulder = rotatePoint(P.right_shoulder, P.hip_center, rot.torso);
    j.shoulder_center = rotatePoint(P.shoulder_center, P.hip_center, rot.torso);

    // Arms
    j.left_elbow = {
      x: j.left_shoulder.x + (rotatePoint(P.left_elbow, P.left_shoulder, rot.leftUpperArm).x - P.left_shoulder.x),
      y: j.left_shoulder.y + (rotatePoint(P.left_elbow, P.left_shoulder, rot.leftUpperArm).y - P.left_shoulder.y),
    };
    j.left_wrist = {
      x: j.left_elbow.x + (rotatePoint(P.left_wrist, P.left_elbow, rot.leftForearm).x - P.left_elbow.x),
      y: j.left_elbow.y + (rotatePoint(P.left_wrist, P.left_elbow, rot.leftForearm).y - P.left_elbow.y),
    };
    j.right_elbow = {
      x: j.right_shoulder.x + (rotatePoint(P.right_elbow, P.right_shoulder, rot.rightUpperArm).x - P.right_shoulder.x),
      y: j.right_shoulder.y + (rotatePoint(P.right_elbow, P.right_shoulder, rot.rightUpperArm).y - P.right_shoulder.y),
    };
    j.right_wrist = {
      x: j.right_elbow.x + (rotatePoint(P.right_wrist, P.right_elbow, rot.rightForearm).x - P.right_elbow.x),
      y: j.right_elbow.y + (rotatePoint(P.right_wrist, P.right_elbow, rot.rightForearm).y - P.right_elbow.y),
    };

    // Legs
    j.left_knee = {
      x: j.left_hip.x + (rotatePoint(P.left_knee, P.left_hip, rot.leftThigh).x - P.left_hip.x),
      y: j.left_hip.y + (rotatePoint(P.left_knee, P.left_hip, rot.leftThigh).y - P.left_hip.y),
    };
    j.left_ankle = {
      x: j.left_knee.x + (rotatePoint(P.left_ankle, P.left_knee, rot.leftCalf).x - P.left_knee.x),
      y: j.left_knee.y + (rotatePoint(P.left_ankle, P.left_knee, rot.leftCalf).y - P.left_knee.y),
    };
    j.right_knee = {
      x: j.right_hip.x + (rotatePoint(P.right_knee, P.right_hip, rot.rightThigh).x - P.right_hip.x),
      y: j.right_hip.y + (rotatePoint(P.right_knee, P.right_hip, rot.rightThigh).y - P.right_hip.y),
    };
    j.right_ankle = {
      x: j.right_knee.x + (rotatePoint(P.right_ankle, P.right_knee, rot.rightCalf).x - P.right_knee.x),
      y: j.right_knee.y + (rotatePoint(P.right_ankle, P.right_knee, rot.rightCalf).y - P.right_knee.y),
    };

    j.head = rotatePoint(P.head, P.neck, rot.head);
    // but neck moved with torso; adjust head relative to moved neck
    j.head = {
      x: j.neck.x + (rotatePoint(P.head, P.neck, rot.head).x - P.neck.x),
      y: j.neck.y + (rotatePoint(P.head, P.neck, rot.head).y - P.neck.y),
    };

    return j;
  }

  function transformByBone(v, boneName, rot, joints) {
    // Transform point v by the bone's rotation around its pivot (using FK joint positions).
    switch (boneName) {
      case 'torso': return rotatePoint(v, P.hip_center, rot.torso);
      case 'head': {
        // head follows neck movement + head rotation
        const moved = { x: v.x + (joints.neck.x - P.neck.x), y: v.y + (joints.neck.y - P.neck.y) };
        return rotatePoint(moved, joints.neck, rot.head - rot.torso);
      }
      case 'leftUpperArm': {
        const moved = { x: v.x + (joints.left_shoulder.x - P.left_shoulder.x), y: v.y + (joints.left_shoulder.y - P.left_shoulder.y) };
        return rotatePoint(moved, joints.left_shoulder, rot.leftUpperArm - rot.torso);
      }
      case 'leftForearm': {
        // move by shoulder delta + upper arm rotation, then forearm rotation around moved elbow
        const afterUpper = rotatePoint({ x: v.x + (joints.left_shoulder.x - P.left_shoulder.x), y: v.y + (joints.left_shoulder.y - P.left_shoulder.y) }, joints.left_shoulder, rot.leftUpperArm - rot.torso);
        return rotatePoint(afterUpper, joints.left_elbow, rot.leftForearm - rot.leftUpperArm);
      }
      case 'rightUpperArm': {
        const moved = { x: v.x + (joints.right_shoulder.x - P.right_shoulder.x), y: v.y + (joints.right_shoulder.y - P.right_shoulder.y) };
        return rotatePoint(moved, joints.right_shoulder, rot.rightUpperArm - rot.torso);
      }
      case 'rightForearm': {
        const afterUpper = rotatePoint({ x: v.x + (joints.right_shoulder.x - P.right_shoulder.x), y: v.y + (joints.right_shoulder.y - P.right_shoulder.y) }, joints.right_shoulder, rot.rightUpperArm - rot.torso);
        return rotatePoint(afterUpper, joints.right_elbow, rot.rightForearm - rot.rightUpperArm);
      }
      case 'leftThigh': {
        const moved = { x: v.x + (joints.left_hip.x - P.left_hip.x), y: v.y + (joints.left_hip.y - P.left_hip.y) };
        return rotatePoint(moved, joints.left_hip, rot.leftThigh - rot.torso);
      }
      case 'leftCalf': {
        const afterThigh = rotatePoint({ x: v.x + (joints.left_hip.x - P.left_hip.x), y: v.y + (joints.left_hip.y - P.left_hip.y) }, joints.left_hip, rot.leftThigh - rot.torso);
        return rotatePoint(afterThigh, joints.left_knee, rot.leftCalf - rot.leftThigh);
      }
      case 'rightThigh': {
        const moved = { x: v.x + (joints.right_hip.x - P.right_hip.x), y: v.y + (joints.right_hip.y - P.right_hip.y) };
        return rotatePoint(moved, joints.right_hip, rot.rightThigh - rot.torso);
      }
      case 'rightCalf': {
        const afterThigh = rotatePoint({ x: v.x + (joints.right_hip.x - P.right_hip.x), y: v.y + (joints.right_hip.y - P.right_hip.y) }, joints.right_hip, rot.rightThigh - rot.torso);
        return rotatePoint(afterThigh, joints.right_knee, rot.rightCalf - rot.rightThigh);
      }
      case '__root__':
      default:
        return v;
    }
  }

  function applyPose(angles) {
    if (!angles) return;
    const rot = computeBoneWorldRotations(angles);
    const joints = computeJointPositions(rot);

    const data = pos.data;
    for (let i = 0; i < vertCount; i++) {
      const ox = original[i * 2];
      const oy = original[i * 2 + 1];
      const v = { x: ox, y: oy };
      let nx = 0;
      let ny = 0;
      const ws = weights[i];
      for (let k = 0; k < ws.length; k++) {
        const w = ws[k];
        const tv = transformByBone(v, w.name, rot, joints);
        nx += tv.x * w.w;
        ny += tv.y * w.w;
      }
      data[i * 2] = nx;
      data[i * 2 + 1] = ny;
    }
    pos.update();
  }

  function resetPose() {
    pos.data.set(original);
    pos.update();
  }

  function setDebug(visible) {
    debugGfx.visible = !!visible;
    debugGfx.clear();
    if (!visible) return;
    debugGfx.setStrokeStyle({ width: 2, color: 0xffcf5a, alpha: 0.9 });
    for (const bone of bones) {
      debugGfx.moveTo(bone.aPt.x, bone.aPt.y);
      debugGfx.lineTo(bone.bPt.x, bone.bPt.y);
    }
    debugGfx.stroke();
  }

  function destroy() {
    try { root.destroy({ children: true }); } catch { /* ignore */ }
  }

  // Apply neutral pose once.
  resetPose();

  return {
    container: root,
    parts: {}, // compat
    applyPose,
    resetPose,
    setDebug,
    getDefaultAngles() {
      const out = {};
      for (const b of bones) out[b.name] = b.restAngle;
      return out;
    },
    destroy,
  };
}
