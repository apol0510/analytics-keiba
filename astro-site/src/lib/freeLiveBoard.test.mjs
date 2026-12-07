// MK 2026-12-07: 7/31 版へ回帰。7/31 版の画面（トップ・無料予想）には「次のレース」の帯・ライブ盤が無い。
//   部品の配置を求めていた guard 2 件を「部品は買い目系を参照しない（今のまま）・7/31 版のページには置かない」に書き換えた。
//   部品と純関数の検査は今のまま（Functions のポーリング間引きの検査も今のまま）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nextRaceAtText, buildFreeLiveBoard, dayPrefix, headline, hitMapFor, hitTallyText, jstToIso, nextRace, nextRacesByCat, raceStatus, ringModel, currentRace, applyLive, tallyOf, DUE_HOLD_SEC, RESULT_NOTE, LIVE_POLL_LEAD_MS, LIVE_POLL_MS, LIVE_URL, livePollDue, liveIsFinal, startLivePoll } from './freeLiveBoard.js';
import { buildNextRaceFeed } from './nextRaceFeed.js';

const model = {
  date: '2026-11-03',
  venues: [
    { venueName: '船橋', races: [
      { listing: { raceNumber: 1, startTime: '12:10', isMainRace: false } },
      { listing: { raceNumber: 2, startTime: '12:45', isMainRace: false } },
      { listing: { raceNumber: 11, startTime: '20:15', isMainRace: true } },
      { listing: { raceNumber: 12, startTime: '', isMainRace: false } },
    ] },
  ],
};
const archive = [
  { date: '2026-11-03', venue: '船橋', races: [
    { venue: '船橋', raceNumber: 1, isHit: true, bettingLines: ['1↔2.3'], umatan: { combination: '1-2', payout: 1200 } },
    { venue: '船橋', raceNumber: 2, isHit: false, bettingLines: ['4↔5.6'] },
    { venue: '船橋', raceNumber: 11, isHit: true, bettingLines: ['3→5.7.8.10.12(抑え9)'], umatan: { combination: '3-5', payout: 5000 } },
  ] },
  { date: '2026-11-02', venue: '船橋', races: [{ venue: '船橋', raceNumber: 1, isHit: false }] },
];
const at = (hm) => Date.parse(`2026-11-03T${hm}:00+09:00`);

test('jstToIso: JST 時刻を ISO に・読めなければ null', () => {
  assert.equal(jstToIso('2026-11-03', '12:10'), '2026-11-03T03:10:00.000Z');
  assert.equal(jstToIso('2026-11-03', ''), null);
  assert.equal(jstToIso('2026-11-03', '25:00'), null);
  assert.equal(jstToIso('bad', '12:10'), null);
});

test('🛑 買い目・払戻・メイン判定をブラウザ向けモデルへ写さない', () => {
  const b = buildFreeLiveBoard({ cat: 'nankan', model, archiveArray: archive });
  const json = JSON.stringify(b);
  for (const banned of ['bettingLines', 'umatan', 'payout', 'combination', 'isMainRace', '↔', '→', '抑え', '1200', '5000']) {
    assert.ok(!json.includes(banned), `leaked: ${banned}`);
  }
  for (const r of b.races) assert.deepEqual(Object.keys(r).sort(), ['hit', 'raceNumber', 'startAt', 'venueName']);
});

test('結果が入った日は的中だけ ✅ を出し、外れたレースは ✗ を付けず予定時刻だけ（2026-11-25 MK・共通 A-2）', () => {
  const b = buildFreeLiveBoard({ cat: 'nankan', model, archiveArray: archive });
  assert.deepEqual(b.races.map((r) => r.hit), [true, false, true, null]);
  assert.deepEqual(b.tally, { hit: 2 }, '分母（結果が出たレース数）を持たない');
  assert.deepEqual(raceStatus(b.races[0], at('21:30')), { state: 'result', mark: '✅', text: '的中' });
  const miss = raceStatus(b.races[1], at('21:30'));
  assert.equal(miss.state, 'past');
  assert.equal(miss.mark, '');
  assert.equal(miss.text, '12:45', '外れは発走予定時刻だけ');
  for (const r of b.races) {
    const s = raceStatus(r, at('21:30'));
    assert.ok(!/✗|不的中/.test(`${s.mark}${s.text}`), `${r.raceNumber}R に ✗ / 不的中`);
  }
  assert.deepEqual(hitTallyText(b.tally), { lead: '有料版の的中 ', count: '2', tail: ' レース' });
});

test('的中 0 件の間は累計の行を出さない（0 件を見せない）', () => {
  const zero = [{ date: '2026-11-03', venue: '船橋', races: [{ venue: '船橋', raceNumber: 1, isHit: false }] }];
  const b = buildFreeLiveBoard({ cat: 'nankan', model, archiveArray: zero });
  assert.deepEqual(b.tally, { hit: 0 });
  assert.equal(b.resultsIn, true);
  assert.equal(hitTallyText(b.tally), null);
  assert.equal(hitTallyText(null), null);
});

test('guard: 部品に ✗・分母・不的中の表示が無い（2026-11-25 MK・共通 A-2）', () => {
  const src = readFileSync(new URL('../components/FreeLiveRaceBoard.astro', import.meta.url), 'utf-8');
  for (const banned of ['✗', '不的中', 'tally.total', '✅/✗']) assert.ok(!src.includes(banned), banned);
  const lib = readFileSync(new URL('./freeLiveBoard.js', import.meta.url), 'utf-8');
  assert.ok(!/text:\s*'不的中'/.test(lib), 'raceStatus が 不的中 を返している');
});

test('結果が無い日は ✅/✗ を付けない（推測しない）', () => {
  const b = buildFreeLiveBoard({ cat: 'nankan', model, archiveArray: archive.slice(1) });
  assert.equal(b.resultsIn, false);
  assert.equal(b.tally, null);
  const past = raceStatus(b.races[0], at('13:00'));
  assert.equal(past.state, 'past');
  assert.match(past.text, /^\d{2}:\d{2}$/, '結果が無いレースは予定時刻だけ');
  assert.equal(raceStatus(b.races[2], at('13:00'), b.races[2]).text, '次 20:15');
  assert.equal(raceStatus(b.races[2], at('13:00')).text, '20:15 予定');
  assert.equal(raceStatus(b.races[3], at('13:00')).text, '発走時刻未定');
  assert.equal(hitMapFor(archive, '2026-11-04'), null);
});

test('カウントダウンは全レース共通（メインを優先しない）・時刻未定は飛ばす', () => {
  const b = buildFreeLiveBoard({ cat: 'nankan', model, archiveArray: [] });
  assert.equal(nextRace(b.races, at('12:00')).raceNumber, 1);
  assert.equal(nextRace(b.races, at('12:20')).raceNumber, 2);
  assert.equal(nextRace(b.races, at('13:00')).raceNumber, 11);
  assert.equal(nextRace(b.races, at('20:20')), null);
  const h = headline(b, at('12:43'));
  assert.equal(h.state, 'countdown');
  assert.equal(h.label, '船橋 2R');
  assert.equal(h.at, '12:45');
  assert.equal(h.cutoff, '12:44');
  assert.equal(headline(b, at('12:44')).state, 'due', '発走 1 分前で締切');
});

test('全レース後: 結果前は予定時刻を過ぎたとだけ言い、結果後は終了', () => {
  const pending = buildFreeLiveBoard({ cat: 'nankan', model, archiveArray: [] });
  assert.equal(headline(pending, at('20:30')).text, '本日の最終レースの発走予定時刻を過ぎました');
  const done = buildFreeLiveBoard({ cat: 'nankan', model, archiveArray: archive });
  assert.equal(headline(done, at('21:30')).text, '本日のレースはすべて終了しました');
  // 過去日を表示しているときは「本日」と書かない
  assert.equal(headline(done, Date.parse('2026-11-05T10:00:00+09:00')).text, '11/3のレースはすべて終了しました');
});

test('レースが無ければ何も出さない', () => {
  const b = buildFreeLiveBoard({ cat: 'jra', model: { date: null, venues: [] }, archiveArray: archive });
  assert.equal(b.races.length, 0);
  assert.equal(headline(b, at('12:00')).state, 'none');
});

test('guard: 部品は単一源だけを使い、買い目系フィールドを参照しない（7/31 版の無料予想には置かない）', () => {
  const src = readFileSync(new URL('../components/FreeLiveRaceBoard.astro', import.meta.url), 'utf-8');
  assert.match(src, /from '\.\.\/lib\/freeLiveBoard\.js'/);
  for (const banned of ['bettingLines', 'umatan', 'payout', 'isMainRace', 'mainRace']) assert.ok(!src.includes(banned), banned);
  for (const page of ['jra', 'nankan']) {
    const p = readFileSync(new URL(`../pages/free-prediction/${page}.astro`, import.meta.url), 'utf-8');
    assert.ok(!p.includes('<FreeLiveRaceBoard'), `${page}: 7/31 版の無料予想にライブ盤を足している`);
    assert.match(p, /<BaseLayout\s/, `${page}: 7/31 版の無料予想ページが読めない`);
  }
});

test('ringModel: 締切まで数える・1 周 60 分・60 分以上は満タン・締切後と時刻不明は null', () => {
  const start = '2026-11-03T08:15:00.000Z'; // 17:15 JST
  const cutoff = Date.parse(start) - 60_000; // 発走 1 分前
  const ms = (m, s = 0) => cutoff - (m * 60 + s) * 1000;
  assert.deepEqual(ringModel(start, ms(19, 47)), { fraction: 1187 / 3600, second: 47, soon: false, main: '19分', sub: '47秒' });
  assert.equal(ringModel(start, ms(30)).fraction, 0.5);
  assert.equal(ringModel(start, ms(60)).fraction, 1);
  const far = ringModel(start, ms(125));
  assert.deepEqual([far.fraction, far.main, far.sub], [1, '2時間', '05分']);
  assert.equal(ringModel(start, ms(5, 1)).soon, false);
  assert.equal(ringModel(start, ms(5)).soon, true, '残り 5 分から金色');
  assert.equal(ringModel(start, cutoff), null);
  assert.equal(ringModel(start, cutoff - 1000).sub, '01秒');
  assert.equal(ringModel(null, ms(5)), null);
});

test('dayPrefix: 今日は空・翌日は明日・それ以外は M/D（JST の日付で判定）', () => {
  const race = '2026-11-07T01:10:00.000Z'; // 11/7 10:10 JST
  assert.equal(dayPrefix(race, Date.parse('2026-11-07T08:00:00+09:00')), '');
  assert.equal(dayPrefix(race, Date.parse('2026-11-06T23:30:00+09:00')), '明日 ');
  assert.equal(dayPrefix(race, Date.parse('2026-11-05T23:30:00+09:00')), '11/7 ');
});

test('headline: 翌日ぶんは時刻に日付が付く', () => {
  const b = buildFreeLiveBoard({ cat: 'nankan', model, archiveArray: [] });
  assert.equal(headline(b, at('12:00')).at, '12:10');
  assert.equal(headline(b, Date.parse('2026-11-02T22:00:00+09:00')).at, '明日 12:10');
});

test('nextRacesByCat: 区分ごとに次の 1 件・翌日ぶんは当日ぶんと混ぜない・無ければ空', () => {
  const r = (cat, venueName, raceNumber, jst) => ({ cat, venueName, raceNumber, startAt: new Date(Date.parse(`${jst}:00+09:00`)).toISOString() });
  const feed = [
    r('jra', '東京', 11, '2026-11-07T15:40'), r('jra', '東京', 1, '2026-11-07T10:10'),
    r('nankan', '大井', 1, '2026-11-07T14:50'), r('nankan', '大井', 2, '2026-11-08T14:50'),
  ];
  const t = (jst) => Date.parse(`${jst}:00+09:00`);
  const brief = (l) => l.map((x) => `${x.venueName}${x.raceNumber}`);
  assert.deepEqual(brief(nextRacesByCat(feed, t('2026-11-07T09:00'))), ['東京1', '大井1'], '土日は 2 区分が並ぶ');
  assert.deepEqual(brief(nextRacesByCat(feed, t('2026-11-07T15:00'))), ['東京11'], '翌日の南関は当日の中央と並べない');
  assert.deepEqual(brief(nextRacesByCat(feed, t('2026-11-07T20:00'))), ['大井2'], '当日が終われば翌日へ');
  assert.deepEqual(nextRacesByCat(feed, t('2026-11-09T09:00')), []);
  assert.deepEqual(nextRacesByCat(null, t('2026-11-09T09:00')), []);
});

test('buildNextRaceFeed: 今日以降だけ・許可したキーだけ・時刻未定は除く・片方が無くても出す', () => {
  const root = mkdtempSync(join(tmpdir(), 'nrf-'));
  try {
    const dir = join(root, 'src', 'data', 'predictions');
    mkdirSync(dir, { recursive: true });
    const horses = [{ horseNumber: 1, horseName: '秘密の馬', role: '本命', pt: 99 }];
    const day = (date, races) => JSON.stringify({ eventInfo: { date, totalRaces: races.length }, predictions: races });
    writeFileSync(join(dir, '2026-11-03-funabashi.json'), day('2026-11-03', [{ raceInfo: { raceNumber: 1, startTime: '12:10' }, horses }]));
    writeFileSync(join(dir, '2026-11-04-funabashi.json'), day('2026-11-04', [
      { raceInfo: { raceNumber: 6, startTime: '17:15' }, horses },
      { raceInfo: { raceNumber: 7, startTime: '' }, horses },
    ]));
    const feed = buildNextRaceFeed({ root, now: Date.parse('2026-11-04T09:00:00+09:00') });
    assert.deepEqual(feed, [{ cat: 'nankan', venueName: '船橋', raceNumber: 6, startAt: '2026-11-04T08:15:00.000Z' }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('guard: 次のレース部品は買い目系を参照しない（7/31 版のトップ・無料予想には置かない）', () => {
  for (const f of ['../components/NextRaceStrip.astro', '../components/CountdownRing.astro', './nextRaceFeed.js']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const banned of ['bettingLines', 'umatan', 'payout', 'isMainRace', 'mainRace', 'gtag']) assert.ok(!src.includes(banned), `${f}: ${banned}`);
  }
  // 7/31 版のトップ・無料予想には「次のレース」の帯は無い（/free/ は 7/31 版の無料予想へ 301）
  for (const page of ['index', 'free-prediction/index', 'free-prediction/jra', 'free-prediction/nankan']) {
    const src = readFileSync(new URL(`../pages/${page}.astro`, import.meta.url), 'utf-8');
    assert.ok(!src.includes('<NextRaceStrip '), `${page}: 7/31 版に無い帯を足している`);
  }
  for (const page of ['free/index', 'free/jra', 'free/nankan']) {
    assert.match(readFileSync(new URL(`../pages/${page}.astro`, import.meta.url), 'utf-8'), /return Astro\.redirect\('\/free-prediction\/[a-z/]*' \+ Astro\.url\.search, 301\);/, page);
  }
});

test('締切後と発走遅延: 予定時刻を過ぎても保留中は同じ会場の次へ切り替えず、発走済みと言わない', () => {
  const r = (venueName, raceNumber, hm) => ({ venueName, raceNumber, startAt: `2026-11-04T${hm}:00+09:00`, hit: null });
  const t = (hm, s = 0) => Date.parse(`2026-11-04T${hm}:00+09:00`) + s * 1000;
  const races = [r('船橋', 10, '19:25'), r('船橋', 11, '20:05')];
  const board = { date: '2026-11-04', races, resultsIn: false, tally: null };
  assert.equal(headline(board, t('19:23', 59)).state, 'countdown');
  const due = headline(board, t('19:24'));
  assert.deepEqual([due.state, due.label, due.at, due.cutoff], ['due', '船橋 10R', '19:25', '19:24']);
  assert.equal(nextRaceAtText({ ...races[0], due: false }, t('19:00')), '19:24 締切（19:25 発走予定）');
  assert.equal(nextRaceAtText({ ...races[0], due: true }, t('19:24')), '締切時刻（19:24）を過ぎました');
  assert.equal(raceStatus(races[0], t('19:30')).state, 'due');
  assert.equal(headline(board, t('19:25', DUE_HOLD_SEC - 1)).state, 'due');
  assert.equal(headline(board, t('19:25', DUE_HOLD_SEC)).label, '船橋 11R', '保留が終われば次へ');
  assert.equal(raceStatus(races[0], t('19:40')).state, 'past');
  // 結果が入ったレースは確かに終わっているので保留しない
  assert.equal(headline({ ...board, races: [{ ...races[0], hit: true }, races[1]] }, t('19:26')).label, '船橋 11R');
});

test('発走遅延: 別の会場のカウントダウンは止めない・トップの帯も保留する', () => {
  const r = (venueName, raceNumber, hm) => ({ cat: 'jra', venueName, raceNumber, startAt: `2026-11-07T${hm}:00+09:00` });
  const t = Date.parse('2026-11-07T15:02:00+09:00');
  const c = currentRace([r('東京', 10, '15:00'), r('東京', 11, '15:40'), r('京都', 10, '15:10')], t);
  assert.deepEqual([c.race.venueName, c.due], ['京都', false]);
  const [only] = nextRacesByCat([r('東京', 10, '15:00'), r('東京', 11, '15:40')], t);
  assert.deepEqual([only.raceNumber, only.due], [10, true]);
});

test('🛑 待ち表示を並べず、発走済みと断定しない（1 日の全状態を走査）', () => {
  const r = (n, hm, hit = null) => ({ venueName: '船橋', raceNumber: n, startAt: `2026-11-04T${hm}:00+09:00`, hit });
  const races = [r(1, '14:40'), r(2, '15:10'), r(3, '15:40')];
  const board = { date: '2026-11-04', races, resultsIn: false, tally: null };
  const seen = [];
  for (let m = 13 * 60; m < 24 * 60; m += 5) {
    const now = Date.parse(`2026-11-04T${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00+09:00`);
    seen.push(JSON.stringify(headline(board, now)), ...races.map((x) => raceStatus(x, now).text));
  }
  for (const banned of ['結果待ち', '集計中', '確認中', '発走済み', '発走はすべて終了']) assert.ok(!seen.join().includes(banned), banned);
  assert.equal(RESULT_NOTE, 'レース結果は取得後に反映されます');
  const src = readFileSync(new URL('../components/FreeLiveRaceBoard.astro', import.meta.url), 'utf-8');
  assert.equal(src.match(/RESULT_NOTE\}/g)?.length, 1, '案内は 1 か所だけ');
  assert.ok(!src.includes('結果待ち') && !src.includes('まとめて反映'));
});

test('applyLive: 順次反映するが archive の確定値は上書きしない・日付違いは捨てる', () => {
  const races = [
    { venueName: '船橋', raceNumber: 1, startAt: '2026-11-04T05:40:00.000Z', hit: true },
    { venueName: '船橋', raceNumber: 2, startAt: '2026-11-04T06:10:00.000Z', hit: null },
    { venueName: '船橋', raceNumber: 3, startAt: '2026-11-04T06:40:00.000Z', hit: null },
  ];
  const live = { date: '2026-11-04', hits: { '船橋|1': false, '船橋|2': false }, times: { '船橋|3': '2026-11-04T06:45:00.000Z' } };
  assert.equal(applyLive(races, '2026-11-05', live), false);
  assert.equal(races[1].hit, null);
  assert.equal(applyLive(races, '2026-11-04', live), true);
  assert.deepEqual(races.map((r) => r.hit), [true, false, null]);
  assert.equal(races[2].startAt, '2026-11-04T06:45:00.000Z');
  assert.deepEqual(tallyOf(races), { hit: 1 });
  // 変更が取り消されたら元の時刻へ戻す
  applyLive(races, '2026-11-04', { date: '2026-11-04', hits: {}, times: {} });
  assert.equal(races[2].startAt, '2026-11-04T06:40:00.000Z');
});

test('guard: 無料予想に埋め込む実績バナーは 7/31 版の形（的中数/レース数・回収率の横にもバナーの下にも文言を足さない・算定条件は最下部）', () => {
  // MK 2026-12-07: 7/31 版へ完全回帰（docs/ak-restore-202607.md・§2 で共通原則の「分母を出さない」より優先）
  const src = readFileSync(new URL('../components/ResultsShowcaseBanner.astro', import.meta.url), 'utf-8');
  const markup = src.split('---').slice(2).join('---');
  assert.match(markup, /\{view\.hitRaces\}\/\{view\.totalRaces\}/, '7/31 版の的中数/レース数');
  assert.doesNotMatch(markup, /（シミュレーション）|回収率※/, '回収率の横の文言（MK 2026-12-07 最終指示で外す）');
  assert.doesNotMatch(markup, /RecoveryCondition|参考試算|recovery-subnote/, 'バナーの下の説明（MK 2026-12-07 に外した）');
  // バナーを置く無料予想のページには最下部の算定条件
  for (const page of ['../pages/free-prediction/nankan.astro', '../pages/free-prediction/jra.astro']) {
    assert.match(readFileSync(new URL(page, import.meta.url), 'utf-8'), /<RecoveryFooter /, `${page}: 最下部の算定条件`);
  }
});

// ── ポーリングの間引き（Functions 起動の削減・2026-12-02）──────────────────

test('livePollDue: 最初の発走 90 分前から・全レース確定済みなら読まない', () => {
  const races = [{ startAt: '2026-11-03T05:10:00.000Z', hit: null }, { startAt: '2026-11-03T11:15:00.000Z', hit: null }];
  const first = Date.parse(races[0].startAt);
  assert.equal(LIVE_POLL_LEAD_MS, 90 * 60 * 1000);
  assert.equal(livePollDue(races, first - LIVE_POLL_LEAD_MS - 1), false);
  assert.equal(livePollDue(races, first - LIVE_POLL_LEAD_MS), true);
  assert.equal(livePollDue([{ ...races[0], hit: true }, { ...races[1], hit: false }], first), false);
  assert.equal(livePollDue([{ ...races[0], hit: true }, races[1]], first), true);
  assert.equal(livePollDue([{ startAt: null }], first), false);
  assert.equal(livePollDue([], first), false);
});

test('liveIsFinal: 同じ日の final だけで止める', () => {
  assert.equal(liveIsFinal({ date: '2026-11-03', final: true }, '2026-11-03'), true);
  assert.equal(liveIsFinal({ date: '2026-11-02', final: true }, '2026-11-03'), false);
  assert.equal(liveIsFinal({ date: '2026-11-03', final: false }, '2026-11-03'), false);
  assert.equal(liveIsFinal({ date: '2026-11-03' }, '2026-11-03'), false);
  assert.equal(liveIsFinal(null, '2026-11-03'), false);
});

function harness({ races, date = '2026-11-03', nowMs, hidden = false, responses }) {
  const calls = [];
  const got = [];
  const state = { nowMs, hidden, interval: null, cleared: false, intervalMs: null };
  const queue = [...responses];
  const poller = startLivePoll({
    races,
    date,
    onLive: (live) => got.push(live),
    fetchImpl: async (url) => {
      calls.push(url);
      const body = queue.shift();
      if (body instanceof Error) throw body;
      return { ok: body !== 'not-ok', json: async () => body };
    },
    now: () => state.nowMs,
    isHidden: () => state.hidden,
    setIntervalImpl: (fn, ms) => { state.interval = fn; state.intervalMs = ms; return 1; },
    clearIntervalImpl: () => { state.cleared = true; },
  });
  return { calls, got, state, poller };
}
const tick = () => new Promise((r) => setImmediate(r));

test('startLivePoll: 発走 90 分前より前・タブ非表示では読まず、final を受けたら止める', async () => {
  const races = [{ startAt: '2026-11-03T05:10:00.000Z', hit: null }];
  const first = Date.parse(races[0].startAt);
  const h = harness({ races, nowMs: first - LIVE_POLL_LEAD_MS - 60_000, responses: [
    { date: '2026-11-03', hits: {}, times: {}, final: false },
    { date: '2026-11-03', hits: { a: true }, times: {}, final: true },
  ] });
  await tick();
  assert.equal(h.state.intervalMs, LIVE_POLL_MS);
  assert.equal(h.calls.length, 0, '発走 90 分前より前は読まない');
  h.state.nowMs = first - 1000;
  h.state.hidden = true;
  await h.state.interval();
  assert.equal(h.calls.length, 0, 'タブ非表示では読まない');
  h.state.hidden = false;
  await h.state.interval();
  assert.deepEqual(h.calls, [LIVE_URL]);
  assert.equal(h.state.cleared, false);
  await h.state.interval();
  assert.equal(h.calls.length, 2);
  assert.equal(h.state.cleared, true, 'final で止める');
  assert.equal(h.got.length, 2, 'final の応答も反映する');
  await h.state.interval();
  assert.equal(h.calls.length, 2, '止めた後は読まない');
});

test('startLivePoll: 読めない・別の日の final では止めない', async () => {
  const races = [{ startAt: '2026-11-03T05:10:00.000Z', hit: null }];
  const h = harness({ races, nowMs: Date.parse(races[0].startAt), responses: [
    new Error('net'), 'not-ok', { date: '2026-11-02', hits: {}, times: {}, final: true },
  ] });
  await tick();
  await h.state.interval();
  await h.state.interval();
  assert.equal(h.calls.length, 3);
  assert.equal(h.got.length, 1);
  assert.equal(h.state.cleared, false);
});
