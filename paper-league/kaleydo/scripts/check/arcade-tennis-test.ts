// Arcade tennis (Paper League's local play): the wide court with no faults, curve shots that still land on
// target, characters' stats, and their abilities (fire, run out, recharge, and Freeze).
//   npx tsx scripts/check/arcade-tennis-test.ts
import { useWideCourt, COURT, netHeightAt } from '../../src/tv/tennis/court';
import { buildShot } from '../../src/tv/tennis/shot';
import { segApexT, segPos, segTimeAtZ, segTimeDown } from '../../src/tv/tennis/ball';
import { RacketSweep } from '../../src/tv/tennis/sweep';
import { Match } from '../../src/tv/tennis/match';
import { AI_LEVELS } from '../../src/tv/tennis/ai';
import { CHARACTERS, ABILITY_RECHARGE } from '../../src/tv/tennis/characters';

let failed = 0;
const check = (ok: boolean, what: string, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${what}${detail ? '  ' + detail : ''}`);
};

useWideCourt(true);
check(COURT.arcade && COURT.singlesHalfW === COURT.doublesHalfW, 'the wide court takes in the alleys, and arcade rules are on');

// A curve bends the ball in the air but still lands where it was aimed.
const from = { x: 0, y: 1, z: 11 };
for (const curve of [-1, -0.5, 0.5, 1]) {
  const spec = { tx: 2, tz: -9, speed: 24, spin: 0, clear: 0.4, curve };
  const s = buildShot(from, spec, 0);
  const tl = segTimeAtZ(s, spec.tz)!;
  const land = segPos(s, tl, { x: 0, y: 0, z: 0 });
  const mid = segPos(s, tl / 2, { x: 0, y: 0, z: 0 });
  const straight = buildShot(from, { ...spec, curve: 0 }, 0);
  const midS = segPos(straight, tl / 2, { x: 0, y: 0, z: 0 });
  check(Math.abs(land.x - spec.tx) < 0.2, `curve ${curve}: still lands on target`, `${land.x.toFixed(2)} vs ${spec.tx}`);
  check(Math.sign(midS.x - mid.x) === Math.sign(curve) && Math.abs(midS.x - mid.x) > 0.3, `curve ${curve}: bows out the other way mid-flight, then bends in`, `${(mid.x - midS.x).toFixed(2)} m`);
}

// Characters change how a player runs, reaches and hits.
const look: any = {};
const mk = (a: string, b: string) =>
  new Match({
    doubles: false,
    gamesToWin: 1,
    seed: 3,
    introTime: 0,
    players: [
      { team: 0, name: 'A', look, handed: 1, ctrl: { kind: 'cpu', ai: AI_LEVELS.pro }, char: a as any },
      { team: 1, name: 'B', look, handed: 1, ctrl: { kind: 'cpu', ai: AI_LEVELS.pro }, char: b as any },
    ],
  });
const m = mk('bear', 'fox');
const [bear, fox] = m.players;
check(bear.maxSpeed < fox.maxSpeed, 'the bear runs slower than the fox', `${bear.maxSpeed.toFixed(2)} vs ${fox.maxSpeed.toFixed(2)}`);
check(bear.powerMul > fox.powerMul, 'the bear hits harder than the fox');
const frog = mk('frog', 'fox').players[0];
check(frog.highReach > fox.highReach, 'the frog reaches higher balls');

// Abilities: fire only when charged, run their effect, then recharge over play.
const e = m as any;
m.t = 5;
e.state = 'play'; // (a fresh match is in its intro, where abilities wait)
const events: string[] = [];
m.onEvent = (ev) => {
  if (ev.type === 'ability') events.push(ev.id);
};
fox.abilityCharge = 0.5;
check(!e.fireAbility(fox), 'an uncharged ability does not fire');
fox.abilityCharge = 1;
check(e.fireAbility(fox) && events.includes('dash'), 'a charged Dash fires');
e.stepAbilities(0.1);
check(fox.dashMul > 1.5, 'Dash speeds the fox up');
m.t += 10;
e.stepAbilities(0.1);
check(fox.dashMul === 1, 'Dash runs out');
bear.abilityCharge = 1;
e.fireAbility(bear);
check(bear.abilityShot === 'power', 'Power Shot waits for the next hit');
const spec = { tx: 1, tz: -9, speed: 20, spin: 0, clear: 0.4 };
e.applyPowerShot(bear, spec, 0);
check(spec.speed > 20 * bear.powerMul * 1.3 && bear.abilityShot === null, 'Power Shot makes that hit a rocket, once');
const pen = mk('penguin', 'fox');
const [p0, p1] = pen.players;
pen.t = 2;
(pen as any).state = 'play';
p0.abilityCharge = 1;
(pen as any).fireAbility(p0);
(pen as any).applyPowerStates();
check(p1.frozen, 'Freeze roots the other side');
pen.t += 5;
(pen as any).applyPowerStates();
check(!p1.frozen, 'and lets go after a moment');
const rm = mk('rabbit', 'fox');
(rm as any).state = 'play';
const rp = rm.players[0];
rp.abilityCharge = 0;
for (let i = 0; i < ABILITY_RECHARGE * 10 + 5; i++) (rm as any).stepAbilities(0.1);
check(rp.abilityCharge >= 1, `an ability recharges in about ${ABILITY_RECHARGE} s of play`);
check(CHARACTERS.length === 5 && new Set(CHARACTERS.map((c) => c.ability.id)).size === 5, 'five characters, five different abilities');

// No faults: a serve that misses is served again, no point lost, no double fault.
const f = mk('fox', 'bear');
const fe = f as any;
fe.server = f.players[0];
let point = false;
let faults = 0;
f.onEvent = (ev) => {
  if (ev.type === 'point') point = true;
  if (ev.type === 'fault') faults++;
};
fe.fault('out');
fe.fault('net');
check(!point && faults === 0 && f.score.faults === 0, 'missed serves are re-served: no faults, no double fault');

const sweep = new RacketSweep();
const rally = mk('bear', 'fox');
const player = rally.players[0];
player.ctrl = { kind: 'human', slot: 0, ai: AI_LEVELS.pro };
rally.state = 'play';
Object.assign(rally.ball, { live: true, holder: null, lastHitTeam: 1, serve: true });
const pos = { x: player.x + 0.7, y: 1, z: player.z };
const frame = (t: number, x: number, shaft: number, y = 0) =>
  sweep.step(t, { x, y, z: 0 }, pos, [shaft, 0, Math.sqrt(1 - shaft*shaft)]);
frame(0, -0.4, 0);
check(!frame(16, 0.4, 0), 'a still phone cannot hit a passing ball');
const left = frame(32, -0.4, -0.2);
const right = frame(48, 0.4, 0);
check(!!left && left.dx < 0 && !!right && right.dx > 0, 'fast crossings register in both directions without a cooldown');
check(!frame(200, -0.4, -0.2, 0.4) && !frame(216, 0.4, 0, 0.4), 'stale frames and clear misses do not hit');
const strike = () => rally.racketStrike(player, pos, right!.face, right!.dx, right!.dy, right!.speed);
check(!strike(), 'the serve still has to bounce');
rally.ball.bounces[0] = 1;
check(strike() && rally.rally === 1 && !strike(), 'one return per incoming ball');

// The judge must use the apex players see, including on low-gravity courts.
const gravity = COURT.gravity;
for (const g of [gravity, gravity * 0.8]) {
  COURT.gravity = g;
  const service = mk('bear', 'fox');
  service.startNow();
  service.server.ctrl = player.ctrl;
  service.t += 1;
  service.humanToss(0);
  service.t = segApexT(service.ball.seg);
  service.humanSwing(0, { power: 0.65, spin: 0 }, service.t);
  check(Math.abs(service.server.swing?.input.tau ?? 1) < 1e-6, 'a swing at the visible toss apex is on time');
}
COURT.gravity = gravity;

for (const x of [-0.95, 0, 0.95]) {
  let lastDepth = 0, lastPace = 0;
  for (const speed of [2, 4, 6, 8, 10, 16, 24]) {
    const match = mk('bear', 'fox');
    const hitter = match.players[0];
    hitter.ctrl = player.ctrl;
    match.state = 'play';
    Object.assign(match.ball, { live: true, holder: null, lastHitTeam: 1 });
    const at = { x: hitter.x + 0.6, y: 0.75, z: hitter.z };
    check(match.racketStrike(hitter, at, { x, y: 0 }, 0, 0, speed), 'legal string contact');
    const shot = match.ball.seg;
    const net = segPos(shot, segTimeAtZ(shot, 0)!, { ...at });
    const depth = -segPos(shot, segTimeDown(shot, COURT.ballR)!, { ...at }).z;
    check(net.y - COURT.ballR > netHeightAt(net.x), 'an edge return still clears the net');
    const pace = Math.hypot(shot.vx, shot.vz);
    check(depth > lastDepth && pace > lastPace, 'a faster stroke drives faster and deeper');
    lastPace = pace;
    lastDepth = depth;
  }
}

if (failed) {
  console.log(`\n${failed} arcade check(s) failed`);
  process.exit(1);
}
console.log('\nAll arcade tennis checks passed.');
