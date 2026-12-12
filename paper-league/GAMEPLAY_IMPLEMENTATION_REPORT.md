# Paper League Golf implementation report

## Playable changes

- **Nine competitive holes.** The Meeting Room starts a par-36 match with 2–8 ready golfers. The presentable course uses the first nine authored layouts with updated names and keeps the extra layouts in source. Employee Orientation is a separate solo tutorial. A new round has no automatic pickup cap. `shared/golf-course.js`, `shared/golf-match.js`, `public/js/golf/screens.js`.
- **Turn rules and input.** The optional shot timer offers Off, 25, 35 and 45 seconds. Expiry passes a turn without a stroke. A second consecutive timeout for that golfer opens a host prompt. The existing physics starts at animated contact. Phone gameplay commands carry match, hole and turn identifiers. The shared screen requires the arm before a controller can commit a shot. `shared/golf-match.js`, `shared/golf-protocol.js`, `public/js/desk-golf.js`, `public/js/golf-phone.js`.
- **Pairing and reconnect.** Golf rooms receive a server-issued display key. Only that display can publish scores, events and results. The relay holds disconnected golf slots and restores them using their existing seat tokens. New or reconnected controllers receive the current host and seat state. `server.js`, `lib/golf-room.js`, `public/js/golf/room.js`.
- **Office Perks.** Each Party hole has a reachable pickup. Seeded scheduling can place a second where another anchor exists, after the first resolves. The ball has to cross the pickup's unobstructed radius. Effects apply to the collector's future shots only and expire at the end of the hole. Overtime increases launch power with a gentle-putt taper. Big Promotion changes the ball radius to 0.13. Everything Is Fine retains its original cutaway, increases rebound and adds a ten-spark pooled trail. `shared/golf-perks.js`, `shared/golf-physics.js`, `public/js/golf/perk-fx.js`.
- **Office and clubs.** Two animated workers have authored side lanes and stable IDs in each room. Host ball contacts can flinch a worker, set a persistent mark and trigger a short caption. A hard contact can produce a temporary obstacle when the safe-lie, route and ground checks pass. Added five visibly distinct stationery club heads and optional reduced-motion worker animation. The paper ball now rolls about its actual direction of travel. `shared/golf-workers.js`, `public/js/golf/workers.js`, `public/js/golf/golfer.js`.
- **Progression.** Existing name-based profiles and unlocks migrate to a wallet with XP, rank and Paper Bucks. A complete nine-hole card earns 250 XP and 50 Paper Bucks. A sole win with another finisher earns 275 XP and 55 Paper Bucks. Results are deduplicated and receipt history survives restart. The phone can buy two original cosmetic golfer variants, and the wallet charges an owned look once. `lib/golf-profiles.js`, `shared/golf-promotions.js`, `public/js/golf-phone.js`.
- **Presentation and compatibility.** Low, Balanced and High affect Golf render resolution and shadow-map resolution only. Kept five existing sports integrations and their rules intact, including the Kaleydo-derived arcade tennis, bowling and duel. The native tennis and Paper Hoops mechanics files have no diff.

## Verification

| Check | Result |
| --- | --- |
| Standalone handoff kit `npm test` | 24 passed. |
| Main application baseline | 373 passed with the existing forced-exit flag. Baseline browser ran a real opening-hole shot through cup capture. |
| Main application regression | 383 passed with `node --test --test-force-exit --test-concurrency=4 tests/*.test.mjs`. Coverage includes authoritative scoring, three/four/eight player rules, timer, token reconnect, full course simulations, pickups, occlusion, enlarged cups, rebound, worker poses and identity, profile deduplication and concurrent cosmetic purchase. |
| Rendered complete round | Local Chrome, hosted game and two independent phone-browser contexts. One controller stroke used the live touch pad. The rest were assisted shots using the dev caddie, and each ran through host swing animation and normal ball physics. All 18 golfer-hole entries recorded real finishes and the elevator played once. Observed cards included 20–26 and 21–26. Rematch reset scores and used a new match ID. |
| 2, 3, 4 and 8 controller contexts | Each roster joined and was ready through the controller UI. In each case a touch swing reached the game and a browser reload restored the controller. The complete rendered round used two controllers. |
| Synthetic browser motion | Phone context on HTTPS requested mocked sensor permission, calibrated from emitted still-device samples and committed a motion swing that reached host impact. |
| Timer and refresh | Browser confirmed first expiry passes without a stroke, a display refresh restores the turn, and host extension resumes the golfer after a second expiry. Near-expiry was set from the local development hook. |
| Office Perks | Three separate rendered tests selected a seed to expose each perk, searched a normal shot input, then hit and collected it via live physics. Confirmed collector ownership, fire rebound on the next shot, and radius 0.13 for Big Promotion. |
| Office worker contact | A rendered shot bounced off the receptionist, triggered the caption, and kept a purple paper mark through the next turn. Unit tests cover the identity and stronger reaction; the temporary obstacle has no rendered recovery recording. |
| Existing sports | The native tennis court and Paper Hoops opened in Chrome. Kaleydo tennis, bowling and sword duel reached their sport setup screens. The existing regression suite passed. Full controller rounds in those sports remain untested in this pass. |
| Existing arcade build | `npm ci`, Vite `npm run build`, browser and Cloudflare `typecheck` passed inside `kaleydo`. The package emitted its Rapier chunk size warning. The root package has no separate build, lint or type-check command. |
| Physical devices and deployment | iOS Safari and Android Chrome devices were unavailable. Testing used a LAN-capable dev server and desktop Chrome. The integration branch is the GitHub delivery target. |

The baseline Chrome 158 SwiftShader run measured an address-camera frame p50/p95 of 66.7/100 ms. On Apple M5 with Chrome 158 and forced SwiftShader, the integrated course measured approximately 116.7/450.0 ms (High), 83.3/116.7 ms (Balanced) and 50.1/216.6 ms (Low) across 90 sampled frames per setting. Browser work was running concurrently during this diagnostic. High and Balanced rendered 1280×644 inside a 1280×720 viewport. Low rendered 1024×515. The scene reported 176 draw calls and 10,944 triangles. No dedicated GPU-backed 1080p or phone input-latency measurement was made. These software timings do not establish the performance target.

## Evidence

The local task output includes a rendered swing/cup video, baseline Meeting Room and tee, all nine rooms, elevator cutscene, both phone states, final nine-hole scorecard, fire cutaway/trail and a real worker reaction. The video is a canvas recording of a real assisted shot. Device emulation, dev-assisted input, and unit simulations are distinct verification methods.

## Open work

Seven additional perk types, human course/camera tuning, physical-device play, workers' richer room interactions and placement/recovery evidence, detailed shared reward UI, additional achievements and sport-specific art remain open. The next-work documents list files and acceptance tests. No external dependency was added.
