# Third-party assets

Used by the Ultra preset (`src/ultra/assets/`).

| What | Source | Licence |
| ---- | ------ | ------- |
| Rider bodies, faces, skins, eyes, hair, eyebrows | [MakeHuman](http://www.makehumancommunity.org/) by the MakeHuman team; skins, hair and brows as packaged by [vrm-avatar-maker](https://github.com/ffunch/vrm-avatar-maker) | CC0 |
| Grass, asphalt, plaster, roof tile and slate textures | [ambientCG](https://ambientcg.com/) | CC0 |
| Meadow, gravel, rock, stone and plank textures; sky photo | [Poly Haven](https://polyhaven.com/) | CC0 |
| Trees, bark and leaf textures | [EZ-Tree](https://github.com/dgreenheck/ez-tree) by Daniel Greenheck | MIT, below |

Faces are generated characters, not real people. The kit textures, hijabs, bikes, helmets and houses are original to this project.

## EZ-Tree

```
MIT License

Copyright (c) 2024 Daniel Greenheck

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Rebuilding the assets

```bash
python tools/ultra/textures.py <poly haven + ambientcg folder> src/ultra/assets <ez-tree>/src/lib/assets
node   tools/ultra/trees.mjs   <ez-tree lib folder> src/ultra/assets/trees.glb
python tools/ultra/people.py   <makehuman>/makehuman/data <vrm-avatar-maker>/web/assets <work dir>
python tools/ultra/kit.py      <work dir> src/ultra/assets
node   tools/ultra/people.mjs  <work dir>/people_raw.glb src/ultra/assets/people.glb   # then copy <work dir>/{skin,hair,eye}_*.webp
FREEBIKE_DETAIL=2 python tools/blender/build_models.py raw.glb && node tools/blender/optimize.mjs raw.glb src/ultra/assets/bikes.glb
```
