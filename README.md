# Poly Pedal

*Called FreeBike until version 0.25. The repository, its web address, the Firebase project and the `freebike.*` storage keys keep the old name: renaming the keys would lose riders' saved progress.*

A lightweight, **fully offline** indoor cycling app in the spirit of Zwift: ride a
low-poly 3D world with your smart trainer, power meter, cadence sensor and heart-rate
strap. The low-poly models are made in Blender and tuned to run smoothly on ordinary Android phones and tablets.

![Poly Pedal screenshot](docs/screenshot.jpg)

## Features

- **Bluetooth LE sensors** using standard profiles, so **Magene** gear works
  (T300 / T110 trainers, P505 / PES power meters, S3+ speed/cadence, H64 / H303 HR)
  along with Wahoo, Tacx, Elite, Saris, JetBlack, Garmin, Stages, Favero and others:
  - **FTMS** (0x1826): smart trainer power, cadence, speed, plus **ERG** and **SIM** control
  - **Cycling Power** (0x1818): power meters, and older trainers that don't do FTMS
  - **CSC** (0x1816): speed / cadence sensors
  - **Heart Rate** (0x180D)
  - Pair several at once. Dedicated sensors beat trainer-reported values
    (power meter > trainer power, etc.). Dropped connections reconnect automatically.
- **Sensor settings & calibration** (from the menu or the pause screen):
  - per-device live values, packet rate, battery, manufacturer / model / firmware, and the features each device reports
  - event log plus raw packet view, for troubleshooting
  - choose which device supplies power, cadence, HR and speed
  - wheel circumference, power correction factor, cadence smoothing and cadence timeout
  - trainer: resistance and ERG test, **spin-down calibration**, reset
  - power meter: **zero offset** and **crank length** (when the device supports them)
- **Virtual power** for riders without a power meter or smart trainer:
  - with a wheel-speed sensor, power is estimated from a classic trainer resistance curve (fluid, magnetic, wind or rollers)
  - with only a cadence sensor, it falls back to a cadence-based estimate
  - estimated power is marked "(est.)" in the HUD
- **SIM mode**: the trainer gets the road gradient, scaled by an adjustable *trainer difficulty*.
- **ERG workouts**: Sweet Spot, VO2max, Endurance and a Ramp test, all relative to your FTP.
- **Coach**: pick a goal (endurance and fat burning, pace, or VO2max), rides a week and minutes per ride. It makes a weekly plan, starts with a fitness test that sets your FTP, gets harder or easier depending on how your rides go, eases off every fourth week, and talks you through each session (the phone's own voice). Targets are watts with a power meter, or rpm with only a cadence sensor. With a heart-rate sensor and your maximum heart rate it also warns when to ease off. All worked out on the device from the ride history (`src/coach.ts`).
- **Realistic virtual speed** from power, weight, grade, rolling resistance and aero drag, with **drafting**.
- **Pacer bots** at 2.5 to 4.2 W/kg to ride with.
- **Two real roads in Indonesia**, there and back, built from open map, satellite and elevation data (`src/world/real.ts`), with the real buildings, side streets and names beside them:
  - **Ciawi – Puncak Pass**: 24 km and about 1,000 m up past Cisarua, the Gunung Mas tea fields and Masjid Atta'awun, then all the way down again
  - **Cinere – Monas**: 19 km each way, under the MRT line past Fatmawati and Blok M, along Sudirman and Thamrin, around Bundaran HI
  - set off from any of the places on the way; the land, buildings and real tower heights stream in as you ride, and it all works offline

  ![Puncak](docs/puncak.jpg)
  ![Sudirman](docs/jakarta.jpg)
- **Ride with others** (needs a free account): with friends, or in an **open ride** with anyone on the same road, up to 8 together. Add people you meet as friends, or hide them.
- **Critter Valley**, a bright creature-filled world (original design):
  - dirt paths, meadows, flowers, tall grass, round trees, a windmill and a colourful village
  - five species of low-poly creatures (Leafhop, Emberpup, Bubblet, Puffwing, Mossback) that hop around and watch you ride by
  - ride close to one to befriend it (🐾 counter, chime, total on the ride summary)

  ![Critter Valley](docs/critter-valley.jpg)
- **Item Race** play mode (any route; pick it under *Play mode* on the menu): race the four bots to a chequered finish line, kart-style
  - length: 3 km, 5 km or a full lap. Rivals Easy, Normal or Hard (bots ride at 58–108 % of your FTP, with mild rubber-banding)
  - ride through rows of spinning item crystals to fill your item slot, then tap the big **USE** button (or press F / Enter):
    - ⚡ **Turbo Nectar**: extra power for 4 s
    - 🌰 **Seed Shot**: homes in on the next rider ahead and knocks them back
    - 🫧 **Bubble Shield**: blocks the next hit
    - 🟣 **Slime Puddle**: dropped behind you; whoever rides through it slips
  - riders further back get more boosts and shots. Bots use items too
  - on a smart trainer you *feel* it: resistance drops while boosted and rises when you're hit
  - race HUD: place, distance to go, item slot, live standings with effects; results table on the summary

  - item crystals stand in columns of light and shatter; turbo pops a wheelie and burns a track into the road; seeds fly with a lock-on marker on their target and spin the victim round; slime splats your screen (never over your numbers)
  ![Item Race](docs/item-race.jpg)
- **Critter Chase** play mode in Critter Valley (pick it under *Play mode* on the menu):
  - every minute or so a stampede of critters starts 35 m behind you; stay ahead for 35 s to escape
  - if they catch you, the ride ends
  - the herd rides with the same physics as you, at a share of your FTP that grows each wave (Easy 55–90 %, Normal 70–105 %, Hard 85–125 %), so it's fair on climbs and scales with fitness
  - HUD bar with the gap and time left, warning countdown, footsteps that get louder as they close in, and the camera pulls back to show the herd

  ![Critter Chase](docs/critter-chase.jpg)
- **Credits and the Garage**: every ride earns credits to spend on bikes and gear
  - 40 per km, 0.3 per metre climbed, 0.5 per kJ, plus bonuses: race places (up to 300, more for longer or harder races), hits landed, stampedes escaped, creatures befriended, workouts completed. An hour at 200 W is roughly 1,600
  - simulator / on-screen power earns a quarter; debug shortcuts cancel the bonuses
  - six bikes, four extra wheelsets, five helmets and six kits, previewed live in 3D, with paint choices for each bike you own
  - gear changes weight, air drag or rolling resistance a little (under 10% for the best of everything). Rivals and the critter herd don't get your gear, so upgrades are a real edge
  - stored on the device; clearing the browser's site data resets it

  ![Garage](docs/garage.jpg)
- **Speed response** setting (Realistic, Responsive or Arcade): how quickly your on-screen speed follows your pedalling
- **3 procedurally generated routes** (flat to alpine) with hills, lakes, forests, hamlets,
  snowy mountains, start/finish and KOM arches. The terrain is generated from a seed; the trees, houses and other models come from one 0.5 MB file.
- HUD with power (3 s avg), avg power, cadence, HR, speed, distance, grade, elevation profile, minimap and rider standings.
- 4 camera views (chase, high chase, side, first-person).
- **Ride history**, plus **TCX export** for Strava, Garmin Connect, intervals.icu and TrainingPeaks.
- **Game / video / audio settings**:
  - Game: rider and HUD options, power averaging, auto-pause, number of bots
  - Video: resolution, pixelated upscaling, view distance, FOV, frame-rate cap and scenery detail
  - Audio: everything is generated on the device, no sound files: wind, road and freewheel, a voice for each critter species, hoofbeats and chase drums that follow the herd's distance, item sounds that come from where they happen, workout beeps and a lap chime, with volume controls
- **Simulator mode** for trying it without hardware.
  - on-screen −25 W / +25 W (hold to repeat) and a **⚡ sprint** button (hold); keys: ↑/↓ (Shift for ±50 W) and S to sprint
- **On-screen power when sensors go quiet:** if sensors are paired but none sends data (5 s at the start, 15 s mid-ride), the same controls appear, starting at 0 W, marked *NO SENSOR DATA*. They hide again when data comes back.
- **Debug tools** (Settings → Game → Debug tools) add a 🐞 button in rides with:
  - live values: what's driving the rider, raw sensor readings and sources, device status, seconds without data, speed/grade, auto-pause and chase state
  - *Manual power* (override the sensors with the on-screen controls)
  - *+500 m* skip
  - *Stampede now* and *End stampede* in Critter Chase
- **Help and About** screen, from the menu and the pause screen (`src/ui/info.ts`), with the version and an update check. The version comes from `package.json`; raise it with each release.
- Installable **PWA** that works completely offline after the first load. It keeps the screen awake while you ride.

### Detailed street houses (trial)

The route *Cisarua street test* rides 900 m of the real road and back. The 300 m in the middle use `src/world/facade.ts`: walls with real openings, shop interiors, balconies, verandas, eaves, awnings, fences, drains and plants, fitted to each mapped footprint. In Ultra, the full road *Ciawi – Puncak Pass* has the same houses all the way, and *Cinere – Monas* has rows of shophouses (`src/world/ruko.ts`), where every owner has their own front (`fineUltra` in `src/world/route.ts`). Other presets keep the lighter buildings there. Houses more than about 120 m away use a simpler version. In Ultra it is late afternoon after rain, with scanned tile, board and plaster surfaces from the existing download.

Chain minimarkets (`src/world/minimart.ts`) stand under their mapped names on both real roads, in the chains' colours with plain lettering and no logos.

## Graphics / performance

A typical frame is about 45-105 draw calls and 100-140k triangles:

- **trees and rocks** use a detailed model near the camera and a simple one further away; anything behind you or beyond the fog is skipped (`src/world/fields.ts`)
- **grass, flowers and roadside posts** are only drawn for the stretch of road around the rider, and sway in the vertex shader
- **soft shading is baked in**: Blender ray-casts ambient occlusion into vertex colours, so models need no textures and no shadow maps
- **shiny paint and metal** use a small shader trick (gloss stored per vertex), not an environment map
- each rider is about 10 meshes; houses, mountains and clouds are merged; the sky is drawn last so hidden pixels cost nothing
- **automatic resolution** lowers the render size (never below 60%) when frames get slow, and raises it again when there's headroom

| Preset | Resolution | Use |
| ------ | ---------- | --- |
| Smooth (default) | 600p | most phones/tablets |
| PS2 | 448p, chunky pixels | the retro look |
| Low | 360p, fewer trees, no grass, shorter fog | old / low-end Android |
| High | native res (≤2× DPR), more trees and grass | desktops, flagship tablets |
| Ultra | 720p, 4x antialiasing, 30 fps cap | newer phones |

### Ultra

![Ultra preset on Lakeside Loop](docs/ultra.jpg)

An optional preset with sun shadows, sky reflections, textured surfaces, dense grass, leafy trees,
lake reflections, ambient occlusion, realistic riders (pick yours in Settings → Video), light shafts, mist over the lake, clear-coated bike paint and slight motion blur. Each route
has its own mood (`src/ultra/moods.ts`): Lakeside Loop's misty lake, Pine Ridge's woods in golden light,
Alpine Grinder's snowy pass, and Critter Valley's green hills with furry critters.

- The code (`src/ultra/`) and its 11 MB of assets load only when Ultra is chosen. They are kept in their own
  offline cache, so the normal install stays at 1.5 MB.
- A frame is about 200-450 draw calls and 450-900k triangles, shadows included (a critter stampede is the heaviest). If the frame rate stays low, it lowers the resolution, then drops
  lake reflections and ambient occlusion.
- `renderer.ts` draws the HDR scene and post effects, `world.ts` the scenery, `rider.ts` the cyclist, `pack.ts` the download.
- Assets are built by the scripts in `tools/ultra/`; sources and licences are in [THIRD_PARTY.md](THIRD_PARTY.md).

### Editing the 3D models

All models are built by a script, so they're easy to change and review. Blender's Python module is enough; no Blender install needed:

```bash
python3 -m venv .venv && .venv/bin/pip install bpy   # needs the Python version bpy supports (3.13 for Blender 5.x)
.venv/bin/python tools/blender/build_models.py raw.glb
node tools/blender/optimize.mjs raw.glb src/assets/freebike.glb
```

Models made by hand in Blender work too: export a GLB whose materials use the same names (`paint`, `jersey`, `leaf`…) and the game recolours them.
The menu font is [Barlow Condensed](https://github.com/jpt/barlow) (SIL Open Font License).

## Running

```bash
npm install
npm run dev        # http://localhost:5173 (also exposed on your LAN)
npm test           # parser / physics / workout / recorder tests
npm run build      # production build in dist/ (includes offline service worker)
npm run preview
```

### On Android

Web Bluetooth needs **Chrome on Android** and an **HTTPS** origin (or `localhost`).

1. Host the `dist/` folder on any HTTPS static host. The included GitHub Actions
   workflow (`.github/workflows/pages.yml`) deploys to GitHub Pages on every push to `main`.
   Enable it under *Settings → Pages → Source: GitHub Actions*.
2. Open the URL in Chrome on the phone, then use **⋮ → Add to Home screen / Install app**.
3. After that it launches full-screen and runs with no internet connection.

For local testing on a phone without hosting, use `chrome://inspect` port forwarding
so the phone loads it as `localhost:5173`.

iOS Safari has no Web Bluetooth. Use the *Bluefy* browser, or wrap the app natively (see below).

## Project layout

```
src/
  ble/parsers.ts    pure FTMS / CPS / CSC / HR parsers + FTMS command encoders (unit tested)
  ble/devices.ts    Web Bluetooth pairing, reconnect, data merging, ERG / SIM control
  sim/physics.ts    power -> speed model
  world/route.ts    seeded closed-loop route generator (centre line + elevation)
  world/world.ts    terrain, road, water, trees, rocks, mountains, arches, houses, clouds
  world/models.ts   Blender model library: recolouring, merging, gloss shader
  world/fields.ts   level-of-detail forests, roadside grass and flowers, wind
  world/rider.ts    cyclist + bike with IK pedalling legs
  ultra/            the Ultra preset: renderer, world, riders, asset download
  world/textures.ts tiny procedural canvas textures
  game.ts           renderer, riders/bots, drafting, cameras, quality presets
  workouts.ts       structured workouts
  coach.ts          training plan, session builder, live cues, fitness test
  recorder.ts       1 Hz recording, NP, history, TCX export
  shop.ts           credits, bikes and gear, storage (unit tested)
  ui/splash.ts      True Dawn Interactive film at every start (`src/assets/true-dawn.mp4`); test browsers see it with `?splash`
  ui/title.ts       title screen: riders on a mountain road at sunrise (back to it: Title on the menu, Title screen on the summary)
  ui/garage.ts      Garage tab
  ui/stage.ts       live 3D bike on the menu
  ui/coach.ts       Coach tab
  ui/hud.ts         minimap, elevation profile, workout chart
  ui/settings-panel.ts  Sensors / Game / Video / Audio settings (menu + pause)
  audio.ts          procedural Web Audio sound engine
  main.ts           menu, ride loop, HUD wiring
```

## Roadmap ideas

- Native Android/iOS wrapper (Capacitor + `@capacitor-community/bluetooth-le`) for Play Store
  distribution and iOS BLE support. The BLE layer is isolated in `src/ble/` to make this swap easy.
- FIT file export; ANT+ (via native wrapper)
- Magene proprietary-protocol fallback for older non-FTMS trainers
- Route editor / GPX import, more biomes, day/night cycle
- Optional online group rides later
