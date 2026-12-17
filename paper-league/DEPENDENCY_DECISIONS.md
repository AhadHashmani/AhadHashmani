# Paper League dependency decisions

## In the build

| Component | Decision |
| --- | --- |
| Paper League golf physics and course | Keep `shared/golf-physics.js` as the single simulator. Its existing fixed-step contacts, terrain, cups and shot outcomes passed the baseline. Added an occlusion check near available pickups and a bounded restitution scale. |
| Three.js 0.180.0, MIT | Retain the existing golf renderer and the notice in `NOTICE.md`. New club shapes, worker meshes and fire sparks use existing Three.js resources. The fire trail recycles ten meshes. Graphics settings change render resolution and shadow size. |
| Existing Express 4 and Socket.IO 4 | Retain the room transport. Add a server-issued golf display credential and reuse the seat reconnect token. Other games keep their room paths. |
| Kaleydo World 0.1.0, MIT | Existing vendored Paper Edition. Its notices and game mechanics stay in place. Its separate package uses Three.js 0.186.1 and Rapier 0.21.0, as declared in its manifest and lockfile. No code was moved from Kaleydo into Golf. |
| Playwright Core 1.65.2, Apache-2.0 | Existing development dependency. Used with installed Chrome for actual host and phone browser contexts. |
| Handoff kit 0.1.0 | Adapted the nine-hole names and course order, timeout/shot rules, ownership and effect staging, worker reaction and XP concepts into the existing modules. Reran its 24 standalone tests. No standalone simulator or renderer was imported. |

## Evaluated sources

| Source | Decision |
| --- | --- |
| [Jolt](https://github.com/jrouwe/JoltPhysics), [JoltPhysics.js](https://github.com/jrouwe/JoltPhysics.js), MIT | Browser WASM option with rigid bodies, compound shapes and CCD. The repository already lists `jolt-physics` 1.1.2 and includes pinned native reference source. Keep Golf's heightfield and cup solver. A fair engine comparison would require porting those same rooms, then benchmarking equal shots and startup. |
| [Rapier](https://github.com/dimforge/rapier), Apache-2.0 | Retain the existing Kaleydo integration. Its separate Vite build emitted a roughly 4.34 MB Rapier chunk (1.67 MB gzip), so adding another instance to Golf would need a demonstrated gain. |
| [Effekseer](https://github.com/effekseer/Effekseer), [EffekseerForWeb](https://github.com/effekseer/EffekseerForWeb), MIT runtime | Useful if importing authored effect files. Existing procedural confetti and flames fit the current renderer. A WASM runtime and new authoring/export flow would increase load and integration work. |
| [Terrain3D](https://github.com/TokisanGames/Terrain3D), MIT | Godot terrain authoring reference. Paper League already derives render and collision triangles from its own heightfield definitions. |
| [Recast](https://github.com/recastnavigation/recastnavigation), Zlib, and [JS port](https://github.com/isaac-mason/recast-navigation-js), MIT | Waypoints and bounded side lanes suit two workers per room. Revisit a navmesh for route selection across moving furniture or shared corridors. |
| [Goxel](https://github.com/guillaumechereau/goxel), GPL-3.0, [Voxel Tools](https://github.com/Zylann/godot_voxel), MIT, [voxel catalog](https://github.com/DrSensor/awesome-opensource-voxel), CC0 | Offline prop or fracture references. Kept existing pre-fractured mug geometry and bounded paper effects. |
| [Godot](https://github.com/godotengine/godot), MIT, [O3DE](https://github.com/o3de/o3de), Apache-2.0 core with project notices, [Prowl](https://github.com/ProwlEngine/Prowl), MIT, [engine catalog](https://github.com/collections/game-engines) | Reference only. Re-platforming would replace the browser renderer, deployment and existing sport integration. |
| [TextureCraft](https://github.com/storytold/texturecraft), Apache-2.0, [Hunyuan3D-2](https://github.com/Tencent-Hunyuan/Hunyuan3D-2), [MV-Painter](https://github.com/amap-cvlab/MV-Painter) | Possible offline tools. Hunyuan and MV-Painter have custom or unclassified GitHub license metadata. No code, weights, textures or exports imported. Original procedural geometry covers the work in this branch. |
| [postprocessing](https://github.com/pmndrs/postprocessing), Zlib, [meshoptimizer](https://github.com/zeux/meshoptimizer), MIT, [glTF-Transform](https://github.com/donmccurdy/glTF-Transform), MIT | Consider after measuring representative render passes and asset load. Golf scenes in this pass are procedural, so there were no new GLBs to optimize. |
| [camera-controls](https://github.com/yomotsu/camera-controls), MIT, [Tween.js](https://github.com/tweenjs/tween.js), [Howler](https://github.com/goldfire/howler.js), MIT | Keep the existing address/flight/cutscene camera, swing curve and Web Audio paths. No version or license of Tween.js was selected for adoption. |
| [MotionLab](https://github.com/hhaider3/motionlab), GPL-3.0, [gyro-aim](https://github.com/maximgladkov/gyro-aim), MIT, [MotionCast](https://github.com/civarry/motioncast), MIT | Compared browser sensor input and remote-transport scope. Keep the existing calibrated swing pipeline and its desktop/phone tests. No code copied. |
| [Gstack](https://github.com/garrytan/gstack), [Pstack](https://github.com/michael-denyer/pstack-claude), [Astack](https://github.com/ADWilkinson/astack), [Mstack](https://github.com/mholtzscher/skills/tree/main/mstack) | Found the four repositories, including Mstack's skill, references and playbooks. Pstack and Astack advertise Codex support. Compatibility was not established for every command, so used native Git, Node and Playwright. No third-party agent workflow was installed. |
| [Anthropic skills](https://github.com/anthropics/skills), [Three.js game skills](https://github.com/majidmanzarpour/threejs-game-skills), [Playwright CLI](https://github.com/microsoft/playwright-cli) | Workflow references. The project already has the Playwright library and real-browser automation needed here. |

No new runtime package or third-party asset was added. The exact pins and license notices for the existing vendor shelf are in `vendor/VENDOR.lock.json`, `vendor/THIRD_PARTY_NOTICES.md` and `NOTICE.md`. GitHub metadata is a discovery aid. Source license and provenance review is still required before an unevaluated asset or package is copied.

## Paper Hoops effects (H4)

The [EffekseerForWebGL runtime](https://github.com/effekseer/EffekseerForWebGL/tree/master/docs) drew its sample ring after Three.js r180 on the same WebGL2 context in Chromium on Apple M5. Pixel readback confirmed visible output and WebGL reported no errors. The desktop editor was unavailable to author the six original paper effects. Use the PRD fallback with lazy-loaded Three.js instanced paper quads and existing FoldFx bursts. Keep PaperBoard for chip damage. No sample assets or runtime shipped.
