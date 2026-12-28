import * as THREE from 'three';
import { KIND } from './real-materials';

/** Collects triangles for the "solid" material. */
export class Solid {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  f: number[] = [];
  color = new THREE.Color();
  kind: number = KIND.plain;
  seed = 0;
  height = 0;

  paint(color: THREE.ColorRepresentation, kind: number = KIND.plain, seed = 0, height = 0) {
    this.color.set(color);
    this.kind = kind;
    this.seed = seed;
    this.height = height;
    return this;
  }
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.col.push(this.color.r, this.color.g, this.color.b);
    this.uv.push(u, v);
    this.f.push(this.kind, this.seed, this.height);
  }
  tri(a: number[], b: number[], c: number[], uv: number[]) {
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    this.vert(a[0], a[1], a[2], nx, ny, nz, uv[0], uv[1]);
    this.vert(b[0], b[1], b[2], nx, ny, nz, uv[2], uv[3]);
    this.vert(c[0], c[1], c[2], nx, ny, nz, uv[4], uv[5]);
  }
  quad(a: number[], b: number[], c: number[], d: number[], u: number, v0: number, v1: number, u0 = 0) {
    this.tri(a, b, c, [u0, v0, u0 + u, v0, u0 + u, v1]);
    this.tri(a, c, d, [u0, v0, u0 + u, v1, u0, v1]);
  }
  /** Any three.js shape, placed by a matrix. */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4) {
    const q = g.index ? g.toNonIndexed() : g;
    q.applyMatrix4(m);
    const [p, n] = [q.attributes.position, q.attributes.normal];
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      this.vert(x, y, z, n.getX(i), n.getY(i), n.getZ(i), x + z, y);
    }
    if (q !== g) q.dispose();
    g.dispose();
    return this;
  }
  /** Box standing on (x, y, z), turned to face `yaw`. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, yaw: number) {
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    const at = (a: number, b: number, up: number) => [x + a * c + b * s, y + up, z - a * s + b * c];
    const [p, q, r, t] = [at(-w / 2, d / 2, 0), at(w / 2, d / 2, 0), at(w / 2, -d / 2, 0), at(-w / 2, -d / 2, 0)];
    const [p1, q1, r1, t1] = [at(-w / 2, d / 2, h), at(w / 2, d / 2, h), at(w / 2, -d / 2, h), at(-w / 2, -d / 2, h)];
    this.quad(p, q, q1, p1, w, 0, h);
    this.quad(q, r, r1, q1, d, 0, h);
    this.quad(r, t, t1, r1, w, 0, h);
    this.quad(t, p, p1, t1, d, 0, h);
    this.quad(p1, q1, r1, t1, w, 0, d);
    return this;
  }
  mesh(mat: THREE.Material) {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aF', new THREE.Float32BufferAttribute(this.f, 3));
    const m = new THREE.Mesh(g, mat);
    m.castShadow = m.receiveShadow = true;
    return m;
  }
}
