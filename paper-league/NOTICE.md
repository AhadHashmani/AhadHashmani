# Notices

Paper League is an original project, but two pieces of the motion layer are
derived from **OpenWii** (https://github.com/pattssun/OpenWii), which is MIT
licensed:

- `shared/motion.js` — the `SwingDetector` class is adapted from OpenWii's
  `core/gesture.js`.
- `public/js/controller.js` — the sensor plumbing (orientation stream selection,
  iOS permission gate, rate-capped packet flush, capability diagnostics) is
  adapted from OpenWii's `public/controller.js`.
- `lib/cert.js` — the self-signed certificate approach follows OpenWii's
  `scripts/gen-cert.js`.

The tennis rules, scoring, rendering, avatar system, folding animation, accounts,
relay, flight model and grand prix are written for this project.

## Code adapted from other projects

### tennis-training (MIT)

`shared/tennis.js` ports two ideas, and a little of the maths, from
[doncebay/tennis-training](https://github.com/doncebay/tennis-training)
(`public/js/physics.js`, MIT © the tennis-training authors):

- `launch()`'s net-clearance loop, which stretches a shot's flight time until
  the arc clears the tape by the shot's clearance. The original solves a full
  velocity; this version solves a landing point, then extends the arc.
- The shot model of aiming at a point on the court rather than setting a
  velocity, which is what makes placement and power separate controls.

The gyro aiming (deadzone + expo + a speed-adaptive filter) and the six shot
shapes (drive, topspin, slice, lob, drop, smash) are written for this project.
The `OneEuroFilter` follows the equations in Casiez, Roussel & Vogel, "1€ Filter"
(CHI 2012); no code was taken.

### ogws (CC0 1.0)

[kiwi515/ogws](https://github.com/kiwi515/ogws) is a CC0 decompilation of Wii
Sports. It was used as a reference for Wii-era motion assumptions (gravity-based
tilt, swing detection at the peak of angular velocity). No code was copied: ogws
is C++ for GameCube/Wii hardware and this is canvas JavaScript.

### MicroKart

[zanapher/MicroKart](https://github.com/zanapher/MicroKart) has no licence, so
no code was copied from it. Its item semantics informed the two traps in
flight: a hazard left on the course that catches whoever drives into it (the
paperclip), and a projectile that ends at the first thing it hits (the staple).
Both are re-implemented from scratch in `shared/flight.js`.

The grand prix's circuit, physics, camera, karts, glider, boat, grandstands,
ramp, harbour and HUD are original to this project. Where MicroKart's genre
conventions were used — a closed lap with a minimap, item boxes, a drift
mini-turbo, a glider and a boat section — the implementation is new code in
`shared/circuit.js`, `shared/race.js` and `public/js/race.js`.

## Motion-controller patterns

The phone controller's **tap-to-recentre calibration** and its **touch fallback**
for devices with no usable sensors follow the approach described in
**pocket-gyro-game** (https://github.com/123ChessyMadhav/pocket-gyro-game):
calibrate the neutral angle from the current gravity reading rather than asking
the player to hold the phone perfectly flat, and let a finger on the tilt rail
drive the same value when motion events never arrive. No source code was copied;
the implementation here is a few lines written against this project's
`shared/motion.js` sample format.

### Basketball 3D and AIBA Percent Battle (MIT)

[popcornylu/basketball-3d](https://github.com/popcornylu/basketball-3d) and
[opstiger/aiba-percent-battle](https://github.com/opstiger/aiba-percent-battle)
were studied for the Paper Hoops shootout. The shot solver in
`shared/hoops.js` adapts Basketball 3D's approach of choosing a flight time and
solving the launch velocity that reaches the rim, then resolving the downward
crossing; the five-rack, twenty-five-ball, sixty-second three-point contest and its HUD
were informed by AIBA Percent Battle. The Paper Hoops court, paper athlete,
camera, net, scoring beats, turn system and all renderer code are original to
this project.
No Three.js or Rapier source from either project is bundled.

Both projects are MIT licensed, Copyright © 2026 TigerBro. Their permission
notice is reproduced here:

```
MIT License

Copyright (c) 2026 TigerBro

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

### Kaleydo World (MIT)

A complete copy of [veersaraf/kaleydo-world](https://github.com/veersaraf/kaleydo-world)
lives in `kaleydo/`, with its own `LICENSE`, `README`, source, tests and build
scripts. It is the Paper Edition: the built app defaults to Kaleydo's own
`paper` world and is served at `/kaleydo/` by Paper League's server. The
original motion-release throw and paper-set ideas also informed Paper Isles.
The copy is redistributed under the MIT licence below; Kaleydo's original
copyright and permission notice are retained in `kaleydo/LICENSE`.

The original Kaleydo repo remains the source of truth for its five sports
(tennis, bowling, sword duel, archery and home run derby). Paper League's own
modes, powerups and account system remain in `shared/`, `public/js/` and
`lib/` and are not replaced by this copy.

### Origami Simulator (MIT) and Three animation

[amandaghassaei/OrigamiSimulator](https://github.com/amandaghassaei/OrigamiSimulator)
(MIT © Amanda Ghassaei) informed the paper hinge model. `public/js/paper-motion.js`
adapts its crease stiffness and damping relationships — `k = stiffness * length`
and `c = percentDamping * 2 * sqrt(k * mass)` — with a small plastic crease-memory
term added for the paper look. The full rigid-body and GPU solvers are not
bundled; this is a deliberately small 2D hinge model.

The clip schema is modelled on the node/channel, time/value accessor, linear
interpolation and loop/clamp conventions documented for Blender's glTF exporter
([KhronosGroup/glTF-Blender-IO](https://github.com/KhronosGroup/glTF-Blender-IO),
Apache-2.0 documentation; Three.js is MIT). It is an in-memory procedural rig,
not a downloaded Blender .glb. `public/js/paper-wing.js` builds real
`THREE.AnimationClip` objects and plays them with the bundled Three.js
`AnimationMixer`; no model file or exporter code is redistributed. `public/js/avatar.js`
reads the same authored clip names through the 2D hinge rig, so a future exported
glTF with the same node/channel names can replace the procedural tracks without
changing the playback contract.

### Firn (MIT)

[robinsadeghpour/webcam-ski](https://github.com/robinsadeghpour/webcam-ski)
informed the webcam body controls: a single pose stream drives steering and the
lean/roll of the flight. The adaptation is `public/js/bodyflight.js` and
`shared/body.js`.

### Flight Sim (MIT)

[webgl-games/flight-sim](https://github.com/webgl-games/flight-sim) informed the
ring-course and chase-camera conventions used by Paper Isles: timed hoops strung
around a landmark, a chase camera that eases in behind the plane, and a landing
strip graded on centreline and descent. The implementation is original code in
`shared/isles.js`, `public/js/isles.js` and `public/js/isles-world.js`.

### Three.js (MIT)

`public/vendor/three.module.js` and `public/vendor/three.core.js` are Three.js
r180, bundled for offline use. Copyright © 2010–2025 the Three.js authors;
licensed under the MIT licence. See https://github.com/mrdoob/three.js.

### MediaPipe Tasks Vision (Apache 2.0)

`public/js/bodyflight.js` loads `@mediapipe/tasks-vision` 0.10.22 and the
`pose_landmarker_lite` model from their public CDNs at runtime. Copyright ©
Google LLC; licensed under the Apache License, Version 2.0. It is not bundled
with this project.

## Kaleydo, Firn and Flight Sim licences

The three adaptations above are used under the MIT licence. Their notices are
reproduced here:

```
MIT License — Kaleydo World
Copyright (c) 2026 Veer Saraf

MIT License — Firn
Copyright (c) 2026 Robin Sadeghpour-Faraj

MIT License — Flight Sim
Copyright (c) 2026 Charan Raj Kandula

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

## OpenWii licence

```
MIT License

Copyright (c) 2026 Patrick Sun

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

Product patterns (room codes, couch play, per-game leaderboards, a phone as the
controller) are inspired by publicly observable behaviour at eggverse.co. No
Eggverse code, art, names or copy is used.

## Foldverse Forge vendored engines

Ten open-source engines are vendored under `vendor/third_party/` as the
reference shelf for the Foldverse Forge toolkit. They are source-only drops,
kept with their licences; the browser games use original JavaScript
implementations in `public/js/fold/` rather than executing the engines:

- **Jolt Physics** (MIT © Jorrit Rouwe) — `public/js/fold/physics.js`
- **Terrain3D** (MIT © Cory Petkovsek and contributors) — `public/js/fold/terrain.js`
- **Effekseer** (MIT © the Effekseer Project) — `public/js/fold/fx.js`, `kaleydo/src/tv/render/foldfx.ts`
- **Voxel Tools** (MIT © Marc Gilleron) — `public/js/fold/voxel.js`
- **Recast Navigation** (Zlib © Mikko Mononen) — `public/js/fold/nav.js`
- **Material Maker** (MIT © Rodolphe Suescun) — `public/js/fold/materials.js`
- **Ozz Animation** (MIT © Guillaume Blanc) — `public/js/fold/anim.js`
- **meshoptimizer** (MIT © Arseny Kapoulkine) — `public/js/fold/meshopt.js`
- **FastNoise2** (MIT © Jordan Peck) — `public/js/fold/noise.js`
- **The Forge** (Apache-2.0 © ConfettiFX) — `public/js/fold/forge.js`

The complete licence text for each engine is in its vendored directory. See
`vendor/THIRD_PARTY_NOTICES.md` for the notices table and
`vendor/VENDOR.lock.json` for the pinned commit of every drop. No C++ or
GDScript engine source is compiled or redistributed as a binary.

## Typefaces

`public/fonts/baloo-2.woff2` (Baloo 2) and `public/fonts/nunito.woff2` (Nunito)
are bundled so the arcade reads the same offline as it does online. Both are
licensed under the SIL Open Font License 1.1; the OFL permits redistribution as
part of this project. The Latin subsets were fetched from Google Fonts.

### phone-party-games (source copied at the project owner's request)

The air-hockey sport in `public/js/party/airhockey.js` and the reference golf
sport in `public/js/party/golf.js` are copied from
[ckuzu3/phone-party-games](https://github.com/ckuzu3/phone-party-games), with
only their module import paths changed so Paper League can host them. The
upstream repository does not include a licence file; copyright remains with its
authors. The new desk-golf course, office, avatars, paperclip clubs, minimap,
route tour and Paper League adapter are original code in `public/js/desk-golf.js`
and `shared/desk-golf.js`. `public/js/party/golf.js` is kept as a reference copy
for provenance and rule comparison only; it is not imported by the shipped
runtime, which is the desk-specific game above. The air hockey sport is the
exact copied game.

`public/vendor/jolt/jolt-physics.js` and `jolt-physics.wasm.wasm` are the
[Jolt Physics](https://github.com/jrouwe/JoltPhysics.js) 1.1.2 WASM build,
MIT © Jorrit Rouwe.
