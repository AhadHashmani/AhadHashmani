import test from 'node:test';
import assert from 'node:assert/strict';
import { MotionFront, quatFromEuler, qrot } from '../shared/gyro-fusion.js';

// A phone wobbling about all three axes. The true device-frame rate comes from the orientation
// itself; it is then reported in the field order a given browser uses.
const mul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

function run(order) {
  const f = new MotionFront();
  const dtS = 0.016;
  const pose = (s) => [40 * Math.sin(s * 1.3) + 90 * s, 25 * Math.sin(s * 1.9), 30 * Math.sin(s * 2.7)];
  let prev = quatFromEuler(...pose(0));
  for (let i = 1; i < 900; i++) {
    const s = i * dtS, t = i * 16;
    const q = quatFromEuler(...pose(s));
    let d = mul([-prev[0], -prev[1], -prev[2], prev[3]], q);
    if (d[3] < 0) d = d.map((v) => -v);
    const sn = Math.hypot(d[0], d[1], d[2]) || 1e-12;
    const ang = 2 * Math.atan2(sn, d[3]);
    const w = [0, 1, 2].map((k) => ((d[k] / sn) * ang / dtS * 180) / Math.PI); // deg/s, device x,y,z
    prev = q;
    if (i % 3 === 0) {
      const [a, b, g] = pose(s);
      f.orientEvent({ t, alpha: a, beta: b, gamma: g });
    }
    // 'xyz': alpha=x beta=y gamma=z ; 'zxy': alpha=z beta=x gamma=y
    const raw = order === 'xyz' ? { ra: w[0], rb: w[1], rg: w[2] } : { ra: w[2], rb: w[0], rg: w[1] };
    f.motionEvent({ t, ...raw });
  }
  return f;
}

test("learns the gyro axis order from the phone's own motion", () => {
  const z = run('zxy'), x = run('xyz');
  assert.equal(z.axes.sure, true);
  assert.equal(z.axes.name, 'zxy');
  assert.equal(x.axes.name, 'xyz');
});

test('fused orientation follows the OS reading at rest', () => {
  const f = new MotionFront();
  for (let i = 0; i < 100; i++) {
    f.orientEvent({ t: i * 16, alpha: 40, beta: 20, gamma: -10 });
    f.motionEvent({ t: i * 16, ra: 0, rb: 0, rg: 0 });
  }
  const want = qrot(quatFromEuler(40, 20, -10), [0, 0, 1]);
  const got = qrot(f.orient.q, [0, 0, 1]);
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(want[i] - got[i]) < 1e-3);
});

test('missing rotation rate yields no sample and null angles are ignored', () => {
  const f = new MotionFront();
  assert.equal(f.motionEvent({ t: 1, ra: null, rb: null, rg: null }), null);
  f.orientEvent({ t: 1, alpha: null, beta: null, gamma: null });
  assert.equal(f.orient.have, false);
});
