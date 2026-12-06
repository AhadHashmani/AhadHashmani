// Powerups: the award, its lifetime, and the four effects they promise.
// The match engine keeps these private, so the test drives the same internals
// the rally does (grantPower / applyPowerStates / applyPowerShot).
//   npx tsx scripts/check/power-test.ts
import { Match } from '../../src/tv/tennis/match';
import { AI_LEVELS } from '../../src/tv/tennis/ai';
import { POWERS, POWER_ORDER } from '../../src/tv/tennis/power';

const look: any = {};
const players: any[] = [
  { team: 0, name: 'P0', look, handed: 1, ctrl: { kind: 'cpu', ai: AI_LEVELS.pro } },
  { team: 1, name: 'P1', look, handed: 1, ctrl: { kind: 'cpu', ai: AI_LEVELS.pro } },
];
const m = new Match({ doubles: false, gamesToWin: 1, players, seed: 7, introTime: 0 });
const engine = m as any;
const p0 = m.players[0];
const p1 = m.players[1];
let failed = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) {
    failed++;
    console.log(`✗ ${what}`);
  } else {
    console.log(`✓ ${what}`);
  }
};

m.t = 10;

// An award is one of the four, carries its display data, and starts a timer.
const seen: { id: string; label: string; color: string }[] = [];
m.onEvent = (e) => {
  if (e.type === 'power') seen.push({ id: e.id, label: e.label, color: e.color });
};
for (let i = 0; i < 8; i++) engine.grantPower(p0);
check(seen.length === 8, 'eight awards emit eight power events');
check(seen.every((e) => POWER_ORDER.includes(e.id as any)), 'every award is a known power');
check(seen.every((e) => POWERS[e.id as keyof typeof POWERS]?.label === e.label), 'every award carries the display label of its power');
check(seen.every((e) => /^#[0-9a-f]{6}$/i.test(e.color)), 'every award carries a hex colour');
check(POWER_ORDER.every((id) => m.powerUntil[id][0] > m.t), 'every award sets a team-0 timer');

engine.resetPowers();
check(POWER_ORDER.every((id) => m.powerUntil[id][0] === 0 && m.powerUntil[id][1] === 0), 'reset clears all timers');

// Feather slows only the other team.
m.powerUntil.feather[0] = m.t + 4;
engine.applyPowerStates();
check(p0.powerRun === 1 && p1.powerRun === 0.42, 'feather slows only the rival');
check(!p1.frozen, 'feather does not root the rival');

// Stamp roots only the other team.
engine.resetPowers();
m.powerUntil.stamp[0] = m.t + 1.5;
engine.applyPowerStates();
check(p1.frozen && !p0.frozen, 'stamp roots only the rival');
engine.resetPowers();
engine.applyPowerStates();
check(!p1.frozen, 'reset releases the rival');

// Fan is spent by the next shot and makes it faster.
m.powerUntil.fan[0] = m.t + 18;
const fanShot = { speed: 40, clear: 1.2, tx: 0 };
engine.applyPowerShot(p0, fanShot, 1);
check(fanShot.speed > 40, 'fan adds pace to the next shot');
check(m.powerUntil.fan[0] === 0, 'fan is spent by that shot');

// Magnet bends the next shot toward the open court and is spent.
m.powerUntil.magnet[1] = m.t + 18;
const magnetShot = { speed: 40, clear: 1.2, tx: 0 };
engine.applyPowerShot(p1, magnetShot, 1);
check(magnetShot.tx < 0, 'magnet bends the shot away from the rival');
check(m.powerUntil.magnet[1] === 0, 'magnet is spent by that shot');

console.log(failed ? `${failed} power checks FAILED.` : 'All power checks passed (award, reset, feather, stamp, fan, magnet).');
if (failed) process.exitCode = 1;
