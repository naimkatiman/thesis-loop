// The desk on disk: state.json for speed, record.jsonl as the lasting record. Approvals are read from the record.
// A save is all or nothing, and only one copy of the app may use a folder at a time.

import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, appendFileSync, statSync, truncateSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

export function folderStore(folder) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const state = join(folder, 'state.json'), record = join(folder, 'record.jsonl'), lock = `${folder}.lock`;
  const take = () => writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  try { take(); } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const pid = Number(readFileSync(lock, 'utf8'));
    if (pid > 0 && alive(pid)) throw new Error(`Thesis Loop is already running with this desk (process ${pid}). Use that window, or close it first`);
    unlinkSync(lock); take(); // left behind by a run that was cut off
  }
  const release = () => { try { if (readFileSync(lock, 'utf8') === String(process.pid)) unlinkSync(lock); } catch { /* already gone */ } };
  process.once('exit', release);
  return {
    release,
    async load() {
      if (!existsSync(record) || !existsSync(state)) return null;
      const lines = readFileSync(record, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      const s = JSON.parse(readFileSync(state, 'utf8'));
      if (s.at > lines.length) throw new Error('The record is shorter than the saved desk, so some of it is missing');
      return { state: s.state, lines, at: s.at };
    },
    async commit(lines, saved) {
      const size = existsSync(record) ? statSync(record).size : 0;
      try {
        if (lines.length) appendFileSync(record, lines.map((l) => JSON.stringify(l) + '\n').join(''), { mode: 0o600 });
        writeFileSync(state + '.new', JSON.stringify({ at: saved.lines.length, state: saved.state }), { mode: 0o600 });
        renameSync(state + '.new', state);
      } catch (e) { if (existsSync(record)) truncateSync(record, size); throw e; }
    },
    async clear() { // the old desk is put aside, never deleted
      if (existsSync(folder)) renameSync(folder, `${folder}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
      mkdirSync(folder, { recursive: true, mode: 0o700 });
    },
  };
}
