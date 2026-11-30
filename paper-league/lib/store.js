/**
 * Tiny atomic JSON store.
 *
 * Writes are queued, written to a temp file and renamed into place, so a crash
 * mid-write can never leave a half-written accounts file behind. The shape is
 * deliberately flat and SQL-like so it can move to Postgres/D1 later without
 * touching callers.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export class JsonStore {
  constructor(file, fallback = {}) {
    this.file = file;
    this.fallback = fallback;
    this.cache = null;
    this.queue = Promise.resolve();
  }

  async load() {
    if (this.cache) return this.cache;
    try {
      this.cache = JSON.parse(await readFile(this.file, 'utf8'));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      this.cache = structuredClone(this.fallback);
    }
    return this.cache;
  }

  save() {
    const snapshot = this.cache;
    this.queue = this.queue
      .catch(() => {})
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true });
        const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
        await writeFile(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
        await rename(tmp, this.file);
      });
    return this.queue;
  }
}
