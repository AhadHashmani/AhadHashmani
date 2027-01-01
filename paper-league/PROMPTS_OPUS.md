# Paper League: prompts for the next big round (Opus)

One prompt per session. Run them in order: prompt 1 builds the motion and test tools that every later prompt depends on. Each prompt assumes a fresh session in `paper-league/` on an up-to-date `main`.

Start each session by pasting the **shared preamble**, then the prompt.

| # | Session | Suggested effort | Needs your phone? |
|---|---|---|---|
| 1 | Motion foundation and test harness | xhigh | Yes, for 15 minutes of recordings |
| 2 | Paper Hoops: game feel | xhigh | Yes, to check |
| 3 | Paper Hoops: visuals and presentation | high | No |
| 4 | Golf: visuals | high | No |
| 5 | Golf: swing feel and gyro | xhigh | Yes, to check |
| 6 | Tennis: characters that really differ | high | No |
| 7 | Tennis: racket, contact and camera | xhigh | Yes, to check |
| 8 | Bowling, Sword Duel, Archery, Home Run Derby | high | Yes, to check |
| 9 | Air Hockey and the paper-plane modes | high | Yes, to check |
| 10 | Lobby, phone app, Pages and bug sweep | high | Yes, to check |
| 11 | Full playtest and regression pass | high | Yes |

---

## Shared preamble (paste first in every session)

```text
You are working on Paper League, a phone-as-controller party sports arcade. The screen runs in a browser (three.js) and each player's phone is the controller (gyro, accelerometer, touch). Live build: https://ahadhashmani.github.io/AhadHashmani/ (GitHub Pages, peer pairing over WebRTC). The local Node server also works: `cd paper-league && PORT=3137 node server.js`.

Repo layout you need:
- paper-league/public/js: screen games (hoops.js + hoops-world.js + hoops-fx.js, desk-golf.js + golf/*, desk-hockey.js, race.js, flight.js, isles*.js), phone controller (controller.js, golf-phone*.js, phone-feedback.js)
- paper-league/shared: rules, physics and motion reading shared by server, screen and tests (hoops*.js, golf-*.js, motion.js)
- paper-league/kaleydo: TypeScript sub-app (Vite) for Tennis, Bowling, Sword Duel, Archery, Home Run Derby. TV code in kaleydo/src/tv, phone pad in kaleydo/src/pad. Built into public/kaleydo/.
- paper-league/tools/pages: GitHub Pages build and check (read tools/pages/README.md)
- Docs worth reading only when relevant: PRD_ASTRA.md (last round's plan, mostly done), PRD_ASTRA_QUESTIONS.md, DEPENDENCY_DECISIONS.md

How to work:
1. Read the code you will change before you change it. For files over 1,500 lines, read the parts you need by line range. Understand the current behaviour, tests and data flow first.
2. Write your plan into docs/plans/<session-name>.md (goal, findings, steps, risks), then do it. Update the file as you go and finish it with what was done and what is left.
3. Keep rules and physics deterministic and covered by tests. Change tests only when the behaviour is meant to change, and say why in the commit.
4. Visual and feel work must be checked by looking, not assumed. Run the game in a browser (Playwright is installed: `playwright-core`) and take screenshots at 1920x1080, 1280x720 and a 390x844 phone portrait. Look at them and fix what looks wrong before calling anything done. Save the final screenshots under docs/captures/<session-name>/.
5. Motion work must be checked with recorded or synthetic sensor streams replayed through the real code path (see prompt 1's harness once it exists). Never tune a gyro threshold blind.
6. Checks before every commit:
   - root tests: `cd paper-league && node --test --test-force-exit tests/*.test.mjs`
   - if kaleydo changed: `cd paper-league/kaleydo && npx tsc --noEmit -p . && node scripts/check/run.mjs`, then (if tennis or bowling physics changed) `npm run test:sims`, then rebuild the bundle: `npx vite build --base /kaleydo/ --outDir /tmp/kbuild --emptyOutDir && rsync -a --delete /tmp/kbuild/ ../public/kaleydo/`
   - Pages build still works: `node tools/pages/build.mjs <empty temp dir>`
   - no new console errors in the games you touched.
7. Commit in small logical steps on a branch named for the session (for example `hoops-feel`). Write messages that say what changed and why. Push the branch and open a PR into main when the session is done. Do not merge unless told to.
8. Originality: feel, pacing and controls may take inspiration from the best motion-control sports games, but the look is Paper League's own: folded paper, cardstock, the Foldverse animal friends. Never copy another game's characters, art, music, sound effects, UI layouts, logos or names.
9. If something needs a real phone or a decision from me, add it to PRD_ASTRA_QUESTIONS.md with what you need and why, and keep going with everything else.
10. At the end, reply with: what changed (by feature), screenshots folder, test results, what you could not verify, and the top 3 next improvements you would make.
```

---

## Prompt 1: motion foundation and test harness

```text
Goal: make phone motion feel accurate and immediate in every game, and build the tools that let us prove it. Every later session depends on this one.

Context:
- Phone sensors are read in several places: public/js/controller.js (party games), public/js/golf-phone-sensors.js and golf-phone.js (golf), kaleydo/src/pad/* (orient.ts, swing.ts, bowl.ts, sword.ts, lift.ts, pipeline.ts) for Kaleydo sports, shared/motion.js (MotionReader, OneEuroFilter, tilt and aim), tools/gen-gyro-fusion.mjs.
- There is a motion recorder at /kaleydo/capture.html (kaleydo/src/pad/capture*.ts). The fixture folders kaleydo/scripts/check/fixtures/bowl and /tennis do not exist yet.
- Recent commits added a neutral grip, portrait tilt for both gravity signs, filtering out shake that is only linear motion, and playtest tracing (public/js/playtest.js).
- On the Pages build, inputs go over WebRTC (tools/pages/party.js).

Do:
1. Audit. Map every path from sensor event to game input: which sensor fields, filters, rates, coordinate frames and calibration each game uses. Write it as a table in docs/plans/motion-foundation.md. Mark duplicated or conflicting logic (for example two different tilt formulas, or two different swing detectors).
2. One motion core. Bring the duplicated pieces together into one shared module used by every phone UI, covering:
   - sensor fusion to a quaternion, with gyro bias estimated while the phone is held still;
   - gravity removal;
   - handedness and grip calibration;
   - the One Euro filter with per-game presets;
   - a per-phone calibration profile kept in localStorage.
   Keep each game's public behaviour unless it is clearly wrong. Kaleydo is TypeScript and the party controller is plain JS; choose the least disruptive way to share the code (for example a plain ES module that both import) and explain the choice.
3. Latency.
   - Timestamp every packet on the phone and show the sensor-to-screen delay in a debug overlay (toggle with the ` key on the screen).
   - Send at 60 Hz when idle and 120 Hz inside swing, throw and shot windows; batch the samples, and send the shape of a swing rather than only its peak.
   - Target: under 50 ms from sensor to screen on the same Wi-Fi, and under 90 ms over WebRTC on Pages.
   - Find and remove any delay that doesn't need to be there (timers, requestAnimationFrame hops, JSON size).
4. Recording and replay harness.
   - Extend capture.html so it records labelled takes for every game gesture: hoops shot, golf full swing and putt, tennis forehand, backhand, serve, slice, lob and smash, bowling straight and hook, sword slash and block, archery draw, bat swing, hockey tilt.
   - Save takes as JSON that can be downloaded from the phone and committed.
   - Write a Node replay harness (tests/motion-replay/*.mjs plus a kaleydo script) that sends recorded takes through the exact code path each game uses and checks the classification and key numbers.
   - Make synthetic generators for each gesture too, so CI has coverage before real takes exist.
5. Recording guide. Write docs/motion-recording.md: a 15-minute script for me to record every gesture on my phone (how many takes of each, how to hold the phone, where the files go).
6. Fix real bugs you find during the audit, each with a test.

Done when:
- one motion core is used everywhere;
- the latency overlay works;
- the replay harness runs in the root test suite and the Kaleydo checks on synthetic takes;
- the recording guide exists;
- every existing test still passes.
```

---

## Prompt 2: Paper Hoops, game feel

```text
Goal: Paper Hoops should feel like the best motion-control three-point contest: a natural shooting motion, instant readable feedback, a satisfying swish, and a camera that makes every shot feel like yours. Match the feel of the great ones; keep the look our own.

What the live build looks like right now (1024x768):
- The camera sits far back and tilted. The hoop is small and off to the left. The shooter is cropped at the bottom-left, and the ball cart fills the middle of the frame.
- The release meter floats at the left edge, away from the ball.
- The result label ("OFF · FLAT") sits over the court.
- The start card says "Twenty-five balls" and "25 attempts", but its illustration says "27 balls / 60 sec".
- The phone flow is: tap Grab or tip the phone down to pick up a ball, then lift, then flick forward in the green. With touch or Space, hold and release.

Files: public/js/hoops.js, hoops-world.js, hoops-fx.js, shared/hoops.js (rules, racks, Jolt solver behind HOOPS.physics), shared/hoops-motion.js, the hoops part of public/js/controller.js, tests/hoops*.test.mjs.

Design targets (write them into the plan and tune to them):
- Camera. Behind the shooter, slightly over the shooting shoulder. The rim sits in the upper-middle third at about 25% of the screen width at 1280x720. The shooter's upper body, arm and ball sit in the lower third.
  - During the flight, push in smoothly toward the rim and slow time by 15% for the last 0.4 s on a shot that is going in.
  - Between racks, a quick arc move of 0.6 s or less.
  - Check it at all three screen sizes.
- Shooting motion. Hold the phone like the ball: raise it to set, then push up and forward to shoot, like a real jump shot.
  - Power is the upward and forward speed at the moment of release. Direction is the phone's yaw relative to the grip calibrated at the start of each rack.
  - Arc comes from the release angle.
  - Release happens when the push's acceleration peaks and then falls, not on a button.
  - Grabbing a ball is automatic when the ball arrives in the hand. Remove the need to tap Grab or tip the phone down (keep it as an optional setting if tests rely on it).
- Forgiveness. An auto-calibrated "perfect" power band that learns each player's natural push over the first three practice shots.
  - Easy assist pulls a nearly-good shot toward the rim, and the help is never visible as a cheat.
  - Track make rates with synthetic players of three skill levels. Targets for a competent player: Easy about 65%, Normal about 45%, Pro about 30%.
- Feedback. Within 100 ms of release:
  - a short shot-quality sound;
  - phone haptic where supported, and a visual pulse on iPhone;
  - the ball's trail colour shows the quality.
  - The result word (SWISH, BANK, RIM IN, SHORT, LONG, LEFT, RIGHT) appears at the rim, not over the floor.
  - The phone shows the same word plus one tip ("a little softer", "aim slightly right").
- Pacing.
  - Ball-to-hand 0.45 s. A snappy rhythm with no dead time.
  - Tempo music that speeds up in the last 10 seconds.
  - A crowd that builds on streaks and goes silent-then-roar on money balls.
  - A clear buzzer: a shot released before the horn counts.
- Modes.
  - Three-point contest (solo and 2-player alternating).
  - A free-shoot practice mode with a ghost arc.
  - A 2-player head-to-head "Horse"-style challenge (original rules; name it something paper-themed).
- Fix the 25 vs 27 inconsistency so every UI string agrees with shared/hoops.js.

Verify:
- Replay synthetic and (if present) recorded shot takes through the real path.
- Add tests: release detection, power learning, and Easy/Normal/Pro make rates within ±8% of the targets.
- Play it in the browser with keyboard and with synthetic phone input; take screenshots of the camera at release, in flight, at the swish and at the rack move.
- Confirm the Pages build.
```

---

## Prompt 3: Paper Hoops, visuals and presentation

```text
Goal: make Paper Hoops look like a polished, original paper-craft sports game.

Scope: hoops-world.js, hoops-fx.js and the hoops HUD in hoops.js and CSS. Do not change rules or physics; prompt 2 owns the feel.

Do:
- Arena.
  - A paper-craft gym with depth: layered cardstock bleachers, banners with Paper League's own marks, a scoreboard showing live score and clock, and light from above with soft shadows and ambient occlusion (baked or cheap SSAO).
  - The court: warm wood with subtle plank variation, crisp painted lines, and a slightly glossy reflection of the hoop and players if it stays above 60 fps.
- Hoop. Glass-like backboard with a paper frame, an orange rim, and a cloth-feel net (verlet or bone-driven) that snaps on swishes and jostles on rim-ins. The ball visibly dents the net.
- Shooter.
  - Use the player's Foldverse friend (public/assets/blender/foldverse/*.glb, arms reaching for the hands as kaleydo/src/tv/chars/foldverse.ts does), in the player's jersey colours and number.
  - Animations: idle dribble, catch from the rack, set, jump shot, follow-through hold, and celebration or disappointment with 3 variants each, chosen by shot quality and streak.
- Crowd. Instanced paper fans: randomised colours, signs and hats, cheering waves on streaks, and a few fans who react in close-up to money balls.
- Effects (hoops-fx.js). Swish burst, On Fire paper flames on the ball and trail, a gold shimmer on money balls, a rim clang spark, and a buzzer-beater slow-motion moment with a screen-wide paper burst.
- HUD.
  - One clean top strip: score, time, rack dots and streak.
  - The release meter sits near the ball or hand and never overlaps the rim.
  - Big readable result words.
  - Must work at 390x844 portrait.
- Performance: 60 fps at 1280x720 on a mid-range laptop. Measure it and write the numbers in the plan.

Verify: screenshots at each stage of a shot and of the buzzer moment at all three sizes. Before and after comparison images. No new console errors.
```

---

## Prompt 4: Golf, visuals

```text
Goal: Golf should look beautiful and readable: a cosy giant-office world seen from a tiny paper golfer's eye level.

What the live build looks like right now (hole 1, "Orientation Day"):
- The carpet is flat blue with no texture.
- The lighting is flat and there's little sense of scale.
- The box fan looks crude.
- The cup and target are hard to find.
- The HUD has up to nine overlapping panels: hole card, player-up banner and toast, player card, carry note, power meter, club picker, lie text, key hints, and the bottom button row.
- Foldverse friends stand in the background with no context.

Files: public/js/desk-golf.js, public/js/golf/* (art.js, art-office.js, art-fire.js, golfer.js, perk-fx.js, workers.js, elevator.js, screens.js), public/golf.html and the golf CSS.

Do:
- Art direction. Write a one-page look guide in the plan: palette, materials, lighting, and 3 reference moods written in words (no copying).
  - Scale cues everywhere: giant staples, pencil shavings, coffee rings, sticky notes as hazards, cable trenches, a keyboard ridge.
- Materials and lighting.
  - Textured carpet (fibre normal map or procedural), wood desk grain, paper and cardboard folds.
  - Warm window light with long soft shadows, and desk-lamp pools on indoor holes.
  - Light fog for depth. Tone mapping and colour grading. Keep 60 fps.
- Course readability.
  - A clear flag and cup with a glowing ring.
  - The aim line shows the carry point and the expected roll. Slope arrows only when asked (G), and clean.
  - Hazards and lies are visually distinct (carpet vs desk vs paper vs tape).
- Golfers. The Foldverse friends with proper club grip and swing animation (the recent commits fixed hand placement; keep it), caps and gloves, an idle animation, and reactions: a sinking putt, a near miss, a bonk.
- Camera.
  - Address cam close behind the golfer.
  - A flight cam that follows the ball and frames the landing.
  - A putt cam low to the green.
  - A short hole flyover with a skip.
  - A replay cam for holes-in-one and chip-ins.
- HUD. Redesign as one top bar (hole, par, strokes, wind/airflow, player) and one bottom tray (club, power, lie). Everything else only when relevant. Nothing overlaps at 1280x720 or 390x844. Keyboard hints fold into a "?" panel.
- Effects: carpet-fibre puffs on impact, paper divots, a putt drop with a confetti burst, and Office Perk effects that read clearly.

Verify: screenshots of tee, flight, landing, putt, hole-out and bonk on at least 3 different holes, at all three sizes. Before and after images. 60 fps measured.
```

---

## Prompt 5: Golf, swing feel and gyro

```text
Goal: swinging the phone like a club should feel exactly right: small swings go short, big swings go far, and the direction follows the swing.

Context: shared/golf-motion.js (free-axis swing tracking, power curve with floor and ceiling; putter range widened), public/js/golf-phone*.js, shared/golf-physics.js, shared/golf-match.js, tests/golf-*.test.mjs. Use the motion core and replay harness from prompt 1.

Do:
- Measure, then tune.
  - Build a set of synthetic swings (quarter, half, three-quarter, full and over-swing at 3 tempos) and recorded ones if present.
  - Plot power against swing size and tempo. The curve must be smooth, with no dead zone and no jump: small swing about 20–30%, full swing 100%, over-swing up to 130% with growing error.
- Direction. Club-face angle at impact (from the fused orientation) and swing path decide start line and curve: draw, fade, hook, slice. Show the outcome shape on the phone after the shot.
- Tempo and timing. Reward a smooth transition; a rushed downswing adds spray. Show the tempo as a small graphic on the phone.
- Putting. Pendulum stroke reading with a fine range. A putt preview line. Long putts shouldn't need a big swing (make the scale adapt to the distance).
- Phone UI. A live club image that follows the phone, the power ring while swinging, and haptic at impact. After the shot: power %, face angle, path, tempo.
- Forgiveness settings: Casual, Standard, Pro.

Verify:
- Replay tests for every swing class.
- Tests for the power curve's smoothness and direction from face and path.
- Play a full 3-hole round with synthetic input.
- List in PRD_ASTRA_QUESTIONS.md exactly what I should try on my phone.
```

---

## Prompt 6: Tennis, characters that really differ

```text
Goal: each tennis character must look, move, sound and play clearly differently, and players should see and feel that difference immediately.

Context:
- kaleydo/src/tv/tennis/characters.ts: 5 animals (fox Dash, bear Power Shot, frog Super Hop, rabbit Pinpoint, penguin Freeze) with speed, accel, power, reach, high, drain and size stats.
- Stats are applied in match.ts and player.ts. Rigs and friends live in kaleydo/src/tv/chars/* (rig.ts, foldverse.ts, look.ts).
- Models come from tools/build-foldverse-friends.mjs and are stored in public/assets/blender/foldverse/*.glb.
- The character and opponent pick is in flow.ts settings. The ability HUD is in ui/hud.ts and the phone's ability button is in pad/main.ts.
- On the live build the players are about 20 px tall at 1211x908. You can't tell who is who, and a quick start skips the character pick.

Do:
- Visibility.
  - Raise the in-match camera framing and character scale so each player is at least 60 px tall at 1280x720 on the near side, and keep the far player readable.
  - Give each character a coloured ground ring and a name tag in their colour.
  - Silhouettes must differ: bear wide and tall, frog low and wide, rabbit tall ears, penguin round, fox slim with tail.
- Movement personality.
  - Distinct run cycles and speeds: the bear lumbers, the fox sprints with lean, the frog hops (and covers ground in hops), the rabbit is quick with small steps, the penguin waddles and slides on a dive.
  - Distinct ready stances and swing styles (the bear has a big wind-up, the rabbit a compact, precise swing).
- Play differences that matter. Tune the stats so matchups feel different, and prove it with the existing sims plus new ones:
  - the bear wins power rallies but loses to drop shots;
  - the fox retrieves everything;
  - the frog kills high balls;
  - the rabbit places it on the lines;
  - the penguin outlasts in long rallies.
  - Add a matchup table test: every character beats at least one other character more than 55% of the time over many CPU-vs-CPU games, and none wins more than 70% overall.
- Abilities.
  - Each gets a signature visual and sound.
  - The ability meter is shown near the character and on the phone.
  - A short cinematic flash when it triggers (under 0.5 s, no gameplay pause over 0.2 s).
- Personality.
  - Entry animation, point-won and point-lost reactions (3 each), match-win celebration.
  - A short paper "voice" sound set per character (original synthesised sounds, no copied audio).
- Character select.
  - Always shown before a match unless a player has saved one.
  - 3D turntable of the friend, stat bars, ability demo loop.
  - The phone can pick too.
  - The CPU picks a character that fits its difficulty.

Verify: screenshots of the select screen, each character mid-rally, and each ability at 1280x720 and 390x844. The Kaleydo checks, the sims, the new matchup test. Rebuild the bundle.
```

---

## Prompt 7: Tennis, racket, contact and camera

```text
Goal: hitting the ball should feel precise and satisfying. The on-screen racket matches the phone; contact is crisp; shot type and direction come from the real swing.

Context:
- Local arcade tracks phone turns in the hand frame (T1) and measures racket contact for pace, spray and hit feedback (T2).
- Returns resolve at swept racket contact, and wrist reversals are tracked.
- Files: kaleydo/src/pad/swing.ts, pad/main.ts (swingCurve, held-item view), tv/tennis/match.ts, shot.ts, player.ts, camera.ts, chars/rig.ts, chars/foldverse.ts.

Do:
- Racket fidelity.
  - The racket's orientation on screen follows the phone with under 60 ms delay, blended with the animation only as much as needed so it reads.
  - Forehand vs backhand comes from which side the racket is on and the face direction, not only swing direction.
  - The paw must stay on the grip through every swing.
- Contact.
  - Hit-stop scaled by quality, a squash-and-stretch on the ball, a string flash, a racket vibration, and sound layered by quality and speed. Phone haptic at the exact contact frame.
  - Sweet-spot hits look and sound clearly different from frame hits.
- Shot reading.
  - Swing path, speed and face angle at contact set pace, topspin or slice, height and direction.
  - Timing (early or late) sets cross-court vs down-the-line, the way real tennis does.
  - Lob, drop, smash and serve each come from a natural motion.
  - Use prompt 1's replay harness with synthetic and (if present) recorded takes. Target at least 85% correct classification on recorded takes.
- Assists.
  - Auto-run is on by default: the player moves toward the ball, with an optional manual mode using a tilt/joystick option.
  - The timing window is shown as a subtle ring around the ball as it approaches in Easy mode.
- Camera. A broadcast-style camera that follows play a little, with the near player large enough to read the swing. An optional behind-the-player camera. Short replays on great points.
- Phone. The held racket on the phone matches its orientation. After each hit, show the shot type, quality (CLEAN, OK or FRAME) and timing.

Verify:
- Replay tests for each stroke.
- Latency measured with prompt 1's overlay.
- Screenshots of the contact frame for each stroke.
- Sims pass. Rebuild the bundle.
```

---

## Prompt 8: Bowling, Sword Duel, Archery and Home Run Derby

```text
Goal: raise the four other Kaleydo sports to the same standard as tennis: accurate motion, crisp feedback and a polished look.

Files: kaleydo/src/tv/bowling/*, duel/*, archery/*, baseball/*, and the matching pad files (bowl.ts, bowlstats.ts, sword.ts, lift.ts, swing.ts), plus the checks in kaleydo/scripts/check.

For each sport:
1. Play it with keyboard and synthetic phone input. Write down the 5 biggest problems in the plan.
2. Motion. Replay tests through prompt 1's harness.
   - Bowling: speed from the real arm swing, hook from the wrist roll at release, aim from the heading.
   - Sword: the slash direction and the block angle follow the phone 1:1.
   - Archery: the draw distance comes from pulling the phone back, and aim follows the phone with a steadiness mechanic.
   - Home Run Derby: swing timing and the bat plane decide launch angle and pull vs opposite field.
3. Feel. Hit-stop, haptics, sound layers, camera moves on big moments: strike, perfect parry, bullseye, home run.
4. Look. Use Foldverse friends with proper prop grip, a venue polish pass, crowd reactions, and readable HUD at all 3 sizes.
5. Phone. A live view of the held item, and clear stats while waiting (bowling stats exist; add equivalents for the other three sports).

Verify: screenshots of each sport's key moments, the Kaleydo checks and sims pass, and the bundle is rebuilt.
```

---

## Prompt 9: Air Hockey and the paper-plane modes

```text
Goal: make Desk Air Hockey, Flight, Paper Grand Prix and Paper Isles fun to play with the phone and good-looking.

Files: public/js/desk-hockey.js, party/airhockey.js, race.js, regatta.js, flight.js, isles*.js, and the matching phone modes in controller.js.

Do:
- Air Hockey.
  - Direct mapping: tilt or drag moves the mallet with no lag, and the fastest flick decides shot power.
  - Puck physics with spin and a satisfying clack.
  - Goal replays.
  - A paper-craft table with light glow and score flip cards.
- Flight, Grand Prix and Isles.
  - Steering from a neutral grip with a clear on-screen tilt indicator.
  - Consistent controls across the three modes.
  - Fix any crash in the console; race.js RaceGame.drawProps threw before.
  - Give each mode one signature improvement: drift and boost for Grand Prix, gate rings for Flight, landing scoring for Isles.
- Decide with evidence which modes are ready to stay on the home page and which should be marked "coming soon". Write the reasoning in the plan and tell me in the final reply.

Verify: screenshots of each mode in play, and replay tests for the steering mapping.
```

---

## Prompt 10: lobby, phone app, Pages and bug sweep

```text
Goal: the whole product feels finished: one clean lobby, a smooth phone app, and no rough edges on the Pages build.

Known issues to fix:
- Unhandled promise rejections: "InvalidStateError: Transition was aborted because of invalid state. Document hidden" from the view transitions. Catch them and fall back cleanly.
- The Kaleydo screen header says "PHONE REMOTE · SAME WI-FI" on the Pages build, where pairing works over WebRTC. Use copy that fits each host.
- The Kaleydo bar at the top of the arcade view takes about 110 px. Collapse it during play.
- Hoops text inconsistency (25 vs 27 balls), if prompt 2 didn't already fix it.
- Search for other inconsistencies: player counts, game names and button labels should match across the lobby, the cards and the phone.

Do:
- Lobby.
  - Fast first paint, live previews, and clear game cards with player counts.
  - A "recently played" row.
  - Accessible at 390 px.
  - Lighthouse: at least 90 for performance and at least 95 for accessibility and best practices.
- Phone app.
  - The same look in every game.
  - Joining in under 10 seconds from a QR scan.
  - Reconnect that keeps your seat.
  - Clear motion permission prompts on iOS and Android.
  - Haptics or a visual pulse.
  - A settings sheet: handedness, sensitivity, assist level, sound.
- Pages.
  - Harden peer pairing: retry, fallback servers, and a clear message when WebRTC is blocked.
  - Extend tools/pages/check.mjs to pair and play one action in every game.
  - Add a GitHub Action that builds and checks Pages on every PR to main (don't deploy from it unless a deploy workflow already exists).

Verify: Lighthouse reports saved in docs/captures/, check.mjs passes for every game, and screenshots of the phone app in 3 games.
```

---

## Prompt 11: full playtest and regression pass

```text
Goal: prove the game is better and stable before the next round.

Do:
1. Run every test suite, the Kaleydo checks and sims, the Pages build and check, and Lighthouse.
2. With Playwright, play every game end to end (start, several actions, finish, rematch, return to lobby) with keyboard and synthetic phone input, on desktop and phone sizes. Record a short video or GIF of each.
3. Check frame rate in every game and list anything under 55 fps.
4. Go through the PRD_ASTRA_QUESTIONS.md items and the plans in docs/plans/. List what is still open.
5. Fix what you can in this session (small, safe changes with tests).
6. Write docs/REPORT_<date>.md:
   - per game: state, screenshots and known issues;
   - a motion accuracy table from the replay harness;
   - latency numbers;
   - a ranked list of the next 10 improvements.

Reply with the report summary and the list of things I must test on my phone.
```
