/**
 * Paper League Golf — shared-screen paper UI: Meeting Room, Employee
 * Orientation and Performance Review. Pure DOM rendering from plain data;
 * actions come back through `data-act` attributes. Every typed name goes
 * through escapeHtml.
 */
import { escapeHtml as esc, SEAT_LOOKS, PRESETS, MAX_SEATS, LENGTHS, SHOT_TIMERS } from '/AhadHashmani/shared/golf-protocol.js';
import { formatRelative } from '/AhadHashmani/shared/golf-match.js';

const hex = (n) => `#${(n >>> 0).toString(16).padStart(6, '0')}`;
const presetName = (id) => PRESETS.find((p) => p.id === id)?.name || 'New Hire';

/** A small swatch: seat colour + pattern initial, so players read apart without colour alone. */
export function swatch(lookIndex, label = '') {
  const look = SEAT_LOOKS[lookIndex % SEAT_LOOKS.length];
  return `<span class="g-swatch" data-pattern="${look.pattern}" style="--c:${hex(look.color)};--a:${hex(look.accent)}" aria-hidden="true">${esc(label)}</span>`;
}

export function renderMeeting(el, s) {
  const seats = Array.from({ length: MAX_SEATS }, (_, i) => s.seats.find((x) => x.slot === i) || null);
  const roster = seats.map((p, i) => {
    if (!p) return `<li class="gm-seat empty"><span class="gm-num">${i + 1}</span><span>Open seat</span></li>`;
    const state = p.local ? 'On this screen' : p.benched ? 'Joins next round' : !p.connected ? (p.overdue ? 'Disconnected — departed?' : 'Reconnecting…') : p.ready ? 'Ready' : 'Getting ready…';
    return `<li class="gm-seat${p.ready || p.local ? ' ready' : ''}${p.connected === false ? ' off' : ''}">
      ${swatch(p.look, String(i + 1))}
      <span class="gm-who"><b>${esc(p.name)}</b><small>${esc(presetName(p.preset))} · ${esc(SEAT_LOOKS[p.look % 8].label)}</small></span>
      <span class="gm-state">${esc(state)}${p.local ? '' : ` · ${p.input === 'motion' ? 'motion' : 'touch'}`}</span>
      ${p.local ? `<button type="button" class="gm-x" data-act="remove-local" data-seat="${p.seat}" aria-label="Remove ${esc(p.name)}">✕</button>` : ''}
      ${!p.local && !p.connected && p.overdue ? `<button type="button" class="gm-x" data-act="free-seat" data-seat="${p.seat}">Free seat</button>` : ''}
    </li>`;
  }).join('');
  const lengths = LENGTHS.map(n => `<button type="button" class="gm-opt${s.options.length === n ? ' on' : ''}" data-act="length" data-length="${n}" aria-pressed="${s.options.length === n}">${n} holes</button>`).join('');
  const timerButtons = SHOT_TIMERS.map((seconds) => `<button type="button" class="gm-opt${s.options.timerSeconds === seconds ? ' on' : ''}" data-act="timer" data-seconds="${seconds}" aria-pressed="${s.options.timerSeconds === seconds}">${seconds ? `${seconds}s` : 'Off'}</button>`).join('');
  el.innerHTML = `
  <div class="gm-sheet" role="region" aria-labelledby="gm-title">
    <header class="gm-head">
      <p class="gm-kicker">Headquarters › Golf</p>
      <h2 id="gm-title">Meeting Room <small>local lobby</small></h2>
      <p class="gm-sub">Play solo here or scan to join with a phone. Choose motion or touch and tap Ready.</p>
    </header>
    <div class="gm-grid">
      <section class="gm-join" aria-label="Join this room">
        ${s.pairing?.qr ? `<img class="gm-qr" src="${s.pairing.qr}" alt="QR code to join room ${esc(s.room)}">` : '<div class="gm-qr gm-qr-empty">No room yet</div>'}
        <p class="gm-code" aria-label="Room code">${esc(s.room || '— — — —')}</p>
        <p class="gm-url">${s.pairing?.url ? `<a href="${esc(s.pairing.url)}" target="_blank" rel="noopener">${esc(s.pairing.url)}</a>` : 'Start the room server to pair phones.'}</p>
        <p class="gm-fine">Names are shared local profile labels on this game installation: the same name brings back your Promotions, look and Paper Trail here.</p>
      </section>
      <section class="gm-roster" aria-label="Roster">
        <h3>Roster <small>${s.seats.length}/${MAX_SEATS}</small></h3>
        <ol class="gm-seats">${roster}</ol>
        <div class="gm-local">
          <label for="gm-local-name">No phone? Add a golfer who plays on this screen (mouse / keyboard):</label>
          <div class="gm-local-row"><input id="gm-local-name" maxlength="16" placeholder="Name" autocomplete="off" /><button type="button" class="gm-btn" data-act="add-local">Add</button></div>
        </div>
      </section>
      <section class="gm-options" aria-label="Round options">
        <button type="button" class="gm-btn gm-doodle" data-act="doodle" ${s.canStart ? '' : 'disabled'}>Doodle Break <small>Play one hole · sketchbook par 3</small></button>
        <h3>Round length</h3>
        <div class="gm-opts" role="group" aria-label="Round length">${lengths}</div>
        <button type="button" class="gm-opt${s.options.perks ? ' on' : ''}" data-act="perks" aria-pressed="${s.options.perks}">Office Perks: ${s.options.perks ? 'ON — party pickups' : 'OFF — pure stroke play'}</button>
        <p class="gm-fine">Stroke play. Lowest total wins. Tied totals share the win.</p>
        <h3>Shot timer</h3>
        <div class="gm-opts" role="group" aria-label="Shot timer">${timerButtons}</div>
        ${s.options.timerSeconds ? '<p class="gm-fine">Time runs while aiming. A timeout passes the turn without a stroke. After two timeouts, the host can grant more time or mark the golfer DNF.</p>' : ''}
        ${s.resume ? `<button type="button" class="gm-btn alt" data-act="resume">Resume round in progress (hole ${s.resume.hole} of ${s.resume.length})</button>` : ''}
        <button type="button" class="gm-btn alt" data-act="orientation" ${s.seats.length ? '' : 'disabled'}>Employee Orientation <small>hands-on tutorial</small></button>
        <button type="button" class="gm-btn primary" data-act="start" ${s.canStart ? '' : 'disabled'}>${!s.seats.length ? 'Play solo here' : s.canStart ? `Start ${s.options.length} holes with ${s.readyCount} golfer${s.readyCount === 1 ? '' : 's'}` : 'Waiting for Ready'}</button>
        <button type="button" class="gm-btn ghost" data-act="clock-out">Clock Out <small>leave golf</small></button>
      </section>
    </div>
  </div>`;
}

export const ORIENTATION_STEPS = [
  { id: 'aim', title: 'Aim', text: 'Turn your aim left or right (phone arrows, or A / D). The dotted arc shows a full-power carry.' },
  { id: 'club', title: 'Change club', text: 'Pick a different club. Each one shows its role and range.' },
  { id: 'practice', title: 'Practice swing', text: 'Turn on Practice, then swing. Same motion, the ball never moves and nothing counts.' },
  { id: 'putt', title: 'Live putt', text: 'Choose Final Draft (putter), switch Practice off and make a gentle putt — low power is fine control.' },
  { id: 'slope', title: 'Read the slope', text: 'Open the overview or the slope grid to see which way the floor breaks.' },
  { id: 'perk', title: 'Office Perks', text: 'Pickups float on a dotted target rail. Hit one with a real shot to claim a perk for your golfer.' },
];

export function renderOrientation(el, s) {
  const steps = ORIENTATION_STEPS.map((st, i) => `<li class="go-step${i < s.step ? ' done' : i === s.step ? ' now' : ''}"><b>${i < s.step ? '✓' : i + 1}. ${esc(st.title)}</b><span>${esc(st.text)}</span></li>`).join('');
  el.innerHTML = `<div class="go-card" role="region" aria-label="Employee Orientation">
    <p class="gm-kicker">Employee Orientation · ${esc(s.trainee)}</p>
    <ol class="go-steps">${steps}</ol>
    <div class="go-actions">
      ${s.step >= ORIENTATION_STEPS.length ? '<p class="go-done">Orientation complete. Welcome aboard.</p>' : ''}
      ${s.hasNext ? '<button type="button" class="gm-btn" data-act="next-trainee">Next trainee</button>' : ''}
      <button type="button" class="gm-btn primary" data-act="end-orientation">${s.step >= ORIENTATION_STEPS.length ? 'Back to the Meeting Room' : 'Skip orientation'}</button>
    </div>
  </div>`;
}

/**
 * Performance Review: a summary (ranked, ties, DNF) that reads with eight golfers,
 * plus the full per-hole table, paged by nine for 18-hole rounds.
 */
export function renderReview(el, s) {
  const { holes, party, cells, totals, over, page = 0 } = s;
  const pages = Math.ceil(holes.length / 9);
  const from = page * 9, to = Math.min(holes.length, from + 9);
  const ranked = party.map((p, i) => ({ p, i, t: totals[i] })).sort((a, b) => (a.t.place ?? 99) - (b.t.place ?? 99) || a.t.strokes - b.t.strokes);
  const summary = ranked.map(({ p, i, t }) => `<li class="gr-row${t.place === 1 && over ? ' win' : ''}">
      <span class="gr-place">${t.dnf ? 'DNF' : t.place ? `${t.tied ? 'T' : ''}${t.place}` : '–'}</span>
      ${swatch(p.look, String((p.slot ?? i) + 1))}
      <span class="gr-name">${esc(p.name)}</span>
      <span class="gr-tot"><b>${t.strokes}</b><small>${t.holesDone ? formatRelative(t.relative) : '–'}</small></span>
      <span class="gr-extra">${t.penalties ? `${t.penalties} pen` : ''}${t.pickups ? ` · ${t.pickups} pickup` : ''}</span>
    </li>`).join('');
  const head = holes.slice(from, to).map((h, k) => `<th scope="col" class="${from + k === s.current && !over ? 'cur' : ''}"><b>${h.number}</b><small title="${esc(h.name)}">${esc(h.name)}</small></th>`).join('');
  const pars = holes.slice(from, to).map((h) => `<td>${h.par}</td>`).join('');
  const rows = party.map((p, i) => {
    const tds = cells[i].slice(from, to).map((c, k) => {
      const hi = from + k;
      if (c.done) {
        const tot = c.shotsTaken + c.penaltyStrokes;
        const d = tot - holes[hi].par;
        return `<td class="${d < 0 ? 'under' : d > 0 ? 'over' : 'par'}">${tot}${c.penaltyStrokes ? `<sup>+${c.penaltyStrokes}p</sup>` : ''}${c.pickedUp ? '<sup>PU</sup>' : ''}</td>`;
      }
      if (hi === s.current && c.played && !over) return `<td class="live">${c.shotsTaken + c.penaltyStrokes || '·'}</td>`;
      if (totals[i].dnf && c.played) return `<td class="dnf">DNF</td>`;
      return '<td class="unplayed" aria-label="not played">–</td>';
    }).join('');
    return `<tr><th scope="row">${swatch(p.look, String((p.slot ?? i) + 1))} ${esc(p.name)}</th>${tds}</tr>`;
  }).join('');
  const parTotal = holes.reduce((a, h) => a + h.par, 0);
  const pager = pages > 1 ? `<div class="gr-pager" role="group" aria-label="Scorecard pages">${Array.from({ length: pages }, (_, k) => `<button type="button" class="gm-opt${k === page ? ' on' : ''}" data-act="page" data-page="${k}" aria-pressed="${k === page}">${k ? 'Back nine' : 'Front nine'}</button>`).join('')}</div>` : '';
  el.innerHTML = `<div class="gc-clip gr" role="dialog" aria-modal="true" aria-labelledby="gr-title">
    <div class="gc-top"><h2 id="gr-title">${over ? 'Performance Review' : 'Scorecard'} <small>${over ? 'final' : 'live'}</small></h2>
      <p>Stroke play · ${holes.length === 1 ? '1 hole' : `${holes.length} holes`} · par ${parTotal}${s.verdict ? ` · ${esc(s.verdict)}` : ''}</p></div>
    <ol class="gr-summary">${summary}</ol>
    ${pager}
    <div class="gc-scroll"><table class="gc-table"><thead><tr><th scope="col">Hole</th>${head}</tr><tr class="par"><th scope="row">Par</th>${pars}</tr></thead><tbody>${rows}</tbody></table></div>
    <div class="gc-actions">${over
      ? '<button type="button" class="gc-btn primary" data-act="rematch">Follow-Up Meeting <small>rematch</small></button><button type="button" class="gc-btn" data-act="meeting">Back to the Meeting Room</button><button type="button" class="gc-btn" data-act="clock-out">Clock Out</button>'
      : '<button type="button" class="gc-btn primary" data-act="close">Back to the course (Tab)</button>'}</div>
  </div>`;
}
