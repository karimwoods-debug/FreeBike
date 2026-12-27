/**
 * Shrinks people_raw.glb and adds a light version of every mesh ("<name>_lo")
 * for rivals and shadows, and dresses the women in hijabs (hijab.mjs).   node tools/ultra/people.mjs people_raw.glb out.glb
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, quantize, simplifyPrimitive, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { addHijab } from './hijab.mjs';

const [src, out] = process.argv.slice(2);
await MeshoptSimplifier.ready;
const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(src);
for (const id of ['amara', 'elin']) addHijab(doc, id);
await doc.transform(weld());
const RATIO = { skin: 0.3, cloth: 0.2, hair: 0.55, hijab: 0.35, eye: 1 };
for (const node of doc.getRoot().listNodes()) {
  const mesh = node.getMesh();
  if (!mesh || mesh.getName().endsWith('_lo')) continue;
  const kind = mesh.getName().split('_')[1];
  const hi = mesh.listPrimitives()[0];
  const lo = hi.clone();
  if (RATIO[kind] < 1) simplifyPrimitive(lo, { simplifier: MeshoptSimplifier, ratio: RATIO[kind], error: 0.02 });
  const m2 = doc.createMesh(`${mesh.getName()}_lo`).addPrimitive(lo);
  node.getParentNode().addChild(doc.createNode(`${mesh.getName()}_lo`).setMesh(m2).setSkin(node.getSkin()));
  console.log(mesh.getName(), hi.getIndices().getCount() / 3, '->', lo.getIndices().getCount() / 3);
}
await doc.transform(prune({ keepAttributes: true, keepExtras: true, keepLeaves: true }), quantize({ quantizePosition: 14, quantizeTexcoord: 13, quantizeNormal: 10, quantizeColor: 8, quantizeWeight: 8 }));
await new NodeIO().registerExtensions(ALL_EXTENSIONS).write(out, doc);
