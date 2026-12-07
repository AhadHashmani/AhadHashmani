import test from 'node:test';
import assert from 'node:assert/strict';
import { TennisMatch, COURT, AIM_MARGIN, GRACE, REACH, SWING_WINDOW, PERFECT_WINDOW } from '../shared/tennis.js';

test('tennis: generous windows, and aimed shots always land inside the lines', () => {
  assert.ok(GRACE >= 0.9 && SWING_WINDOW >= 0.3 && PERFECT_WINDOW >= 0.18);
  const m = new TennisMatch();
  for (const kind of ['flat', 'topspin', 'slice', 'lob', 'drop', 'smash', 'power', 'chip']) {
    for (const tilt of [-1, -0.5, 0, 0.5, 1]) {
      for (const power of [0, 0.5, 1]) {
        for (const aimY of [-1, 0, 1]) {
          m.player.swingKind = kind; m.player.tilt = tilt; m.player.aimY = aimY;
          const r = m.aimTarget({ side: 'forehand', power, perfect: false });
          assert.ok(Math.abs(r.x) <= COURT.half - AIM_MARGIN.x + 1e-9, `${kind} x=${r.x}`);
          assert.ok(r.z <= COURT.length - AIM_MARGIN.z + 1e-9 && r.z >= 3);
        }
      }
    }
  }
});

test('tennis: a swing still connects a little outside the old reach and timing window', () => {
  const m = new TennisMatch({ rng: () => 0.5 });
  m.player.x = 0;
  m.player.swingAt = m.t - 0.3;               // 0.3 s off: outside the old 0.26 window
  m.ball.x = REACH + 0.8;                     // outside the old reach (2.2 + 0.62)
  m.ball.bounces = 0;
  m.ball.y = 1;
  m.ball.z = 11.2;
  const faults = [];
  m.fault = (loser, reason) => { faults.push(reason); };
  m.resolvePlayer();
  assert.deepEqual(faults, [], 'the swing should connect, not fault');
  // ...and the old limits still fault when far enough outside the new ones.
  const far = new TennisMatch({ rng: () => 0.5 });
  far.player.swingAt = far.t - 0.1;
  far.ball.x = REACH + GRACE + 0.3;
  const ff = [];
  far.fault = (l, r) => { ff.push(r); };
  far.resolvePlayer();
  assert.deepEqual(ff, ['out of reach']);
});
