import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { JsonStore } from './store.js';

export const playtests = new JsonStore(join(process.env.DATA_DIR || 'data', 'playtests.json'), { events: [] });
const games = ['tennis', 'hoops', 'hockey', 'golf', 'flight', 'race', 'isles', 'lobby'];
const tags = ['start', 'stop', 'window', 'hit', 'release', 'swing', 'accepted', 'rejected', 'cancel', 'pause', 'stalled', 'good', 'missed', 'false-trigger'];
const fields = { ms: 60000, samples: 20000, peak: 5000, changes: 5000, gaps: 500, maxGap: 60000 };

// Only bounded derived metrics. Never persist socket IDs, accounts, raw
// sensor traces, client strings or room identifiers.
export function cleanPlaytest(raw) {
  if (!games.includes(raw?.game) || !tags.includes(raw.tag) || !['motion', 'touch'].includes(raw.input)) return;
  const row = { game: raw.game, tag: raw.tag, input: raw.input };
  for (const [key, max] of Object.entries(fields)) {
    if (!Number.isInteger(raw[key]) || raw[key] < 0) return;
    row[key] = Math.min(max, raw[key]);
  }
  return row;
}

export function collectPlaytests(socket, store = playtests) {
  let session, since = 0, count = 0;
  socket.on('playtest', async (raw, reply) => {
    const respond = ok => { if (typeof reply === 'function') reply(ok); };
    const at = Date.now();
    if (at - since > 10000) { count = 0; since = at; }
    if (++count > 24 || (socket.data.role !== 'phone' && socket.data.golf?.role !== 'phone')) return respond(false);
    const row = cleanPlaytest(raw);
    if (!row || (socket.data.golf?.role === 'phone' && row.game !== 'golf')) return respond(false);
    if (row.tag === 'start' || !session) session = randomUUID();
    const event = { at, session, ...row };
    if (row.tag === 'stop') session = null;
    try {
      const data = await store.load();
      data.events.push(event);
      if (data.events.length > 2000) data.events.splice(0, data.events.length - 2000);
      await store.save();
      respond(true);
    } catch { respond(false); }
  });
}
