// The desk on disk: state.json for speed, record.jsonl as the lasting record. Approvals are read from the record.

import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

export function folderStore(folder) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const state = join(folder, 'state.json'), record = join(folder, 'record.jsonl');
  let kept = 0; // record lines already on disk
  return {
    async load() {
      if (!existsSync(record) || !existsSync(state)) return null;
      const lines = readFileSync(record, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      const s = JSON.parse(readFileSync(state, 'utf8'));
      if (s.at > lines.length) throw new Error('The record is shorter than the saved desk, so some of it is missing');
      kept = lines.length;
      return { state: s.state, lines, at: s.at };
    },
    line(l) { appendFileSync(record, JSON.stringify(l) + '\n', { mode: 0o600 }); kept++; },
    async save(saved) {
      if (saved === null) { // start again: the old desk is put aside, never deleted
        const aside = `${folder}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
        if (existsSync(folder)) renameSync(folder, aside);
        mkdirSync(folder, { recursive: true, mode: 0o700 });
        kept = 0;
        return;
      }
      writeFileSync(state + '.new', JSON.stringify({ at: saved.lines.length, state: saved.state }), { mode: 0o600 });
      renameSync(state + '.new', state);
    },
    get kept() { return kept; },
  };
}
