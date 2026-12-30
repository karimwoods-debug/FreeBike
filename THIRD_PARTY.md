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
How a front looks, trees, where vehicles and food carts stand, landmark models and the MRT trains are our own additions.
Signs use plain lettering, no logos.

## Parked vehicles (`src/vehicles/`, `src/ultra/assets/vehicles.bin`)

Taken from the collection [sim-models-pack1](https://github.com/ibnuyahya/sim-models-pack1), which lists every model below under
[Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/). **Changed by us** with `tools/vehicles/build.mjs`: hidden
parts, badges that were separate pieces, plates and the taxi sign removed, shapes simplified, textures shrunk, repainted in the game. The makers do not endorse Poly Pedal,
and neither do the vehicle brands.

| Model | Made by |
| --- | --- |
| [Toyota Kijang Innova 2.0 G (2011–2013)](https://sketchfab.com/3d-models/2011-13-toyota-kijang-innova-20-g-tgn40-3069bcbb3ee843a0bd2aa148c7a43130) | [boiled fish](https://sketchfab.com/iwak.rebus) |
| [Toyota Kijang Krista Kapsul (2000)](https://sketchfab.com/3d-models/updated-2000-toyota-kijang-krista-78ec7505556d4e0b82da4600d6220983) | [untitled.vvti](https://sketchfab.com/iwak.rebus) |
| [Toyota Kijang Pikap Bak Terbuka (2000)](https://sketchfab.com/3d-models/2000-toyota-kijang-pickup-with-krista-kits-e0d83888e5004018bf62757a1297f5c4) | [untitled.vvti](https://sketchfab.com/iwak.rebus) |
| [Taksi Daihatsu Xenia Nusantara](https://sketchfab.com/3d-models/xenia-taxi-8ea8919757b14b978dc50cec7cc4d3cf) | [untitled.vvti](https://sketchfab.com/iwak.rebus) |
| [Suzuki Karimun Kotak DX (1999)](https://sketchfab.com/3d-models/1999-suzuki-karimun-dxwagon-r-wide-6624ba695a2d4ed2a552ea4cb88f857e) | [untitled.vvti](https://sketchfab.com/iwak.rebus) |
| [Low Poly 2013 Toyota HiAce](https://sketchfab.com/3d-models/low-poly-2013-toyota-hiace-f83b4ed4d8534efb81def77b6c1b642d) | [Alvin.Woodly](https://sketchfab.com/Alvin.Woodly) |
| [Suzuki Carry Minivan Klasik](https://sketchfab.com/3d-models/suzuki-carry-minivan-5c0007c0c6ed4d298b8c80646efa09d2) | [ProPolyModels](https://sketchfab.com/ProPolyModels) |
| [Mitsubishi L300 Pikap Bak Terbuka](https://sketchfab.com/3d-models/l300-pickup-24e13a998f2b4944aa2d9a680c837981) | [Han66st](https://sketchfab.com/Han66st) |
| [Skutik Honda Vario Indonesia](https://sketchfab.com/3d-models/vario-psx-style-han66st-6c67aa3f3c60455ba12780f442c65a81) | [Han66st](https://sketchfab.com/Han66st) |
| [Honda PCX](https://sketchfab.com/3d-models/honda-pcx-cb4b2c153e204b88bd3848af1157eb47) | [DevanirGrau](https://sketchfab.com/devanirgrau) |
| [Yamaha Exciter 150 2019](https://sketchfab.com/3d-models/yamaha-exciter-150-2019-5fab390cf6a04acbb6483ef96df7ba27) | [PhamDucDuy](https://sketchfab.com/phamgamer36) |
| [Skuter Klasik Vespa SS180](https://sketchfab.com/3d-models/vespa-ss180-v091-eada9dfb586b4f638282935c0eacc963) | [graphix](https://sketchfab.com/graphix) |
| [Honda Super cub](https://sketchfab.com/3d-models/honda-super-cub-9ce554228fc746c89f6d02b995f43c41) | [Aleksandr Sagidullin](https://sketchfab.com/jintrim3) |

The bakso cart and the market stall come from [Roblox-short-skill](https://github.com/Nbill27/Roblox-short-skill) (MIT licence), toned down and simplified.

```
MIT License

Copyright (c) 2026 elbilll and contributors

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
# in an empty folder, with pyarrow, shapely, networkx, numpy and pillow installed; T=<repo>/tools/real-routes
python $T/get.py theme=buildings/type=building/ bld        # then transportation/segment: roads, base/land_cover: cover,
python $T/heights.py puncak; python $T/satellite.py puncak YT,YU   # also places/place: places, base/water: water; jakarta too
python $T/dem.py                                           # base/land_use: landuse, base/infrastructure: infra
python $T/route.py puncak && python $T/pack.py puncak <repo>/src/real   # the same for jakarta
python tools/ultra/textures.py <poly haven + ambientcg folder> src/ultra/assets <ez-tree>/src/lib/assets
node tools/vehicles/build.mjs <folder with the .glb files> src/vehicles/vehicles.bin src/ultra/assets/vehicles.bin src/vehicles/vehicles.webp
node   tools/ultra/trees.mjs   <ez-tree lib folder> src/ultra/assets/trees.glb
python tools/ultra/people.py   <makehuman>/makehuman/data <vrm-avatar-maker>/web/assets <work dir>
python tools/ultra/kit.py      <work dir> src/ultra/assets
node   tools/ultra/people.mjs  <work dir>/people_raw.glb src/ultra/assets/people.glb   # then copy <work dir>/{skin,hair,eye}_*.webp
FREEBIKE_DETAIL=2 python tools/blender/build_models.py raw.glb && node tools/blender/optimize.mjs raw.glb src/ultra/assets/bikes.glb
```
