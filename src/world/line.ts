/** The line of a real road, decoded from a file made by tools/real-routes/pack.py. */
export interface RealFile {
  n: number;
  x: number;
  y: number;
  z: number;
  geo: string;
  /** Places along the way: name, metres from the start. */
  stops: [string, number][];
  marks: Record<string, number | number[]>;
  /** Elevated railway over the road, from and to. */
  viaduct?: number[];
  stations?: [string, number][];
}

/** One way, start to turning point, sampled every 2 m down the middle of the road. */
export interface RealLine {
  n: number;
  length: number;
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  /** Unit vector to the left. */
  lx: Float32Array;
  lz: Float32Array;
  /** How far left of the middle people ride. */
  s: Float32Array;
  /** Half the width of the road. */
  w: Float32Array;
}

const SUB = 5;

export function decodeLine(f: RealFile): RealLine {
  const raw = Uint8Array.from(atob(f.geo), (c) => c.charCodeAt(0));
  const d = new Int8Array(raw.buffer);
  const N = f.n;
  const run = (k: number, first: number, q: number) => {
    const out = new Float32Array(N);
    let v = first;
    for (let i = 0; i < N; i++) out[i] = (v += d[k * N + i]) * q;
    return out;
  };
  const px = run(0, f.x, 0.1);
  const pz = run(1, f.z, 0.1);
  const py = run(2, f.y, 0.02);
  const ps = Float32Array.from(d.subarray(3 * N, 4 * N), (v) => v * 0.2);
  const pw = Float32Array.from(raw.subarray(4 * N, 5 * N), (v) => v * 0.2);
  const n = (N - 1) * SUB + 1;
  const curve = (p: Float32Array) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.min(N - 2, Math.floor(i / SUB));
      const t = i / SUB - k;
      const [a, b, c, e] = [p[Math.max(0, k - 1)], p[k], p[k + 1], p[Math.min(N - 1, k + 2)]];
      out[i] = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - e + t * (3 * (b - c) + e - a)));
    }
    return out;
  };
  const line: RealLine = { n, length: (n - 1) * 2, x: curve(px), y: curve(py), z: curve(pz), s: curve(ps), w: curve(pw), lx: new Float32Array(n), lz: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 2);
    const b = Math.min(n - 1, i + 2);
    const dx = line.x[b] - line.x[a];
    const dz = line.z[b] - line.z[a];
    const l = Math.hypot(dx, dz) || 1;
    line.lx[i] = dz / l;
    line.lz[i] = -dx / l;
  }
  return line;
}

/** There on the left, round the turning circle, back on the other side and round again: a closed lap. */
export function lapOf(l: RealLine, part?: [number, number]) {
  const [first, last] = part ? [part[0] >> 1, Math.min(l.n - 1, part[1] >> 1)] : [0, l.n - 1];
  const x: number[] = [];
  const y: number[] = [];
  const z: number[] = [];
  const at: number[] = [];
  const put = (i: number, ox: number, oz: number) => {
    x.push(l.x[i] + ox);
    y.push(l.y[i]);
    z.push(l.z[i] + oz);
    at.push(i * 2);
  };
  const leg = (from: number, to: number, side: number) => {
    const dir = Math.sign(to - from);
    for (let i = from; i !== to + dir; i += dir) put(i, l.lx[i] * l.s[i] * side, l.lz[i] * l.s[i] * side);
  };
  const turn = (i: number, side: number) => {
    const steps = 24;
    for (let k = 1; k < steps; k++) {
      const a = (k / steps) * Math.PI;
      // From one side of the road, round its end, to the other.
      const c = Math.cos(a) * l.s[i] * side;
      const f = Math.sin(a) * l.s[i] * side;
      put(i, l.lx[i] * c - l.lz[i] * f, l.lz[i] * c + l.lx[i] * f);
    }
  };
  leg(first, last, 1);
  turn(last, 1);
  leg(last, first, -1);
  turn(first, -1);
  return { x, y, z, at };
}
