# The engine shelf

Ten open-source engines, kept in the repository so a future game, effect or
tool can be built from them without hunting for the source again. They are
**vendor drops**: source, licence and the docs needed to read them, pinned to a
commit in [`VENDOR.lock.json`](VENDOR.lock.json). Source files are unmodified.
Every compiled binary, prebuilt tool, build wrapper and packaged archive from
the ten trees has been pruned (40 files: 31 The Forge, 8 Effekseer, 1 Jolt);
the sample art that belongs to an engine's own examples is kept only as
reference and is never loaded by Paper League. `VENDOR.lock.json` records both
the pins and the pruning.

| # | Engine | What it does | Vendored source | Web counterpart in this repo |
|---|--------|--------------|-----------------|------------------------------|
| 1 | [Jolt Physics](https://github.com/jrouwe/JoltPhysics) | rigid bodies, contacts, stacking | `third_party/jolt-physics` | `public/js/fold/physics.js` |
| 2 | [Terrain3D](https://github.com/TokisanGames/Terrain3D) | heightfield terrain, texture layers | `third_party/terrain3d` | `public/js/fold/terrain.js` |
| 3 | [Effekseer](https://github.com/effekseer/Effekseer) | particle effects and explosions | `third_party/effekseer` | `public/js/fold/fx.js`, `kaleydo/src/tv/render/foldfx.ts` |
| 4 | [Voxel Tools](https://github.com/Zylann/godot_voxel) | editable/destructible voxels | `third_party/godot-voxel` | `public/js/fold/voxel.js` |
| 5 | [Recast Navigation](https://github.com/recastnavigation/recastnavigation) | navmesh and pathfinding | `third_party/recastnavigation` | `public/js/fold/nav.js` |
| 6 | [Material Maker](https://github.com/RodZill4/material-maker) | procedural materials | `third_party/material-maker` | `public/js/fold/materials.js` |
| 7 | [Ozz Animation](https://github.com/guillaumeblanc/ozz-animation) | skeletal animation, blending | `third_party/ozz-animation` | `public/js/fold/anim.js` |
| 8 | [meshoptimizer](https://github.com/zeux/meshoptimizer) | weld, cache sort, decimation | `third_party/meshoptimizer` | `public/js/fold/meshopt.js` |
| 9 | [FastNoise2](https://github.com/Auburn/FastNoise2) | procedural noise | `third_party/fastnoise2` | `public/js/fold/noise.js` |
| 10 | [The Forge](https://github.com/ConfettiFX/The-Forge) | render passes / post-processing | `third_party/the-forge` | `public/js/fold/forge.js` |

## Why there are two of each

Nine of the ten are C++, C#/Godot or shader code that a browser cannot execute
directly. They are here as the **reference implementations** — the real
algorithms, data formats and licence texts to read when a feature grows beyond
the small web version — and as the engine shelf for any native or Godot project
built beside this one. The browser games use the counterparts in
`public/js/fold/`, which re-implement the one capability each game actually
needs in plain JavaScript:

- Jolt's impulse contacts → a 260-body 2D paper solver, not a full 3D engine.
- Terrain3D's layered heightfield → canvas ridges and a quantised 3D mesh.
- Effekseer's emitter graph → presets of count/speed/life/size/colour.
- Voxel Tools' sparse volume → a `Map` of cells with face culling.
- Recast's navmesh → an 8-connected grid with A* and steering.
- Material Maker's node graph → cached canvas stock bakes.
- Ozz's animation graph → weighted scalar clips and additive layers.
- meshoptimizer's pipeline → weld, greedy cache order and cluster LOD.
- FastNoise2's fields → seeded simplex/fBm/ridged/cellular/warp.
- The Forge's frame graph → an ordered stack of canvas passes.

All ten are compatible with the existing licences (MIT, Zlib, Apache-2.0); the
full texts are in each `third_party/<engine>/` directory and summarised in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## Adding something new from an engine

1. Read the vendored header for the feature (for example
   `third_party/effekseer/Dev/Cpp/Effekseer/Effekseer.h`).
2. Add the smallest web version to the matching `public/js/fold/` module and a
   unit test in `tests/foldverse-kit.test.mjs`.
3. Expose it through one game first; when a second game wants it, move the
   shared part into the module instead of copying it.
4. If the feature needs native code later, the vendored engine is already
   pinned and licensed — build the new tool from `third_party/`, not from the
   web approximation.

## Updating a vendor drop

The commits are in `VENDOR.lock.json`. Re-clone shallow and sparse, keep the
same folder list, re-run `git ls-tree` for what was pruned, and update the
commit hash. Do not edit files inside `third_party/`: patches belong in the
game code so they survive the next drop.
