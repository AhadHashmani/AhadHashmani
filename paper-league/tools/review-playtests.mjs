// node tools/review-playtests.mjs [session UUID]
import { playtests } from '../lib/playtest.js';

const { events } = await playtests.load();
const sessions = new Map();
for (const row of events) {
  const key = row.session + '/' + row.game + '/' + row.input;
  const s = sessions.get(key) || { session: row.session, game: row.game, input: row.input, changes: 0, gaps: 0, peak: 0, maxGap: 0, good: 0, missed: 0, 'false-trigger': 0, rejected: 0 };
  s.changes += row.changes;
  s.gaps += row.gaps;
  s.peak = Math.max(s.peak, row.peak);
  s.maxGap = Math.max(s.maxGap, row.maxGap);
  if (['good', 'missed', 'false-trigger', 'rejected'].includes(row.tag)) s[row.tag]++;
  sessions.set(key, s);
}
if (process.argv[2]) console.table(events.filter(r => r.session === process.argv[2]).map(({ session, ...row }) => ({ ...row, at: new Date(row.at).toISOString() })));
else {
  const score = s => s.missed + s['false-trigger'] + s.rejected + s.gaps;
  console.table([...sessions.values()].sort((a, b) => score(b) - score(a)));
  console.log('Review high-gap sessions for sensor loss first. For missed moves and false triggers compare peak °/s and reversals with good moves. Pass the session UUID for the timeline. Gaps are ≥250 ms.');
}
