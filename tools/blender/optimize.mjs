// Shrinks the Blender export: welds vertices and stores them as small integers
// (KHR_mesh_quantization, which three.js reads natively - no decoder needed).
//   node tools/blender/optimize.mjs raw.glb src/assets/freebike.glb
import { NodeIO } from '@gltf-transform/core';
import { KHRONOS_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, quantize, weld } from '@gltf-transform/functions';

const [src, out] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(KHRONOS_EXTENSIONS);
const doc = await io.read(src);
await doc.transform(weld(), quantize({ quantizePosition: 12, quantizeNormal: 8, quantizeColor: 8 }), prune({ keepAttributes: true }));
await io.write(out, doc);
