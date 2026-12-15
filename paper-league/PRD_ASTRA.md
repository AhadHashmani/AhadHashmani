# Paper League — Next Round PRD (for Astra 6.3)

Owner: Ahad · Repo: `AhadHashmani/AhadHashmani`, folder `paper-league/` · Branch base: `main` (865c356)

Goal: four game upgrades that make the motion games easier to play and better looking, plus a refreshed phone app and website.

1. Paper Hoops: a close over-shoulder camera, Jolt ball physics and Effekseer effects.
2. Golf: better visuals, and other players standing by their balls where they can be hit.
3. Bowling: throws that follow the phone's gyro more accurately.
4. Tennis: racket contact that feels and looks accurate.
5. Phone controller: one design across every game, smoother joining and reconnecting, haptics, and installable on the home screen.
6. Website: a calmer paper design, a clearer lobby, transitions, and faster loading.

Work in the order below. Each task is sized for one 5-hour window or less. Stop after each task, run the checks, and commit.

---

## 0. Rules for the agent (read first, saves usage)

- **Read only what the task names.** The files listed in each task are the scope. Do not explore the whole repo. `public/js/hoops.js`, `public/js/race.js` and `kaleydo/src/tv/app.ts` are large: open them with offsets, not whole.
- **Smallest complete change.**
  - Reuse what already exists:
    - `public/vendor/three.module.js`
    - `public/vendor/jolt/` (already vendored, `jolt-physics` 1.1.2)
    - `FoldFx`, `Debris`, `PaperBoard`
    - the Kaleydo `Rig` and `foldverse.ts`
  - Do not add a dependency when a few lines will do.
- **Keep the rules engines deterministic and tested.** `shared/*.js` and `kaleydo/src/tv/*/match.ts|physics.ts` are covered by tests. Change behaviour only where the task says, and update the tests to match.
- **Verify every task before committing.**
  - Root tests (408 pass today):
    ```bash
    cd paper-league && node --test --test-force-exit tests/*.test.mjs
    ```
  - Kaleydo checks (19 pass):
    ```bash
    cd paper-league/kaleydo && npx tsc --noEmit -p . && node scripts/check/run.mjs
    ```
  - Kaleydo sims (12 pass, about 3 min; only when tennis or bowling physics changes):
    ```bash
    cd paper-league/kaleydo && npm run test:sims
    ```
  - Kaleydo bundle. After any `kaleydo/src` change, rebuild and copy it into `public/kaleydo/`:
    ```bash
    cd paper-league/kaleydo && npx vite build --base /kaleydo/ --outDir /tmp/kbuild --emptyOutDir && rsync -a --delete /tmp/kbuild/ ../public/kaleydo/
    ```
  - Visual check: run the server and screenshot each changed screen at 1280x720, 800x600 and 390x844, with no console errors.
    ```bash
    cd paper-league && PORT=3137 node server.js
    ```
    - Hoops: `window.__hoopsGame`; START · KEYBOARD, then hold and release Space.
    - Kaleydo tennis and bowling: `/kaleydo/`.
    - Close-up character views: `kaleydo/bowl-preview.html` through `npx vite --port 5199`, which needs the GLBs linked in from `public/assets/blender`.
- **Commits:** one commit per task, with a message that says what changed and why. Never commit `.env` or tunnel URLs.
- **Never copy another game's look** (Wii Sports and others). Paper League stays folded paper and cardstock.
- **When blocked, write the question into `PRD_ASTRA_QUESTIONS.md`** and move on to the next task. Do not stop the run.

---

## 1. Paper Hoops — easier, closer, better (highest priority)

Today:
- `public/js/hoops-world.js` is the three.js scene (gym, hoop, net, racks, athlete, ball). It sits under a 2D HUD canvas.
- `public/js/hoops.js` has the game, meter, camera rig and HUD.
- `shared/hoops.js` and `shared/hoops-motion.js` hold the rules, the shot solver, and the motion reading. Tests: `tests/hoops*.test.mjs`.

### H1. Close over-shoulder camera (≈2 h)
- In `cameraPose()` in `hoops.js`, put the camera about 1.6 m behind and 0.45 m to the side of the shooter's head (shooting-hand side), at eye height of about 1.9 m, looking at the rim.
- In the frame:
  - The shooter's shoulder, arm and ball fill the lower third, on one side.
  - The hoop sits in the upper middle and is at least 22% of the screen width at 1280x720.
- During the flight, ease the camera toward the rim by about 25% and slightly up, then return when the next ball arrives. Keep the existing spring rig.
- Portrait (390x844): the same view, pulled back 15%. The hoop must stay fully visible.
- Move the release meter next to the ball and hand (anchored to the world-space hand through `project()`), not at the screen edge. Clamp it on screen.
- **Acceptance:**
  - Screenshots at all three sizes show the hoop large and the hands and ball visible.
  - The meter never covers the hoop.

### H2. Make it easier to play (≈2 h)
- Add assist levels (Easy, Normal, Pro) on the start card. Easy is the default for a first-time phone.
- **Easy:**
  - a 1.6× wider green window;
  - a ghost arc showing where the current raise and flick would go, during practice and on the first rack only;
  - aim is snapped toward the rim within ±6°.
- **Normal:** today's values. **Pro:** a 0.75× green window and no snap.
- Put the parameters in the `shared/hoops.js` config so they can be tested. Add tests: an Easy perfect window is 1.6× Normal, and snap brings aim to 0 within ±6°.
- Give the phone a "your release" feedback line after each shot: early, late, or good, plus left or right. The data is already in the release grade, so only show it (phone UI: `public/js/controller.js`, hoops mode).

### H3. Jolt ball physics (≈4–5 h, highest risk)
- Swap the ball/rim/backboard/net collision in the shot solver for Jolt (`public/vendor/jolt/jolt-physics.js`; in Node, the `jolt-physics` package), and keep the shot record format the game already uses: `path`, `events` (rim/board/score/floor), `made`, `swish`, `resolveAt` and `duration`.
- Bodies:
  - the ball is a sphere: 0.12 m radius, about 0.6 kg, restitution about 0.75;
  - the rim is a ring of 16 capsule segments;
  - the backboard is a box;
  - the net is a funnel sensor that applies drag when the ball is inside and fires `score`;
  - the floor.
- Step at a fixed 240 Hz and record the path at 60 Hz.
- **It must stay deterministic.** The same input gives the same result in Node and in the browser. Simulate the whole shot when it is released (as now), not live.
- **Keep the old solver behind a flag** (`HOOPS.physics = 'jolt' | 'classic'`) until the tests pass with Jolt. Then make Jolt the default.
- **Acceptance:**
  - All existing hoops tests pass with Jolt, or are updated with a written reason.
  - New tests: a perfect release always swishes; a 15% overpowered shot hits the back rim; a bank shot from the wing goes in.
  - Load time increases by less than 1.5 s on a desktop.
- If Jolt can't meet the determinism or load-time requirement, write that up in `PRD_ASTRA_QUESTIONS.md`, keep `classic`, and go on to H4.

### H4. Effects with Effekseer (≈3 h)
- Integrate the EffekseerForWebGL runtime (MIT) with three.js: render it after the scene, and lazy-load it on the first hoops start.
- Effects:
  - swish: a paper-confetti puff through the net;
  - On Fire ball: a paper-flame trail;
  - rim clang: sparks;
  - backboard chip: card fragments (keep `PaperBoard`);
  - money ball: a gold glint;
  - buzzer beater: a burst over the whole screen.
- Authoring: if no `.efk` files can be made (the Effekseer editor is a desktop app), build the same effects with the existing `FoldFx`/`Debris` in 3D (instanced paper quads) and record that choice in `DEPENDENCY_DECISIONS.md`. Either way, keep the effects in one module, `public/js/hoops-fx.js`, behind a single `fx.play(name, worldPos, opts)` API.
- **Acceptance:** every effect is visible in screenshots, the game holds 60 fps at 1280x720 on a laptop, and nothing about the effects changes scoring.

### H5. Visual polish (≈2 h)
- **Athlete:**
  - Use the Foldverse friend GLB (`public/assets/blender/foldverse/*.glb`) instead of the box athlete, with its arms reaching for the hands. Copy the approach in `kaleydo/src/tv/chars/foldverse.ts` `reachForHands()`.
  - Hold the jump and both-arms-up celebration for 0.6 s before the next ball arrives: delay `feedRack` on a make by 0.5 s.
- **Net:** thicker cords (use thin tubes or a line texture so they're 2 px or more at 1080p).
- **Gym:** add lit scoreboard text and a light bloom on the rim glow (only if it's cheap).
- **Two players:** the waiting player stands at the side of the court in 3D.

---

## 2. Golf — visuals and players on the course

Files:
- Rules and physics: `shared/golf-match.js`, `shared/golf-physics.js`, `shared/golf-protocol.js`, `shared/golf-motion.js`.
- Screen: `public/js/desk-golf.js` and `public/js/golf/*` (`art-office.js`, `golfer.js`, `perk-fx.js`, `room.js`).
- Tests: `tests/golf-*.test.mjs`.

### G1. Other players stand by their balls (≈2 h)
- Every player who isn't shooting shows their golfer standing next to their own ball (offset 0.6 m to the side, facing the hole). They have an idle animation and turn to watch the ball in flight.
- After their own shot, a golfer walks to their ball while the next player sets up (a simple walk cycle). The walk is only visual and never delays the turn.

### G2. The ball can hit other players (≈3 h)
- In `shared/golf-physics.js`, add each waiting golfer as a capsule collider (0.25 m radius, 1.1 m tall, scaled to the golfer) in the shot simulation.
- A ball hitting a golfer bounces off with restitution 0.35 and loses 40% of its speed. It must stay deterministic, so the server and the screen get the same result.
- **Events and reactions:**
  - The hit sends an event `{type: 'bonk', player}`.
  - The golfer who was hit staggers, a star pops, and the phone of the player who was hit buzzes.
  - It's a "Bonk!" toast plus an achievement, with no penalty.
  - Players stand where their ball came to rest, so their colliders move as the round goes on.
- Tests:
  - a ball aimed straight at a standing golfer deflects;
  - a ball that misses is unchanged;
  - the same shot gives the same path twice.

### G3. Golf visuals (≈3 h)
- Golfers: switch to the Foldverse friends with arms reaching for the hands, the club in the hands, and an ink outline. Reuse the `reachForHands` and outline code.
- Course: soft shadows, a slightly bigger ball with a short trail, a putting-line preview on the green, a better flag (a cloth-like wave shader), and a hole cam on putts that will drop.
- Hit effects: a turf/paper divot on full swings, a paper-confetti burst for holing out, and a fire trail on a 1.3× power shot.
- **Acceptance:** screenshots of the tee, a fairway shot in flight, the green, and a bonk.

---

## 3. Bowling — more accurate gyro

Files:
- Phone: `kaleydo/src/pad/bowl.ts`, `kaleydo/src/pad/bowlstats.ts`, `kaleydo/src/pad/orient.ts`.
- Screen: `kaleydo/src/tv/bowling/physics.ts`, `game.ts`, `anim.ts`.
- Checks: `bowl-pad-test.ts`, `bowl-game-test.ts`, `bowl-sim.ts`, `bowl-hook-table.ts`.

### B1. Record real throws (≈1 h, needs Ahad and a phone)
- Use the motion recorder at `/kaleydo/capture.html` to record 10 straight throws, 10 hooks to the left, 10 hooks to the right, 5 soft rolls and 5 hard throws.
- Save them as fixtures in `kaleydo/scripts/check/fixtures/bowl/*.json`.

### B2. Throw reading from fixtures (≈3 h)
- **Speed:** the peak forward hand speed. Integrate the gravity-removed acceleration along the swing direction between the backswing apex and the release, and take the gyro pitch rate × the arm length (0.65 m) as a second estimate. Blend the two, and map them to lane speed so that 5–9 m/s of hand speed becomes 6–10 m/s of ball speed.
- **Release:** release when the swing passes the bottom and the pitch rate falls below 40% of its peak. Don't rely on the button-release time alone, which is laggy.
- **Hook:** use the wrist roll at release (the gyro rate around the phone's long axis during the last 120 ms) plus side tilt. Ignore yaw drift.
- **Aim:** use the heading change from the start of the approach to release, relative to the heading calibrated at setup.
- **Calibration:** use the first two practice throws to scale each player's speed and hook, and store it on the phone (`localStorage`, with try/catch).
- **Acceptance:** on the fixtures, at least 90% of straight throws are classified as straight, at least 85% of hooks go the right way, and speed ranks soft < normal < hard on all fixtures. Add `bowl-fixture-test.ts` to `run.mjs`.

### B3. Feedback (≈1 h)
- The phone shows the speed (mph), the hook amount, and the release timing after every throw.
- The screen draws a faint predicted line before the ball is released (practice frames only).

---

## 4. Tennis — racket contact that feels and looks accurate

Files:
- Rules: `kaleydo/src/tv/tennis/match.ts`, `shot.ts`, `player.ts`.
- Phone: `kaleydo/src/pad/main.ts`, `kaleydo/src/pad/swing.ts`.
- Character: `kaleydo/src/tv/chars/rig.ts`, `kaleydo/src/tv/chars/foldverse.ts`.
- Screen: `kaleydo/src/tv/app.ts`.

### T1. The racket matches the phone (≈3 h)
- In arcade mode, drive the racket's orientation from the phone's own orientation (`input.racket[slot]`, already sent) instead of only the canned pose. Blend 70% phone and 30% pose so it stays readable, and apply it in the game hand's frame.
- Keep the friend's paw on the grip (`reachForHands` already does this).
- **Acceptance:** with the phone held still, turning it 90° turns the racket face about 90° on screen, with less than 80 ms delay on the local network.

### T2. Contact feel (≈2 h)
- **Hit-stop:** freeze for 50 ms on a sweet-spot hit and 25 ms otherwise.
- **Ball squash:** stretch the ball along its velocity for 2 frames.
- **Strings:** a ripple shader on the racket face at the contact point.
- **Sound:** pitch and volume depend on the distance from the sweet spot and on the swing speed.
- **Phone haptics:** a short strong buzz on a sweet-spot hit and a dull double buzz on a frame hit.
- **Sweet spot:** compute the contact point on the racket face from the real racket transform at contact. Off-centre hits lose up to 25% of their pace and spray up to 4° off line. Clean hits get a brief white streak.
- Show the contact quality on the phone after each hit as one word: CLEAN, OK or FRAME.

### T3. Swing reading (≈2 h)
- Record forehand, backhand, slice, topspin, lob and smash swings with `/kaleydo/capture.html`, 8 of each, and store them as fixtures.
- Tune `swing.ts` and `shot.ts` against the fixtures. Add `tennis-swing-fixture-test.ts`, which must classify at least 85% of the fixtures correctly.

---

## 5. Phone controller app — smoother, clearer, one look

Today there are three phone UIs that look different from each other:
- the party/lobby controller: `public/controller.html` and `public/js/controller.js` (hoops, golf, hockey);
- the Kaleydo pad: `kaleydo/src/pad/main.ts` and `pad.css` (tennis, bowling, duel, archery, baseball);
- golf: `public/js/golf-phone.js` and `public/css/golf-phone.css`.

### M1. One design system for all phone screens (≈3 h)
- Write shared tokens: colours, type scale, radii, the cardstock shadow, and the button sizes (large tap targets, at least 56 px high). Put them in `public/css/phone-tokens.css` and import that file into all three UIs. The Kaleydo pad imports it through its CSS.
- One layout for every game:
  - a top bar with the game, your seat colour and a connection dot;
  - in the middle, the held item (racket/club/ball) or a status card;
  - at the bottom, the one main action button plus at most two smaller ones.
- Dark and light themes that follow the system setting, with WCAG AA contrast.
- **Acceptance:** screenshots of every game's phone screen at 390x844 and 360x740 look like one app. Nothing scrolls sideways, and no button is smaller than 48 px.

### M2. Flow and onboarding (≈2 h)
- Join flow: scan the QR, enter a name and pick an avatar (one screen), grant motion permission with a clear reason, then a 10-second "hold it like this" calibration. Each step has a progress dot.
- Remember the name, avatar, handedness and calibration per phone. Rejoining the same room skips straight to play.
- Reconnect: if the socket drops, show "Reconnecting…" and rejoin the same seat automatically within 10 s. Never send the player back to the start.
- Screen wake lock while in a room (`navigator.wakeLock`, with a fallback when it isn't supported). Lock to portrait where the game needs it.

### M3. Feel (≈2 h)
- Haptics for every action, with one strength scale: tap, confirm, hit, big moment. Only where `navigator.vibrate` exists; iOS has none, so show a visual pulse instead.
- Sounds on the phone are optional and off by default, with one mute toggle.
- Motion: reduce the phone's work per sensor packet, and send at 60 Hz unless the game needs more (golf and tennis swings get 120 Hz only during a swing window). Measure the phone's CPU before and after in Chrome DevTools remote profiling.
- The ping indicator (extra idea 3) lives in the top bar.

### M4. Installable app (≈1 h)
- Add a web app manifest and icons so "Add to Home Screen" works. Add a service worker that caches only the controller's static files, never socket traffic.
- **Acceptance:** Lighthouse PWA "installable" passes on the controller page.

---

## 6. Website — design and feel

Files:
- Pages: `public/index.html` (lobby), `public/login.html`, `public/athlete.html`.
- Styles: `public/css/screen.css`, `public/css/cardstock.css`.
- Scripts: `public/js/main.js`, `public/js/paper-showcase.js`, `public/js/hero.js`.

### W1. Design audit and tokens (≈2 h)
- Inventory every colour, font size, spacing value and shadow in `screen.css`. Collapse them into tokens (shared with M1 where they match). Delete unused rules: `screen.css` has grown through many rounds.
- Keep the folded paper and cardstock identity. Make it calmer: fewer competing colours, one accent (orange), and a consistent 8 px spacing grid.

### W2. Lobby layout (≈3 h)
- **Hero:**
  - a live 3D preview of the selected sport (tennis by default);
  - the room code and QR card on the right;
  - one primary call to action: "Pick a game".
- **Game grid:**
  - live games first, with a clear player count and a "phone controller" badge;
  - the "coming soon" cards smaller and in their own row;
  - a short looping clip or animated preview on hover (or on tap, on mobile).
- **Joined phones:** a strip of avatars that pops in when a phone joins.
- **Responsive:** 1440, 1280, 1024, 768 and 390 widths, all with no sideways scroll.
- **Acceptance:** screenshots at every width.

### W3. Motion and transitions (≈2 h)
- Moving between pages (lobby to a game and back) uses a paper fold or unfold transition (View Transitions API, with a plain fade fallback). Respect `prefers-reduced-motion`.
- Buttons get a small press and lift, cards a hover tilt (at most 3°), and focus rings are visible everywhere.

### W4. Speed and polish (≈2 h)
- Load each game's code only when that game is picked (dynamic `import()`). The lobby downloads less than 400 KB of JS on its first load.
- Fonts: preload the one used above the fold and use `font-display: swap`. Images: correct sizes, and lazy-load anything below the fold.
- Accessibility: every control reachable by keyboard, alt text, and all text at AA contrast.
- **Acceptance:** Lighthouse on the lobby (desktop) scores at least 90 for performance, at least 95 for accessibility, and at least 95 for best practices.

---

## 7. Extra ideas (pick if time is left; each ≤2 h)

1. **Instant replay:** the last 4 s of a great shot from a cinematic angle. Kaleydo already records poses, so copy that for hoops and golf.
2. **Saved calibration profile:** each phone keeps its own grip, swing and throw calibration across games (one `localStorage` key, synced to the profile when signed in).
3. **Latency display:** a small ping and frame-rate indicator on the phone; warn when it goes over 120 ms.
4. **Button mode for accessibility:** every motion game is playable with taps only (it exists in parts; finish hoops, golf and bowling).
5. **Daily challenge:** one seeded hoops rack, golf hole or bowling frame per day, with a shared leaderboard.
6. **Party mode:** a playlist of 3 sports with one total score and a podium at the end.
7. **Spectator reactions:** phones that aren't playing can send cheers and emotes that pop over the crowd.
8. **Bring the paper-plane modes back:** Flight, Grand Prix and Isles stay "coming soon" until they have their own PRD.

---

## 8. Order and budget

| Window | Tasks |
|---|---|
| 1 | H1, H2 |
| 2 | H3 (Jolt) |
| 3 | H4, H5 |
| 4 | W1, M1 (shared tokens first, so everything after uses them) |
| 5 | M2, M3, M4 |
| 6 | W2, W3 |
| 7 | G1, G2 |
| 8 | G3, B1 (needs a phone), B2 |
| 9 | B3, T1, T2 |
| 10 | T3, W4, extras |

Done means: every acceptance check is met, every test passes, the screenshots are attached to the commit message or in `docs/captures/`, and open questions are in `PRD_ASTRA_QUESTIONS.md`.
