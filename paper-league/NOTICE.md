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

## Typefaces

`public/fonts/baloo-2.woff2` (Baloo 2) and `public/fonts/nunito.woff2` (Nunito)
are bundled so the arcade reads the same offline as it does online. Both are
licensed under the SIL Open Font License 1.1; the OFL permits redistribution as
part of this project. The Latin subsets were fetched from Google Fonts.
