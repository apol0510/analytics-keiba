/**
 * 発走後のレースの予想を、取り込み直しで上書きしない（KAO ac5d1da3・2026-12-07）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { freezeStartedRaces, isStarted, jstStartMs } from './freezeStartedRaces.js';

const here = dirname(fileURLToPath(import.meta.url));
const at = (date, hhmm) => jstStartMs(date, hhmm);
const race = (n, startTime, lines, date = '2026-05-10') => ({
  raceInfo: { date, raceNumber: n, startTime }, horses: [], bettingLines: { umatan: lines }, generatedAt: 'x',
});
const nankan = (races) => ({ eventInfo: { venue: '大井' }, predictions: races });
const jra = (venues) => ({ date: '2026-05-10', totalVenues: venues.length, venues: venues.map(([venue, races]) => ({ venue, eventInfo: {}, predictions: races })) });

test('発走時刻を過ぎたレースは既存の買い目を残し、発走前のレースは新しい買い目にする', () => {
  const existing = nankan([race(1, '15:00', ['1↔2.3']), race(2, '16:00', ['4↔5.6']), race(3, '17:00', ['7↔8.9'])]);
  const next = nankan([race(1, '15:00', ['1↔9.9']), race(2, '16:00', ['4↔9.9']), race(3, '17:00', ['7↔1.2'])]);
  const { data, frozen } = freezeStartedRaces({ existing, next, date: '2026-05-10', nowMs: at('2026-05-10', '16:00') });
  assert.deepEqual(data.predictions.map((r) => r.bettingLines.umatan[0]), ['1↔2.3', '4↔5.6', '7↔1.2']);
  assert.deepEqual(frozen.map((f) => f.raceNumber), [1, 2]);
  // next 自体は書き換えない
  assert.equal(next.predictions[0].bettingLines.umatan[0], '1↔9.9');
});

test('中央（会場ごと）: 17:53 の取り込み直しでも、その日のレースは発走前の買い目のまま（2026-05-10 の再発防止）', () => {
  const pre = jra([['東京', [race(1, '10:05', ['7-2.3']), race(12, '16:30', ['5-1.2'])]], ['京都', [race(1, '10:10', ['3-4.5'])]]]);
  const post = jra([['東京', [race(1, '10:05', ['2-7.3']), race(12, '16:30', ['1-5.2'])]], ['京都', [race(1, '10:10', ['4-3.5'])]]]);
  const { data, frozen } = freezeStartedRaces({ existing: pre, next: post, date: '2026-05-10', nowMs: at('2026-05-10', '17:53') });
  assert.deepEqual(data, pre);
  assert.equal(frozen.length, 3);
});

test('発走時刻が空の中央のファイル（2026-05-10 の形）: 当日の 17:53 なら全レース残し、朝 9:00 の更新は反映する', () => {
  const pre = jra([['京都', [race(1, '', ['3-4.5']), race(12, '', ['1-2.3'])]]]);
  const post = jra([['京都', [race(1, '', ['4-3.5']), race(12, '', ['2-1.3'])]]]);
  const evening = freezeStartedRaces({ existing: pre, next: post, date: '2026-05-10', nowMs: at('2026-05-10', '17:53') });
  assert.deepEqual(evening.data, pre);
  const morning = freezeStartedRaces({ existing: pre, next: post, date: '2026-05-10', nowMs: at('2026-05-10', '09:00') });
  assert.deepEqual(morning.data, post);
  // 見積もりは実際の発走より前: 1R 9:40・12R 14:15
  assert.equal(isStarted({ date: '2026-05-10', race: race(12, ''), nowMs: at('2026-05-10', '14:15') }), true);
  assert.equal(isStarted({ date: '2026-05-10', race: race(12, ''), nowMs: at('2026-05-10', '14:14') }), false);
});

test('開催日より後の取り込み直し: 発走時刻が無くても、その日のレースはすべて残す', () => {
  const existing = nankan([race(1, '', ['1↔2.3'])]);
  const next = nankan([race(1, '', ['1↔4.5'])]);
  const { data } = freezeStartedRaces({ existing, next, date: '2026-05-10', nowMs: at('2026-05-11', '09:00') });
  assert.equal(data.predictions[0].bettingLines.umatan[0], '1↔2.3');
  assert.equal(isStarted({ date: '2026-05-10', race: race(1, ''), nowMs: at('2026-05-10', '09:00') }), false);
});

test('発走後のレースが新しいデータから消えても、配信済みの予想は残す・既存ファイルが無ければ取り込んだまま', () => {
  const existing = nankan([race(1, '15:00', ['1↔2.3']), race(2, '16:00', ['4↔5.6'])]);
  const next = nankan([race(2, '16:00', ['4↔5.6'])]);
  const { data } = freezeStartedRaces({ existing, next, date: '2026-05-10', nowMs: at('2026-05-10', '15:30') });
  assert.deepEqual(data.predictions.map((r) => r.raceInfo.raceNumber), [1, 2]);
  const fresh = freezeStartedRaces({ existing: null, next, date: '2026-05-10', nowMs: at('2026-05-10', '15:30') });
  assert.deepEqual(fresh.data, next);
  assert.equal(fresh.frozen.length, 0);
});

test('南関・中央の予想の取り込みは、書き込む前に freezeStartedRaces を通す', () => {
  for (const f of ['importPrediction.js', 'importPredictionJra.js']) {
    const src = readFileSync(join(here, '../../../scripts', f), 'utf8');
    assert.match(src, /import \{ freezeStartedRaces \} from '\.\.\/src\/lib\/predictions\/freezeStartedRaces\.js';/, f);
    const iFreeze = src.indexOf('freezeStartedRaces({');
    const iWrite = src.indexOf('writeFileSync(filePath, newContent');
    assert.ok(iFreeze > 0 && iWrite > iFreeze, f);
    assert.match(src, /existing: JSON\.parse\(readFileSync\(filePath, 'utf-8'\)\), next: convertedData, date, nowMs: Date\.now\(\)/, f);
  }
});
