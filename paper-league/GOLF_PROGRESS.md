# Paper League Golf — progress and handoff

Status of the Golf release built from the master implementation prompt. This file
records what exists, how to run and verify it, and what is still open. Keep it
current when Golf changes.

## How to run

```bash
cd paper-league
npm ci
npm start            # screen: http://localhost:3000/   phones: https://<LAN-IP>:8443/golf.html
```

1. On the TV/desktop: **Play Paper League Golf** → the **Meeting Room** opens with a
   QR code, a 4-letter room code and a direct join link (`/golf.html?room=CODE`).
2. On each phone (same Wi-Fi): scan the QR (or type the code), type a name, pick a
   look, choose **Use motion** or **Use touch**, tap **I'm ready**. Phones need the
   HTTPS port for motion sensors; accept the dev certificate once.
3. Golfers without a phone can be added on the screen ("Add a golfer who plays on
   this screen") and play with mouse/keyboard.
4. Pick **3 / 9 / 18 holes** and **Office Perks on/off**, then **Start**.

Profiles are stored in `paper-league/data/golf-profiles.json` (override with
`GOLF_PROFILES_FILE`). The scope is this installation's data folder: the same typed
name on this server brings back Promotions, owned looks and the Paper Trail; another
host has its own, independent profiles.

## Architecture (who owns what)

| Area | Files |
| --- | --- |
| Room contract (events, validation, names, presets) | `shared/golf-protocol.js` |
| Meeting Rooms, seats, reconnect tokens, profile routing | `lib/golf-room.js` (wired in `server.js`) |
| Name-keyed profiles, stats, Paper Trail, idempotent results | `lib/golf-profiles.js` |
| Promotions table and progress views | `shared/golf-promotions.js` |
| Match rules: 1–8 golfers, rotation, pickup cap, DNF, scenes | `shared/golf-match.js` |
| Ball physics: fixed step, swept contacts, heightfield slopes, real cups, triggers | `shared/golf-physics.js` |
| Clubs (five office-supply clubs) and helpers | `shared/desk-golf.js` |
| Course: 18 holes as data, `courseFor(3/9/18)` | `shared/golf-course.js` |
| Office Perks (seeded) | `shared/golf-perks.js` |
| Captions / callouts / elevator exchanges | `shared/golf-lines.js` |
| On-screen mouse/Space swing gesture | `shared/golf-swing.js` |
| Phone motion swing (on-device) | `shared/golf-motion.js` |
| Search caddie (tests, dev autoplay) | `shared/golf-bot.js` |
| Shared display (authority) | `public/js/desk-golf.js` + `public/js/golf/*` (art, golfer, audio, elevator, perk-fx, room, screens) |
| Phone controller | `public/golf.html`, `public/js/golf-phone*.js`, `public/css/golf-phone.css` |
| Display styles | `public/css/golf.css` |

The display runs the one authoritative copy of rules, physics, scores and turns.
Phones send bounded, sequenced inputs (`seq` per seat); the display de-duplicates,
acks and broadcasts acknowledged state (`golf:state`, per-seat `golf:you`).
Results go to the server once per match and are recorded idempotently.

## Verification commands

```bash
node --test --test-force-exit tests/*.test.mjs   # full suite (plain `npm test` waits on a pre-existing open handle)
node --test tests/golf-rules.test.mjs tests/golf-physics.test.mjs tests/golf-room.test.mjs \
  tests/golf-perks.test.mjs tests/golf-profiles.test.mjs tests/golf-motion.test.mjs tests/golf-course.test.mjs
```

Browser playtests were driven with Playwright against a local server; the scripts
live outside the repo (see the playtest checklist below for what each covered).
In a browser on localhost, `window.__golf` (display) and `window.__golfPhone`
(phone) are development-only observation hooks; `/golf.html?mock=1` runs the phone
UI against a fake room.

## Playtest checklist and evidence

Browser playtests: one 1280×720 display context plus 390×844 touch phone contexts,
all against a local server. ✅ = passed in this pass, ⚠️ = partly covered, ❌ = not run.

| Area | Result | What was exercised |
| --- | --- | --- |
| Cold join | ✅ | Meeting Room QR/code/link; phone joins by code, name, look, touch setup, ready; 2- and 3-phone rooms; bad code → "room not found"; duplicate live name → "name taken" with reclaim |
| Rosters | ✅ | Solo, 1v1 (phones), 3 phones, 8 local golfers (Meeting Room, elevator, review all readable) |
| Turns | ✅ | Rotating opener per hole, round-robin, finished golfers skipped; phone touch-pad swings; host assist for a dropped phone |
| Reconnect / DNF | ✅ | Active phone closes → waiting overlay → same name reclaims seat with scores intact; host marks a departed golfer DNF → kept score, unplaced |
| Display refresh | ✅ | Display reload reuses its room code (sessionStorage) → Meeting Room offers **Resume round in progress** → hole, scores and balls restored |
| Pickup cap | ✅ | Tiny putts on a par 3 picked up at 9 (par + 6) with the pickup callout |
| Formats | ✅ | 3 (Reception → Going Up → Copy Room), 9, 18 holes; 18 holes load once each, in order; 18-hole review paged front/back |
| Placing | ✅ | Competition ranking 1, 2, 2, 4 in an 8-golfer round; ties labelled |
| Elevator | ✅ | Group ride once per round, 2 speakers + crowd for 8, solo floor-display gag, skip, captions; exchange lines rotate without repeats |
| Stickers | ✅ | Waiting phone sends Approved / Please Advise; display shows the sticker under the hole card; 2.5 s cooldown on phone and server; locked stickers stay locked |
| Safe names | ✅ | `<img src=x onerror=…>` as a name renders as text in Meeting Room, HUD, cards and review; no dialog fired |
| Profiles | ✅ | Filed and Finished / Moving Up awarded once on both phones; same name (case-insensitive) recovers unlocks after a server restart; retried results do not double count |
| Office Perks | ✅ | All three in the browser: first golfer misses, the second claims with a real shot; Double Overtime gives 2× to everyone, Paper Jam grows only the collector's ball (0.08 → 0.13) on their next shot, Everything Is Fine plays the cutaway (Skip works) then cosmetic flames visible from both golfers' views; all reset to normal on the next hole. Seeded spawns and the off toggle are unit-tested |
| Terrain / cups | ✅ | Unit-tested (slopes, rollback, side break, materials, lip-out, big-ball drop, swept triggers, no early settle, every heightfield's steepest open spot rolls); visible drop filmed on Breakroom Spill (ball y 0.53 at the lip → 0.41 in the cup, then EAGLE) |
| Course | ✅ | 18 holes from both tee sides complete under the test caddie; broken mug with the logo and "I CAN'T HANDLE THIS" readable from the tee camera; elevator doorway, POCKET sign and ▼ UP marker visible from behind the golfer; doorway and threshold cannot capture (tests) |
| Settings | ✅ | Music and SFX sliders move only their own bus (music 0 leaves SFX at 0.56; SFX 30% leaves music); mute zeroes the output; reduced motion toggles; captions on/size |
| Other modes | ✅ | Home page boots; tennis launches with no page errors after the shared server/main.js changes |
| Real devices | ❌ | See "Not verified / open" |

Evidence (in `docs/captures/golf/`):

| File | Shows |
| --- | --- |
| `phone-active.png` | Active-turn phone: five clubs with suggestion, aim, practice/overview/slope, hold-for-power pad |
| `phone-waiting.png` | Waiting phone: now playing, up-next cue, own score, stickers with cooldown |
| `phone-promotions.png` | Final phone: card, party totals, Promotions with Equip, unlocked items and up-next progress |
| `display-sticker.png` | Display during a phone golfer's turn with a sticker from the waiting phone |
| `display-elevator-behind-golfer.png` | Going Up from behind the golfer: corridor, doorway, POCKET sign, ▼ UP marker over the pocket |
| `display-broken-mug.png` | Breakroom Spill tee view: broken mug with the Paper League logo and "I CAN'T HANDLE THIS" |
| `display-ball-drop-1-lip.png`, `display-ball-drop-2-in-cup.png` | A putt at the lip, then visibly inside the cup |
| `perk-reveal.png` | Office Perk spotted banner and status chip |
| `perk-fine-cutaway.png` | Everything Is Fine cutaway (original paper dog, mug, flames) |
| `perk-fire.png` | Cosmetic flames from the next golfer's address view |
| `display-final-scorecard.png` | Performance Review for a 3-hole 1v1 with a penalty |
| `display-scorecard-9-holes.png` | Nine-hole review with full hole names |

## Tuning values

| Thing | Value |
| --- | --- |
| Units | 1 unit = 10 cm; gravity 24 u/s²; fixed step 120 Hz, substeps keep travel ≤ 0.45 r, catch-up capped at 0.1 s |
| Ball | radius 0.08 (Paper Jam 0.13); max speed 60 |
| Cups | radius 0.2 (inbox 0.22), depth 0.3; holed when the ball centre is below rim − 0.45 r inside the mouth; elevator pocket r 1.1, depth 0.16 |
| Clubs | Corporate Driver 6–40 u/s, launch 0.19; Staple Investment 5–25, 0.40; Clip Happens 4–21, 0.66, bite 1.25; Damage Control 2.5–15, 0.92, bite 1.9; Final Draft 0.3–11.5, ground roll |
| Double Overtime | 2× launch speed, ramped in from 8–40 % power so tap putts stay gentle |
| Perks | spawn chance 0.75 per eligible hole, trigger radius 0.35, at most one live pickup; anchors 0.25 above the surface |
| Rules | pickup cap par + 6 (penalties included); reconnect window 90 s; emote cooldown 2.5 s; room TTL 6 h |

## Routes

- `/` — the shared display (Play Paper League Golf → Meeting Room).
- `/golf.html?room=CODE` — the phone controller (`?mock=1` runs it against a fake room).
- `/api/pairing?room=CODE&page=golf` — QR/link payload for the Meeting Room.

## Not verified / open

- Real phones: motion permission, calibration, rotation, background/resume and
  seated/left-handed play were tested with synthetic sensor streams and desktop
  emulation only. iOS Safari and Android Chrome on physical devices still need a pass.
- Cold-load, pairing and input-to-feedback timings on representative phones/TVs.
- Slow or unstable connectivity was simulated by closing phone pages (drop → reclaim,
  drop → DNF); throttled-network behaviour was not measured.
- The elevator pocket itself is edge-on from the tee camera; it is identified by the
  doorway, the back-wall POCKET sign and the hanging ▼ UP marker.
- Broken-mug shards are decorative (no collision); the mug body and handle collide.
