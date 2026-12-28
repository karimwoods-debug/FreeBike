/** Street furniture and other small things, each a handful of triangles. All face `yaw`: x along it, z towards the viewer. */
import * as THREE from 'three';
import { KIND } from './real-materials';
import type { Solid } from './solid';

const M = new THREE.Matrix4();
const local = (x: number, y: number, z: number, yaw: number) => {
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  return (a: number, up: number, b: number): [number, number, number] => [x + a * c + b * s, y + up, z - a * s + b * c];
};
const rod = (s: Solid, p: [number, number, number], h: number, r: number, n = 6) => s.add(new THREE.CylinderGeometry(r, r, h, n, 1, true), M.makeTranslation(p[0], p[1] + h / 2, p[2]));

export function tank(s: Solid, x: number, y: number, z: number, color: string) {
  s.paint('#6d7072');
  for (const [a, b] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) s.box(x + a, y, z + b, 0.08, 1.6, 0.08, 0);
  s.paint(color).add(new THREE.CylinderGeometry(0.62, 0.62, 1.25, 10), M.makeTranslation(x, y + 2.2, z));
  s.add(new THREE.ConeGeometry(0.62, 0.3, 10), M.makeTranslation(x, y + 2.95, z));
}

export function ac(s: Solid, x: number, z: number, y: number, yaw: number) {
  s.paint('#dadcd8').box(x, y, z, 0.85, 0.6, 0.34, yaw);
  const p = local(x, y, z, yaw)(-0.08, 0.08, 0.18);
  s.paint('#4a4e50').box(p[0], p[1], p[2], 0.44, 0.44, 0.02, yaw);
}

const BIKE = ['#b3262b', '#1d1f22', '#2456a0', '#e4e4e0', '#3c4043', '#7a1f2b'];
export function motorbike(s: Solid, x: number, y: number, z: number, yaw: number, r: number) {
  const at = local(x, y, z, yaw);
  const wheel = (b: number) => s.paint('#17181a').add(new THREE.CylinderGeometry(0.29, 0.29, 0.1, 10).rotateZ(Math.PI / 2), new THREE.Matrix4().makeRotationY(yaw).setPosition(...at(0, 0.29, b)));
  wheel(-0.62);
  wheel(0.62);
  s.paint(BIKE[Math.floor(r * BIKE.length)]);
  s.box(...at(0, 0.35, -0.38), 0.3, 0.38, 0.75, yaw).box(...at(0, 0.3, 0.42), 0.34, 0.68, 0.16, yaw).box(...at(0, 0.3, 0.1), 0.22, 0.12, 0.6, yaw);
  s.paint('#141516').box(...at(0, 0.73, -0.35), 0.27, 0.1, 0.8, yaw).box(...at(0, 1, 0.4), 0.66, 0.05, 0.06, yaw);
}

const CARS = ['#e6e7e6', '#1f2124', '#8f9498', '#b9bcbe', '#5a1f24', '#2a3f5c'];
/** The family van every street is full of. */
export function car(s: Solid, x: number, y: number, z: number, yaw: number, r: number) {
  const at = local(x, y, z, yaw);
  const c = CARS[Math.floor(r * CARS.length)];
  s.paint(c).box(...at(0, 0.28, 0), 1.68, 0.68, 4.2, yaw);
  s.paint('#20282d', KIND.gold).box(...at(0, 0.96, -0.35), 1.5, 0.62, 2.9, yaw);
  s.paint(c).box(...at(0, 1.56, -0.4), 1.46, 0.08, 2.6, yaw);
  s.paint('#141516');
  for (const [a, b] of [[-0.78, 1.3], [0.78, 1.3], [-0.78, -1.3], [0.78, -1.3]]) s.add(new THREE.CylinderGeometry(0.32, 0.32, 0.2, 10).rotateZ(Math.PI / 2), new THREE.Matrix4().makeRotationY(yaw).setPosition(...at(a, 0.32, b)));
}

/** Food cart under a tarpaulin, with a bench. */
export function stall(s: Solid, x: number, y: number, z: number, yaw: number, r: number) {
  const at = local(x, y, z, yaw);
  const tarp = ['#2b62b0', '#d2642a', '#2f8a4e', '#c7b23a'][Math.floor(r * 4)];
  s.paint('#7c5a3a').box(...at(0, 0.5, 0), 1.7, 0.5, 0.75, yaw);
  s.paint('#b9d2d8', KIND.gold).box(...at(0, 1, 0), 1.6, 0.62, 0.6, yaw);
  s.paint('#e8e4d6').box(...at(0, 1.62, 0), 1.8, 0.08, 0.85, yaw);
  s.paint('#6a6e70');
  for (const [a, b] of [[-1.5, -1], [1.5, -1], [1.5, 1.4], [-1.5, 1.4]]) s.box(...at(a, 0, b), 0.05, b > 0 ? 2.2 : 2.5, 0.05, yaw);
  s.paint(tarp, KIND.metal);
  s.quad(at(-1.7, 2.15, 1.6), at(1.7, 2.15, 1.6), at(1.7, 2.55, -1.2), at(-1.7, 2.55, -1.2), 3.4, 0, 2.8);
  s.paint('#8a6a48').box(...at(0, 0.4, 1), 1.8, 0.06, 0.28, yaw);
}

export function palm(s: Solid, x: number, y: number, z: number, h: number, turn: number) {
  s.paint('#85735c');
  const lean = 0.06;
  let p = [x, y - 0.3, z];
  for (let k = 1; k <= 4; k++) {
    const t = k / 4;
    const q = [x + Math.cos(turn) * h * lean * t * t * 2, y + h * t, z + Math.sin(turn) * h * lean * t * t * 2];
    const [r0, r1] = [0.2 - 0.02 * k, 0.18 - 0.02 * k];
    for (let i = 0; i < 5; i++) {
      const [a, b] = [(i / 5) * 6.283, ((i + 1) / 5) * 6.283];
      s.quad([p[0] + Math.cos(b) * r0, p[1], p[2] + Math.sin(b) * r0], [p[0] + Math.cos(a) * r0, p[1], p[2] + Math.sin(a) * r0], [q[0] + Math.cos(a) * r1, q[1], q[2] + Math.sin(a) * r1], [q[0] + Math.cos(b) * r1, q[1], q[2] + Math.sin(b) * r1], 0.3, 0, h / 4);
    }
    p = q;
  }
  for (let i = 0; i < 11; i++) {
    const a = turn + (i / 11) * 6.283;
    const up = i % 2 ? 0.75 : 0.2;
    s.paint(i % 3 ? '#4d7f2c' : '#6a9438', KIND.leaf);
    frond(s, p, a, up, 2.9 + (i % 3) * 0.3, 0.42);
  }
}
/** A drooping leaf folded along its middle. */
function frond(s: Solid, p: number[], a: number, up: number, len: number, wide: number) {
  const [c, n] = [Math.cos(a), Math.sin(a)];
  let last: number[][] | null = null;
  for (let k = 0; k <= 4; k++) {
    const t = k / 4;
    const [out, h] = [len * t * (1 - 0.18 * t), up * len * t * 0.75 - len * 0.72 * t * t];
    const w = wide * Math.sin(Math.min(1, t * 1.15 + 0.12) * Math.PI) + 0.02;
    const mid = [p[0] + c * out, p[1] + h, p[2] + n * out];
    const row = [[mid[0] - n * w, mid[1] - w * 0.45, mid[2] + c * w], mid, [mid[0] + n * w, mid[1] - w * 0.45, mid[2] - c * w]];
    if (last) {
      s.quad(last[1], last[0], row[0], row[1], w, 0, 1);
      s.quad(last[2], last[1], row[1], row[2], w, 0, 1);
    }
    last = row;
  }
}

export function banana(s: Solid, x: number, y: number, z: number, turn: number) {
  s.paint('#8f9a55');
  rod(s, [x, y, z], 1.9, 0.13, 5);
  for (let i = 0; i < 7; i++) {
    s.paint(i % 2 ? '#7fae3a' : '#699a33', KIND.leaf);
    frond(s, [x, y + 1.85, z], turn + i * 0.95, 1.15, 1.9 + (i % 3) * 0.25, 0.34);
  }
}

/** Bus shelter: roof, bench and the blue stop sign. */
export function busStop(s: Solid, x: number, y: number, z: number, yaw: number) {
  const at = local(x, y, z, yaw);
  s.paint('#5b6468');
  for (const a of [-2.2, 2.2]) s.box(...at(a, 0, -0.6), 0.1, 2.6, 0.1, yaw);
  s.paint('#1d5fa8').box(...at(0, 2.55, 0), 5, 0.14, 1.8, yaw);
  s.paint('#9fb6bf', KIND.gold).box(...at(0, 0.5, -0.65), 4.3, 1.8, 0.05, yaw);
  s.paint('#a9adae').box(...at(0, 0.42, -0.3), 3.6, 0.08, 0.4, yaw);
  s.paint('#c9ccca').box(...at(3.1, 0, 0.3), 0.08, 2.9, 0.08, yaw);
  s.paint('#1b4fa0').box(...at(3.1, 2.3, 0.3), 0.7, 0.7, 0.06, yaw);
}

/** Traffic light on an arm over the lane. Faces z. */
export function signal(s: Solid, x: number, y: number, z: number, yaw: number, arm: number) {
  const at = local(x, y, z, yaw);
  s.paint('#e0b62a');
  rod(s, at(0, 0, 0), 5.8, 0.1, 8);
  s.box(...at(arm / 2, 5.6, 0), Math.abs(arm), 0.12, 0.12, yaw);
  for (const [a, h] of [[arm, 4.9], [0, 2.6]]) {
    s.paint('#17191a').box(...at(a, h, 0.12), 0.42, 1.2, 0.26, yaw);
    ['#3a1010', '#3a3008', '#35e06a'].forEach((c, i) => s.paint(c, i === 2 ? KIND.glow : KIND.plain).box(...at(a, h + 0.86 - i * 0.37, 0.27), 0.24, 0.24, 0.04, yaw));
  }
}

/** Covered footbridge across the whole road (half width w), with stairs down both sides. */
export function footbridge(s: Solid, x: number, y: number, z: number, yaw: number, w: number) {
  const at = local(x, y, z, yaw);
  const H = 5.7;
  const L = w + 4;
  s.paint('#8f979a').box(...at(0, H, 0), L * 2, 0.4, 3, yaw);
  for (const b of [-1.45, 1.45]) {
    s.paint('#2f6f9f').box(...at(0, H + 0.4, b), L * 2, 1, 0.07, yaw);
    s.paint('#c5cacb');
    for (let a = -L; a <= L; a += 4) s.box(...at(a, H + 0.4, b), 0.1, 2.5, 0.1, yaw);
  }
  s.paint('#c8cccd', KIND.metal).box(...at(0, H + 2.9, 0), L * 2 + 0.6, 0.12, 3.5, yaw);
  for (const e of [-1, 1]) {
    s.paint('#a8adae');
    s.box(...at(e * (L - 0.8), 0, 0), 0.7, H, 0.7, yaw);
    const [a, b] = [at(e * (L - 1), H + 0.2, 1.5), at(e * (L + 1), H + 0.2, 1.5)];
    const [c, d] = [at(e * (L - 1), 0, 13), at(e * (L + 1), 0, 13)];
    s.quad(...((e > 0 ? [c, d, b, a] : [d, c, a, b]) as [number[], number[], number[], number[]]), 2, 0, 12);
    s.paint('#2f6f9f');
    for (const [p, q] of [[a, c], [b, d]]) s.quad(q, p, [p[0], p[1] + 1, p[2]], [q[0], q[1] + 1, q[2]], 12, 0, 1);
  }
}
