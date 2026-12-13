// Bowling stats for the phones: each bowler's throws (speed, line, hook, how
// it went), strikes / spares / gutters, and the scoreboard — what a phone
// shows while someone else is bowling.

import type { BowlStats, BowlThrowStat } from '../../shared/protocol';
import type { BowlEvent, Bowler } from './game';
import { hookAt } from './game';
import { LANE } from './lane';

/** a lane has 39 boards */
const BOARD = LANE.width / 39;
const r1 = (v: number) => Math.round(v * 10) / 10;

interface Log {
  throws: BowlThrowStat[];
  /** the frame and ball (0-based) of the newest throw */
  at: { frame: number; ball: number };
  strikes: number;
  spares: number;
  gutters: number;
}

export class BowlStatsBook {
  private logs = new Map<Bowler, Log>();

  private log(b: Bowler) {
    let l = this.logs.get(b);
    if (!l) this.logs.set(b, (l = { throws: [], at: { frame: 0, ball: 0 }, strikes: 0, spares: 0, gutters: 0 }));
    return l;
  }

  /** follow the game: a release adds a throw, its result says how it went */
  event(e: BowlEvent) {
    if (e.type === 'release') {
      const l = this.log(e.bowler);
      l.at = { frame: e.bowler.score.frame, ball: e.bowler.score.ball };
      l.throws.push({
        kph: Math.round(e.kph),
        line: r1((e.t.angle * 180) / Math.PI),
        // hookAt: − = left; here + = left
        hook: r1(-hookAt(e.t.speed, e.t.spin) / BOARD) || 0,
      });
    } else if (e.type === 'result') {
      const l = this.log(e.bowler);
      const last = l.throws[l.throws.length - 1];
      if (last && last.mark === undefined) {
        last.mark = e.mark;
        last.pins = e.pins;
      }
      if (e.mark === 'strike') l.strikes++;
      else if (e.mark === 'spare') l.spares++;
      else if (e.mark === 'gutter') l.gutters++;
    }
  }

  /** the stats as the phone of the person in `slot` sees them (`settling`: the ball is in, the pins
   *  not yet swept — the bowler up is still on the ball they just bowled, not their next) */
  view(bowlers: Bowler[], current: number, slot: number, settling = false): BowlStats {
    const up = bowlers[current];
    const mine = bowlers.find((b) => b.slot === slot && b.cpu === null) ?? null;
    const last = (b: Bowler) => this.logs.get(b)?.throws.at(-1) ?? null;
    let me: BowlStats['me'] = null;
    if (mine) {
      const l = this.log(mine);
      const total = mine.score.total();
      const place = 1 + bowlers.filter((b) => b.score.total() > total).length;
      const kph = l.throws.map((t) => t.kph);
      const frames = mine.score.frames();
      me = {
        score: total,
        frame: mine.score.done ? 10 : mine.score.frame,
        place,
        of: bowlers.length,
        strikes: l.strikes,
        spares: l.spares,
        gutters: l.gutters,
        best: kph.length ? Math.max(...kph) : 0,
        avg: kph.length ? Math.round(kph.reduce((a, v) => a + v, 0) / kph.length) : 0,
        last: last(mine),
        frames: frames.map((f) => f.rolls.join('')),
        totals: frames.map((f) => f.total),
      };
    }
    return {
      up: {
        name: up.name,
        color: up.color,
        cpu: up.cpu !== null,
        you: up === mine,
        frame: settling && this.logs.has(up) ? this.log(up).at.frame : up.score.frame,
        ball: settling && this.logs.has(up) ? this.log(up).at.ball : up.score.ball,
        score: up.score.total(),
        last: last(up),
      },
      me,
      board: bowlers.map((b, i) => ({ name: b.name, color: b.color, score: b.score.total(), up: i === current, you: b === mine })),
    };
  }
}
