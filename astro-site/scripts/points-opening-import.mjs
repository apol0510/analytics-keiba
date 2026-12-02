/**
 * 新制度の開始残高を台帳へ入れる（1 回だけ・冪等）。docs/POINTS_V2.md §2・§4
 * 使い方（本番の env を画面に出さずに使う）:
 *   netlify dev:exec --context production node scripts/points-opening-import.mjs              … 集計だけ（書かない）
 *   POINTS_OPENING_EXECUTE=yes netlify dev:exec --context production node scripts/points-opening-import.mjs
 * 出力は件数と合計だけ（メール・氏名・ID を出さない）。
 */
import { importOpeningBalances } from '../src/lib/points/pointsAdmin.js';
import { upstashCmdFromEnv } from '../src/lib/points/pointsLedger.js';

const key = process.env.AIRTABLE_API_KEY;
const base = process.env.AIRTABLE_BASE_ID;
const cmd = upstashCmdFromEnv(process.env);
if (!key || !base || !cmd) { console.log('env missing'); process.exit(1); }

const customers = [];
let offset = '';
do {
  const u = new URL(`https://api.airtable.com/v0/${base}/Customers`);
  u.searchParams.set('pageSize', '100');
  u.searchParams.append('fields[]', 'ポイント');
  if (offset) u.searchParams.set('offset', offset);
  const j = await (await fetch(u, { headers: { Authorization: `Bearer ${key}` } })).json();
  if (j.error) { console.log('airtable error', j.error.type); process.exit(1); }
  customers.push(...j.records.map((r) => ({ id: r.id, fields: r.fields })));
  offset = j.offset || '';
} while (offset);

const withPts = customers.filter((c) => (Number(c.fields['ポイント']) || 0) > 0);
const total = withPts.reduce((s, c) => s + Math.floor(Number(c.fields['ポイント'])), 0);
console.log(JSON.stringify({ customers: customers.length, withPoints: withPts.length, totalPoints: total }));
if (process.env.POINTS_OPENING_EXECUTE !== 'yes') process.exit(0);
const r = await importOpeningBalances({ cmd, customers: withPts, nowMs: Date.now() });
console.log(JSON.stringify(r));
