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

## Real roads (`src/real/`)

Made by `tools/real-routes/` from open data, simplified and reshaped for the game:

- **Roads, buildings, land use**: [Overture Maps](https://overturemaps.org) release 2026-12-16.0. Contains data from
  © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under the
  [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/), and buildings and land cover from other
  [Overture sources](https://docs.overturemaps.org/attribution/). The files in `src/real/` are a derived database, offered under the same licence (ODbL 1.0).
- **Building heights**: [Google Open Buildings 2.5D Temporal Dataset](https://sites.research.google/gr/open-buildings/temporal/)
  (June 2023), used under the ODbL 1.0.
- **Roof and ground colours**: contains modified Copernicus Sentinel data (Sentinel-2, 2023–2025).
- **Heights**: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) by Mapzen / Tilezen on AWS;
  [sources and attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) (SRTM and others).

Building footprints, streets, rivers, flyovers, crossings, bus stops, footbridges and the names on signs are map data.
How a front looks, trees, parked bikes and cars, food carts, landmark models and the MRT trains are our own additions.
Signs use plain lettering, no logos.

## Rebuilding the assets

```bash
# in an empty folder, with pyarrow, shapely, networkx, numpy and pillow installed; T=<repo>/tools/real-routes
python $T/get.py theme=buildings/type=building/ bld        # then transportation/segment: roads, base/land_cover: cover,
python $T/heights.py puncak; python $T/satellite.py puncak YT,YU   # also places/place: places, base/water: water; jakarta too
python $T/dem.py                                           # base/land_use: landuse, base/infrastructure: infra
python $T/route.py puncak && python $T/pack.py puncak <repo>/src/real   # the same for jakarta
python tools/ultra/textures.py <poly haven + ambientcg folder> src/ultra/assets <ez-tree>/src/lib/assets
node   tools/ultra/trees.mjs   <ez-tree lib folder> src/ultra/assets/trees.glb
python tools/ultra/people.py   <makehuman>/makehuman/data <vrm-avatar-maker>/web/assets <work dir>
python tools/ultra/kit.py      <work dir> src/ultra/assets
node   tools/ultra/people.mjs  <work dir>/people_raw.glb src/ultra/assets/people.glb   # then copy <work dir>/{skin,hair,eye}_*.webp
FREEBIKE_DETAIL=2 python tools/blender/build_models.py raw.glb && node tools/blender/optimize.mjs raw.glb src/ultra/assets/bikes.glb
```
