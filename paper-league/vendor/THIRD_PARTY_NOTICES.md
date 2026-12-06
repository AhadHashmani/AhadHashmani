# Third-party notices — vendored engines

The full licence text for each engine is kept beside its source. These are the
short forms, with the file to read.

| Engine | Licence | Copyright | Full text |
|--------|---------|-----------|-----------|
| Jolt Physics | MIT | © 2021 Jorrit Rouwe | `third_party/jolt-physics/LICENSE` |
| Terrain3D | MIT | © 2023-2026 Cory Petkovsek, Roope Palmroos, and contributors | `third_party/terrain3d/LICENSE.txt` |
| Effekseer | MIT (runtime) | © 2011 Effekseer Project | `third_party/effekseer/LICENSE`, `LICENSE_TOOL` |
| Voxel Tools | MIT | © 2016-2024 Marc Gilleron | `third_party/godot-voxel/LICENSE.md` |
| Recast Navigation | Zlib | © 2009 Mikko Mononen | `third_party/recastnavigation/License.txt` |
| Material Maker | MIT | © 2018-present Rodolphe Suescun and contributors | `third_party/material-maker/LICENSE.md` |
| Ozz Animation | MIT | © the Ozz contributors | `third_party/ozz-animation/LICENSE.md` |
| meshoptimizer | MIT | © 2016-2026 Arseny Kapoulkine | `third_party/meshoptimizer/LICENSE.md` |
| FastNoise2 | MIT | © 2020 Jordan Peck | `third_party/fastnoise2/LICENSE` |
| The Forge | Apache-2.0 | © ConfettiFX | `third_party/the-forge/LICENSE` |

## What is redistributed

Only source files, headers, documentation, tests, the licences and the sample
assets that ship inside those source trees. Every compiled binary, prebuilt
tool, build wrapper and packaged archive (`*.dll`, `*.so`, `*.dylib`, `*.exe`,
`*.a`, `*.lib`, `*.pdb`, `*.jar`, `*.zip`) has been removed from the shelf (40
files: 31 The Forge, 8 Effekseer, 1 Jolt); `VENDOR.lock.json` records the
pruning. The thirteen `public/js/fold` modules plus the Kaleydo overlay
(`kaleydo/src/tv/render/foldfx.ts`) are original JavaScript written for this
project; their header comments name the engine and licence they follow. No C++
or GDScript code is translated line-for-line into the running games. Sample art
that remains belongs to the engines' own examples and is not used by Paper
League.

## Bundled third-party code inside The Forge

The Forge's own tree bundles other open-source projects (Lua, cgltf, imgui,
ozz-animation, VulkanMemoryAllocator, TaskScheduler and others). Each keeps its
licence beside its source under `third_party/the-forge/Common_3/`; they are part
of the unmodified Forge drop and are not built or used by Paper League. The
Apache-2.0 text above is The Forge's own licence.

## Apache-2.0

The Forge is redistributed under the Apache License, Version 2.0. A copy of the
licence is in `third_party/the-forge/LICENSE`. The web post-processing layer in
`public/js/fold/forge.js` is an independent implementation of the same
pass-stack idea and does not include Forge source.
