// Bowling: what the phone shows while someone else is bowling — who's up and
// how their last ball went, then you: your score and place, your scorecard,
// strikes / spares / gutters, your last throw (speed, line, hook) and your
// best and average speed, and everyone's totals.

import type { BowlStats, BowlThrowStat } from '../shared/protocol';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

const MARK: Record<string, string> = { strike: 'STRIKE', spare: 'SPARE', split: 'SPLIT', gutter: 'GUTTER', miss: 'MISS' };
const ordinal = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'}`;

/** "17 mph · 2° left · hook 9 ←" (and how it went, if known) */
export function throwLine(t: BowlThrowStat, withMark = true) {
  const deg = Math.round(Math.abs(t.line));
  const line = deg < 1 ? 'straight' : `${deg}° ${t.line > 0 ? 'right' : 'left'}`;
  const hb = Math.round(Math.abs(t.hook));
  const hook = hb < 1 ? 'no hook' : `hook ${hb} ${t.hook > 0 ? '←' : '→'}`;
  const parts = [`${Math.round(t.kph * 0.621371)} mph`, line, hook];
  if (withMark && t.mark) parts.push(MARK[t.mark] ?? `${t.pins ?? 0} pin${t.pins === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

function frameLabel(frame: number, ball: number) {
  return frame >= 10 ? 'done' : `frame ${frame + 1} · ball ${ball + 1}`;
}

export class BowlStatsView {
  readonly el = el('div', 'bstats');
  private upName = el('b');
  private upFrame = el('span', 'bs-sub');
  private upLast = el('div', 'bs-last');
  private meScore = el('b', 'bs-score');
  private mePlace = el('span', 'bs-sub');
  private card = el('div', 'bs-card');
  private counts = el('div', 'bs-counts');
  private meLast = el('div', 'bs-last');
  private speeds = el('div', 'bs-speeds');
  private board = el('div', 'bs-board');
  private meBox = el('div', 'bs-box bs-me');
  private dot = el('i', 'bs-dot');

  constructor() {
    const upHead = el('div', 'bs-head');
    upHead.append(this.dot, el('span', 'bs-k', 'Bowling now'), this.upFrame);
    const up = el('div', 'bs-box bs-up');
    up.append(upHead, this.upName, this.upLast);
    const meHead = el('div', 'bs-head');
    meHead.append(el('span', 'bs-k', 'You'), this.mePlace);
    this.meBox.append(meHead, this.meScore, this.card, this.counts, this.meLast, this.speeds);
    this.el.append(up, this.meBox, this.board);
  }

  show(s: BowlStats) {
    const u = s.up;
    this.dot.style.background = u.color;
    this.upName.textContent = u.you ? 'You' : u.cpu && !/cpu/i.test(u.name) ? `${u.name} (CPU)` : u.name;
    this.upFrame.textContent = `${frameLabel(u.frame, u.ball)} · ${u.score} pts`;
    this.upLast.textContent = u.last ? `Last ball: ${throwLine(u.last)}` : 'First ball coming up';

    const me = s.me;
    this.meBox.hidden = !me;
    if (me) {
      this.meScore.textContent = String(me.score);
      this.mePlace.textContent = `${me.of > 1 ? `${ordinal(me.place)} of ${me.of} · ` : ''}${me.frame >= 10 ? 'game done' : `frame ${me.frame + 1}`}`;
      this.card.replaceChildren(
        ...me.frames.map((f, i) => {
          const box = el('div', 'bs-frame');
          box.classList.toggle('now', i === me.frame);
          box.append(el('span', 'bs-n', String(i + 1)), el('span', 'bs-marks', f || ' '), el('span', 'bs-tot', me.totals[i] === null ? ' ' : String(me.totals[i])));
          return box;
        }),
      );
      this.counts.replaceChildren(
        ...([
          ['Strikes', me.strikes],
          ['Spares', me.spares],
          ['Gutters', me.gutters],
        ] as const).map(([k, v]) => {
          const c = el('div', 'bs-count');
          c.append(el('b', '', String(v)), el('span', '', k));
          return c;
        }),
      );
      this.meLast.textContent = me.last ? `Your last ball: ${throwLine(me.last)}` : 'No balls bowled yet';
      this.speeds.textContent = me.best ? `Best ${Math.round(me.best * 0.621371)} mph · average ${Math.round(me.avg * 0.621371)} mph` : '';
    }

    this.board.replaceChildren(
      ...s.board.map((b) => {
        const row = el('div', 'bs-row');
        row.classList.toggle('up', b.up);
        row.classList.toggle('you', b.you);
        const d = el('i', 'bs-dot');
        d.style.background = b.color;
        row.append(d, el('span', 'bs-name', b.you ? `${b.name} (you)` : b.name), el('b', '', String(b.score)));
        return row;
      }),
    );
  }
}
