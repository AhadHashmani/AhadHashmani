# Foldverse Forge

The paper toolkit the games share: effects and grade run in all five sports,
while noise, bodies, voxels, navigation, terrain, materials and motion are
there for whichever game needs them. It is modelled on
ten open-source engines, now vendored under [`vendor/third_party`](../vendor)
with a [map of each engine to its web counterpart](../vendor/README.md).

The rule for all of it is the same: **paper, folds and ink**. A shard is a
folded quadrilateral with a cream cut edge, an explosion is confetti plus a
crease ring plus an ink splat, and every grade adds paper tooth rather than a
film filter.

## The modules

| Module | Engine it follows | What it gives a game |
|--------|-------------------|----------------------|
| `public/js/fold/noise.js` | FastNoise2 | seeded simplex/fBm/ridged/cellular fields; the base for everything procedural |
| `public/js/fold/physics.js` | Jolt Physics | 2D paper bodies with contacts, restitution, friction, pegs, boxes and sleeping |
| `public/js/fold/fx.js` | Effekseer | presets (`creaseBoom`, `confetti`, `inkSplat`, `paperFirework`, `starPop`, `dust`, `tornado`, `tornEdge`) drawn as cut paper |
| `public/js/fold/voxel.js` | Voxel Tools | sparse voxel volumes, fracture, culled surface quads |
| `public/js/fold/board.js` | Voxel Tools + Jolt Physics | a destructible sheet: voxel holes, paper-chip bodies, clipped survivors, self-repair |
| `public/js/fold/nav.js` | Recast Navigation | 8-connected A*, nearest-open, wanderers, a small boids step |
| `public/js/fold/terrain.js` | Terrain3D | deterministic ridge lines, layered parallax ranges, quantised heightfield meshes |
| `public/js/fold/materials.js` | Material Maker | paper, kraft, card, marble, foil, halftone, ink and sky stocks; a tileable grain |
| `public/js/fold/anim.js` | Ozz Animation | keyed clips, weighted blends, additive layers, springs, squash and stretch |
| `public/js/fold/meshopt.js` | meshoptimizer | welding, cache-sorted triangles, cluster decimation, a one-call `optimizeMesh` |
| `public/js/fold/forge.js` | The Forge | ordered post passes: tooth, vignette, light leak, speed lines, ink blots, misregistration, flash, fold wipe |
| `public/js/fold/fx3d.js` | Effekseer + meshoptimizer | instanced folded-shard bursts and crease rings for the three.js scenes |
| `public/js/fold/birds.js` | Recast + Ozz | pigeons and gulls that walk a nav grid and blend a wing flap |

## What changed in each game

### Tennis (2D canvas)
- Perfect strikes fire `creaseBoom` + `tornEdge`; ordinary hits kick up paper `dust`.
- Points fire confetti and a paper firework, with a short printer-misregistration punch.
- Five pigeons now live on the apron. They path around the court with the nav
  grid, step out of the players' way without being parked on the court, and
  flap with the blend graph.
- The Forge grade is the only vignette and grain pass on the frame now, so the
  court reads at the same brightness as the other games.

### Flight (2D canvas)
- Ring passes, bumps, folds, pickups and the ending all fire paper effects.
- The horizon gained a third, noise-built range that parallaxes slower than the
  hand-folded ones, via `ridgeHeights` + `drawRidge`.
- Speed feeds the grade's radial streaks, so a boost looks like a print run.
- The old double grain/vignette pass is gone; the Forge grade owns both.

### Paper Grand Prix (2D canvas, split-screen)
- Shreds, deaths, boosts, pads, the finish and the podium fire effects at screen
  scale, so every seat shares the same explosion.
- The grade follows the fastest kart; speed lines grow with the field.

### Paper Hoops (2D canvas)
- The backboard is a `PaperBoard`: a real backboard clip knocks a hole in
  it, the removed cells become paper bodies that tumble and settle on the
  court (`PaperPhysics`), and the board folds itself shut after 2.7 s. An
  airball or a rim miss leaves no hole, and the orange target square is
  clipped to the surviving cells so a chip takes a bite out of the target too.
  The class is reusable: another game passes its own `originY` and projection
  to `chipAt` and gets the same hole/chips/repair behaviour.
- Swishes fire a crease burst and confetti; misses ink-splat the iron.
- The whole frame gets the paper grade.

### Paper Isles (three.js)
- `FoldBurst3D` throws real 3D shards at hoops, touchdowns and crashes; the
  shard geometry is welded and cache-sorted by `meshopt.js`.
- Crease rings are pooled meshes lying on the book.

### Kaleydo World (five sports, three.js)
- `src/tv/render/foldfx.ts` adds a screen-space paper overlay to the TV:
  confetti for a point/strike/homer/bullseye, ink for a miss/splash, crease
  shockwaves for perfect strikes and heavy sword hits, stars for blocks.
- It is a sibling canvas over the WebGL picture, so it works for every sport
  without changing a world or a camera.

## Using it in a new game

```js
import { FoldFx } from './fold/fx.js';
import { PaperGrade } from './fold/forge.js';
import { createFlock, updateFlock, drawFlock } from './fold/birds.js';

// in the constructor
this.fold = new FoldFx({ seed: 5, limit: 600 });
this.gradeFx = new PaperGrade({ seed: 9 });

// on a hit
this.fold.burst('creaseBoom', x, y, { scale: 1.2, amount: 1.1 });
this.gradeFx.punch({ flash: 0.2, streaks: 0.8, ink: 0.2 });

// in the loop
this.fold.update(dt, { floor: h * 0.93, width: w, height: h });
this.gradeFx.update(dt);

// at the end of draw, under the HUD
this.fold.draw(ctx);
this.gradeFx.draw(ctx, w, h, { source: canvas });
```

Presets are data. Add one to `FX_PRESETS` rather than writing a one-off loop;
the tests check that every preset has layers, counts, colours and a life range.
For a new material, add a stock to `PAPER_STOCKS` and a pass in
`materialCanvas`; for a new terrain, call `terrainLayers` and `drawRidge`
instead of hand-authoring another polyline.

## Verification

`tests/foldverse-kit.test.mjs` covers the toolkit itself: noise determinism,
body rest and bounce, every effect preset, voxel surface counts and fracture,
board chips and repair, A* around a wall, a pigeon pushed off the court,
terrain bounds, material specs, clip blending, mesh welding and simplification,
and the grade's passes and decay. `tests/foldverse-forge.test.mjs`
checks the wiring in each game, the vendored shelf and this document.
