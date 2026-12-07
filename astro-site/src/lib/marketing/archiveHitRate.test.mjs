// archiveHitRate.test.mjs — 7/31 版の固定「的中率87%」の置き換え先（アーカイブの実測）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archiveDays, tallyArchive, sumTallies, hitRateView } from './archiveHitRate.js';

const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
const load = (name) => JSON.parse(readFileSync(join(DATA, name), 'utf8'));

test('月別（入れ子）と結合（配列）を日付＋会場でまとめ、後のものを優先する', () => {
  const monthly = { 2026: { '01': { 5: { venue: '大井', totalRaces: 12, hitRaces: 8 }, 6: { venue: '大井', totalRaces: 12, hitRaces: 6 } } } };
  const combined = [{ date: '2026-01-06', venue: '大井', totalRaces: 12, hitRaces: 9 }];
  const t = tallyArchive([monthly, combined]);
  assert.deepEqual([t.hitRaces, t.totalRaces, t.days, t.from, t.to], [17, 24, 2, '2026-01-05', '2026-01-06']);
  const v = hitRateView(t);
  assert.equal(v.percent, 71);
  assert.equal(v.percent1, '70.8');
});

test('数でない値は 0、レースが無ければ表示しない（null）', () => {
  assert.deepEqual(archiveDays([{ date: '2026-01-01', venue: 'x', totalRaces: 'a', hitRaces: null }]).map((d) => d.totalRaces), [0]);
  assert.equal(hitRateView(tallyArchive([])), null);
  const s = sumTallies(tallyArchive([[{ date: '2026-01-01', venue: 'a', totalRaces: 10, hitRaces: 5 }]]),
    tallyArchive([[{ date: '2026-02-01', venue: 'b', totalRaces: 10, hitRaces: 10 }]]));
  assert.equal(hitRateView(s).percent, 75);
});

test('今のアーカイブで計算できる（南関＋中央・馬単）', () => {
  const monthly = readdirSync(DATA).filter((f) => /^archiveResults_\d{4}-\d{2}\.json$/.test(f)).sort().map(load);
  const nankan = tallyArchive([...monthly, load('archiveResults.json')]);
  const jra = tallyArchive([load('archiveResultsJra.json')]);
  const all = hitRateView(sumTallies(nankan, jra));
  assert.ok(all && all.totalRaces > 1000, '母数が少なすぎる');
  assert.ok(all.percent > 0 && all.percent < 100);
  assert.equal(all.hitRaces, nankan.hitRaces + jra.hitRaces);
});
