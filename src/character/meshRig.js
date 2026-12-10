/**
 * meshRig.js
 *
 * 2D mesh-warp rig (LBS-style) for a photo character.
 * Improved weighting reduces torso pinching when arms cross.
 * For best results, remove background before building the rig.
 */

import { Container, MeshPlane, Graphics } from 'pixi.js';

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
function dist(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }
function angleDeg(a, b) { return Math.atan2(b.y - a.y, b.x - a.x) * (180 / Math.PI); }
function toRad(deg) { return (deg * Math.PI) / 180; }
function mid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }

function rotatePoint(point, origin, radians) {
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { x: origin.x + dx * cos - dy * sin, y: origin.y + dx * sin + dy * cos };
}

function ensurePins(pins) {
  const d = {
    head: { x: 0.5, y: 0.12 }, neck: { x: 0.5, y: 0.22 },
    left_shoulder: { x: 0.42, y: 0.26 }, right_shoulder: { x: 0.58, y: 0.26 },
    left_elbow: { x: 0.34, y: 0.42 }, right_elbow: { x: 0.66, y: 0.42 },
    left_wrist: { x: 0.28, y: 0.56 }, right_wrist: { x: 0.72, y: 0.56 },
    hip_center: { x: 0.5, y: 0.52 },
    left_hip: { x: 0.44, y: 0.54 }, right_hip: { x: 0.56, y: 0.54 },
    left_knee: { x: 0.43, y: 0.72 }, right_knee: { x: 0.57, y: 0.72 },
    left_ankle: { x: 0.42, y: 0.92 }, right_ankle: { x: 0.58, y: 0.92 },
  };
  return { ...d, ...(pins || {}) };
}

function px(p, w, h) { return { x: p.x * w, y: p.y * h }; }

function distanceToSegment(p, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abLen2 = abx * abx + aby * aby;
  if (abLen2 < 1e-6) return dist(p, a);
  let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / abLen2;
  t = clamp(t, 0, 1);
  return dist(p, { x: a.x + abx * t, y: a.y + aby * t });
}

function sideSign(name) {
  if (name.startsWith('left')) return -1;
  if (name.startsWith('right')) return 1;
  return 0;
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

  const segX = options.segmentsX ?? 24;
  const segY = options.segmentsY ?? 34;
  const plane = new MeshPlane({ texture, verticesX: segX, verticesY: segY });
  plane.width = imgW;
  plane.height = imgH;
  root.addChild(plane);

  const debugGfx = new Graphics();
  debugGfx.visible = !!options.showDebug;
  root.addChild(debugGfx);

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

  const pos = plane.geometry.getBuffer('aPosition');
  const original = new Float32Array(pos.data.length);
  original.set(pos.data);

  const vertCount = original.length / 2;
  const weights = new Array(vertCount);

  const torsoTop = Math.min(P.neck.y, P.shoulder_center.y);
  const torsoBottom = Math.max(P.hip_center.y, P.left_hip.y, P.right_hip.y);
  const torsoWidth = Math.max(dist(P.left_shoulder, P.right_shoulder), dist(P.left_hip, P.right_hip), imgW * 0.2);

  function regionBias(v, bone) {
    const side = sideSign(bone.name);
    const centerX = P.hip_center.x;
    let bias = 1;
    if (side !== 0) {
      const dx = v.x - centerX;
      // Strongly prevent arm/leg bones from affecting opposite side.
      if (Math.sign(dx) !== side && Math.abs(dx) > torsoWidth * 0.12) bias *= 0.05;
      // Keep arm influence away from torso core.
      if ((bone.name.includes('Arm') || bone.name.includes('Forearm')) && Math.abs(dx) < torsoWidth * 0.18) bias *= 0.2;
    }
    if (bone.name === 'head') {
      if (v.y > P.neck.y + imgH * 0.06) bias *= 0.08;
    } else if (bone.name === 'torso') {
      if (v.y >= torsoTop - imgH * 0.05 && v.y <= torsoBottom + imgH * 0.1) bias *= 1.6;
    } else if (bone.name.includes('Arm') || bone.name.includes('Forearm')) {
      if (v.y < P.neck.y - imgH * 0.04 || v.y > P.hip_center.y + imgH * 0.18) bias *= 0.2;
      // Arm vertices should mostly be outside torso core.
      if (Math.abs(v.x - centerX) < torsoWidth * 0.2 && v.y > P.shoulder_center.y && v.y < P.hip_center.y) bias *= 0.08;
    } else if (bone.name.includes('Thigh') || bone.name.includes('Calf')) {
      if (v.y < P.hip_center.y - imgH * 0.04) bias *= 0.18;
    }
    return bias;
  }

  function boneInfluence(v, bone) {
    const d = distanceToSegment(v, bone.aPt, bone.bPt);
    // Smaller radii for arms to avoid grabbing torso pixels.
    const radiusMul = bone.name === 'torso' ? 0.95 : (bone.name.includes('Arm') || bone.name.includes('Forearm')) ? 0.5 : 0.65;
    const radius = Math.max(24, bone.length * radiusMul);
    return Math.exp(-(d * d) / (2 * radius * radius)) * regionBias(v, bone);
  }

  for (let i = 0; i < vertCount; i++) {
    const v = { x: original[i * 2], y: original[i * 2 + 1] };
    const raw = bones.map((bone) => ({ name: bone.name, w: boneInfluence(v, bone) }));
    raw.push({ name: '__root__', w: 0.1 });

    // Strong torso anchor in the body core to prevent waist pinching.
    if (v.y >= torsoTop && v.y <= torsoBottom && Math.abs(v.x - P.hip_center.x) < torsoWidth * 0.38) {
      const torso = raw.find((r) => r.name === 'torso'); if (torso) torso.w *= 2.4;
      const rootW = raw.find((r) => r.name === '__root__'); if (rootW) rootW.w *= 1.5;
      for (const r of raw) {
        if (r.name.includes('Arm') || r.name.includes('Forearm')) r.w *= 0.25;
      }
    }

    raw.sort((a, b) => b.w - a.w);
    const top = raw.slice(0, 4).filter((x) => x.w > 0.0001);
    const sum = top.reduce((s, x) => s + x.w, 0) || 1;
    weights[i] = top.map((x) => ({ name: x.name, w: x.w / sum }));
  }

  function boneTransformForAngle(name, targetAngle) {
    const bone = boneByName[name];
    if (!bone || targetAngle == null) return 0;
    return toRad(targetAngle - bone.restAngle);
  }

  function computeBoneWorldRotations(angles) {
    const rot = {};
    const torsoTarget = angles?.torso?.angle != null ? angles.torso.angle : (angles?.torso?.tilt != null ? (-90 + angles.torso.tilt) : null);
    rot.torso = boneTransformForAngle('torso', torsoTarget);
    const headTarget = angles?.head?.angle ?? null;
    rot.head = headTarget != null ? boneTransformForAngle('head', headTarget) : rot.torso;
    rot.leftUpperArm = angles?.leftArm?.upperAngle != null ? boneTransformForAngle('leftUpperArm', angles.leftArm.upperAngle) : rot.torso;
    rot.leftForearm = angles?.leftArm?.forearmAngle != null ? boneTransformForAngle('leftForearm', angles.leftArm.forearmAngle) : rot.leftUpperArm;
    rot.rightUpperArm = angles?.rightArm?.upperAngle != null ? boneTransformForAngle('rightUpperArm', angles.rightArm.upperAngle) : rot.torso;
    rot.rightForearm = angles?.rightArm?.forearmAngle != null ? boneTransformForAngle('rightForearm', angles.rightArm.forearmAngle) : rot.rightUpperArm;
    rot.leftThigh = angles?.leftLeg?.thighAngle != null ? boneTransformForAngle('leftThigh', angles.leftLeg.thighAngle) : 0;
    rot.leftCalf = angles?.leftLeg?.calfAngle != null ? boneTransformForAngle('leftCalf', angles.leftLeg.calfAngle) : rot.leftThigh;
    rot.rightThigh = angles?.rightLeg?.thighAngle != null ? boneTransformForAngle('rightThigh', angles.rightLeg.thighAngle) : 0;
    rot.rightCalf = angles?.rightLeg?.calfAngle != null ? boneTransformForAngle('rightCalf', angles.rightLeg.calfAngle) : rot.rightThigh;
    return rot;
  }

  function computeJointPositions(rot) {
    const j = {};
    j.hip_center = { ...P.hip_center };
    j.left_hip = rotatePoint(P.left_hip, P.hip_center, rot.torso);
    j.right_hip = rotatePoint(P.right_hip, P.hip_center, rot.torso);
    j.neck = rotatePoint(P.neck, P.hip_center, rot.torso);
    j.left_shoulder = rotatePoint(P.left_shoulder, P.hip_center, rot.torso);
    j.right_shoulder = rotatePoint(P.right_shoulder, P.hip_center, rot.torso);
    j.left_elbow = { x: j.left_shoulder.x + (rotatePoint(P.left_elbow, P.left_shoulder, rot.leftUpperArm).x - P.left_shoulder.x), y: j.left_shoulder.y + (rotatePoint(P.left_elbow, P.left_shoulder, rot.leftUpperArm).y - P.left_shoulder.y) };
    j.left_wrist = { x: j.left_elbow.x + (rotatePoint(P.left_wrist, P.left_elbow, rot.leftForearm).x - P.left_elbow.x), y: j.left_elbow.y + (rotatePoint(P.left_wrist, P.left_elbow, rot.leftForearm).y - P.left_elbow.y) };
    j.right_elbow = { x: j.right_shoulder.x + (rotatePoint(P.right_elbow, P.right_shoulder, rot.rightUpperArm).x - P.right_shoulder.x), y: j.right_shoulder.y + (rotatePoint(P.right_elbow, P.right_shoulder, rot.rightUpperArm).y - P.right_shoulder.y) };
    j.right_wrist = { x: j.right_elbow.x + (rotatePoint(P.right_wrist, P.right_elbow, rot.rightForearm).x - P.right_elbow.x), y: j.right_elbow.y + (rotatePoint(P.right_wrist, P.right_elbow, rot.rightForearm).y - P.right_elbow.y) };
    j.left_knee = { x: j.left_hip.x + (rotatePoint(P.left_knee, P.left_hip, rot.leftThigh).x - P.left_hip.x), y: j.left_hip.y + (rotatePoint(P.left_knee, P.left_hip, rot.leftThigh).y - P.left_hip.y) };
    j.left_ankle = { x: j.left_knee.x + (rotatePoint(P.left_ankle, P.left_knee, rot.leftCalf).x - P.left_knee.x), y: j.left_knee.y + (rotatePoint(P.left_ankle, P.left_knee, rot.leftCalf).y - P.left_knee.y) };
    j.right_knee = { x: j.right_hip.x + (rotatePoint(P.right_knee, P.right_hip, rot.rightThigh).x - P.right_hip.x), y: j.right_hip.y + (rotatePoint(P.right_knee, P.right_hip, rot.rightThigh).y - P.right_hip.y) };
    j.right_ankle = { x: j.right_knee.x + (rotatePoint(P.right_ankle, P.right_knee, rot.rightCalf).x - P.right_knee.x), y: j.right_knee.y + (rotatePoint(P.right_ankle, P.right_knee, rot.rightCalf).y - P.right_knee.y) };
    return j;
  }

  function transformByBone(v, boneName, rot, joints) {
    switch (boneName) {
      case 'torso': return rotatePoint(v, P.hip_center, rot.torso);
      case 'head': {
        const moved = { x: v.x + (joints.neck.x - P.neck.x), y: v.y + (joints.neck.y - P.neck.y) };
        return rotatePoint(moved, joints.neck, rot.head - rot.torso);
      }
      case 'leftUpperArm': {
        const moved = { x: v.x + (joints.left_shoulder.x - P.left_shoulder.x), y: v.y + (joints.left_shoulder.y - P.left_shoulder.y) };
        return rotatePoint(moved, joints.left_shoulder, rot.leftUpperArm - rot.torso);
      }
      case 'leftForearm': {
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
      let nx = 0, ny = 0;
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
    try { root.destroy({ children: true }); } catch {}
  }

  resetPose();

  return {
    container: root,
    parts: {},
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
