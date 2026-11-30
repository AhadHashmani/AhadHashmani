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
