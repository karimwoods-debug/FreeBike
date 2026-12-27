/**
 * Grows the Ultra trees with ez-tree (MIT, github.com/dgreenheck/ez-tree) and
 * writes them as one small GLB: node "oak_1" holds the meshes "bark" and "leaf".
 *
 * usage: node trees.mjs <ez-tree src/lib folder with a stubbed textures.js> <out.glb>
 */
import { rolldown } from 'rolldown';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, quantize, weld } from '@gltf-transform/functions';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const [, , LIB, OUT] = process.argv;
const root = process.cwd();
const bundle = await rolldown({
  input: path.resolve(LIB, 'index.js'),
  resolve: { alias: { three: path.resolve(root, 'node_modules/three/build/three.module.js') } },
  logLevel: 'silent',
});
const file = path.join(tmpdir(), `ez-${process.pid}.mjs`);
await bundle.write({ file, format: 'esm' });
const { Tree } = await import(pathToFileURL(file));

/** name, preset, metres tall, leaf atlas cell, option tweaks */
const TREES = [
  ['oak_1', 'Oak Medium', 11, 2, { seed: 35729, leaves: { count: 6, size: 5.4 }, branch: { sections: { 0: 6, 1: 4, 2: 2, 3: 1 }, segments: { 0: 7, 1: 4, 2: 3, 3: 3 } } }],
  ['oak_2', 'Oak Medium', 9, 2, { seed: 812, leaves: { count: 6, size: 5.6 }, branch: { children: { 0: 7, 1: 3, 2: 3 }, sections: { 0: 6, 1: 4, 2: 2, 3: 1 }, segments: { 0: 7, 1: 4, 2: 3, 3: 3 } } }],
  ['aspen_1', 'Aspen Medium', 12, 1, { leaves: { count: 9, size: 5.2 }, branch: { children: { 0: 13, 1: 4 }, sections: { 0: 9, 1: 4, 2: 3 }, segments: { 0: 7, 1: 3, 2: 3 } } }],
  ['pine_1', 'Pine Medium', 14, 3, { leaves: { count: 11, size: 3.6 }, branch: { children: { 0: 62 }, sections: { 0: 10, 1: 3 }, segments: { 0: 7, 1: 3 } } }],
  ['pine_2', 'Pine Medium', 10, 3, { seed: 501, leaves: { count: 12, size: 3.7 }, branch: { children: { 0: 52 }, start: { 1: 0.1 }, length: { 0: 42, 1: 20 }, sections: { 0: 8, 1: 3 }, segments: { 0: 7, 1: 3 } } }],
  ['bush_1', 'Bush 1', 1.9, 0, { leaves: { count: 3, size: 5.6 }, branch: { sections: { 0: 2, 1: 3, 2: 2, 3: 1 }, segments: { 0: 3, 1: 3, 2: 3, 3: 3 } } }],
];

const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene();
const merge = (a, b) => {
  for (const [k, v] of Object.entries(b)) v && typeof v === 'object' ? merge((a[k] ??= {}), v) : (a[k] = v);
};

for (const [name, preset, height, cell, tweak] of TREES) {
  const t = new Tree();
  t.loadPreset(preset);
  merge(t.options, tweak);
  t.generate();
  const node = doc.createNode(name);
  scene.addChild(node);
  const { branches, leaves } = t;
  let top = 0;
  for (let i = 1; i < leaves.verts.length; i += 3) top = Math.max(top, leaves.verts[i]);
  const k = height / top;
  // Crown centre: leaf normals point away from it, so the whole crown shades like one soft volume.
  const c = [0, 0, 0];
  for (let i = 0; i < leaves.verts.length; i++) c[i % 3] += leaves.verts[i] / (leaves.verts.length / 3);
  let R = 0;
  for (let i = 0; i < leaves.verts.length; i += 3) R = Math.max(R, Math.hypot(leaves.verts[i] - c[0], leaves.verts[i + 2] - c[2]));
  const conifer = preset.startsWith('Pine');
  const nor = [];
  const shade = []; // darker inside the crown and towards its bottom
  for (let i = 0; i < leaves.verts.length; i += 3) {
    const [x, y, z] = [leaves.verts[i], leaves.verts[i + 1], leaves.verts[i + 2]];
    const cy = conifer ? y - R * 0.35 : c[1];
    const r = conifer ? R * Math.max(0.15, 1 - y / top) + 0.5 : R;
    const v = [x - c[0], (y - cy) * (conifer ? 0.7 : 1), z - c[2]];
    const len = Math.hypot(...v) || 1;
    nor.push(v[0] / len, v[1] / len, v[2] / len);
    const depth = Math.min(1, (conifer ? Math.hypot(v[0], v[2]) : len) / r);
    const a = Math.min(1, 0.32 + 0.6 * depth * depth + 0.22 * Math.max(0, v[1] / len));
    shade.push(a, a, a, 1);
  }
  // Cells of the 2x2 leaf atlas (row 0 = top in image space).
  const uv = leaves.uvs.map((u, i) => (i % 2 ? (1 - u + Math.floor(cell / 2)) / 2 : (u + (cell % 2)) / 2));
  const prim = (mat, pos, normal, uvs, idx, col) => {
    const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
    const p = doc.createPrimitive()
      .setMaterial(doc.createMaterial(mat))
      .setAttribute('POSITION', acc('VEC3', new Float32Array(pos.map((v) => v * k))))
      .setAttribute('NORMAL', acc('VEC3', new Float32Array(normal)))
      .setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(uvs)))
      .setIndices(acc('SCALAR', new Uint16Array(idx)));
    if (col) p.setAttribute('COLOR_0', acc('VEC4', new Float32Array(col)));
    node.addChild(doc.createNode(mat).setMesh(doc.createMesh(mat).addPrimitive(p)));
  };
  prim('bark', branches.verts, branches.normals, branches.uvs, branches.indices);
  prim('leaf', leaves.verts, nor, uv, leaves.indices, shade);
  console.log(name, 'bark tris', branches.indices.length / 3, 'leaf tris', leaves.indices.length / 3, 'crown', (R * k).toFixed(1), 'trunk', (t.options.branch.radius[0] * k).toFixed(2));
}

await doc.transform(prune({ keepAttributes: true, keepLeaves: true }), weld(), quantize({ quantizePosition: 13, quantizeTexcoord: 12, quantizeNormal: 8, quantizeColor: 8, quantizationVolume: 'mesh' }));
await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(OUT, doc);
