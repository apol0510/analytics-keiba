// 旧デイリーポイント付与（プラン別に Airtable「ポイント」を加算）は廃止（2026-12-02）。
// ポイントの正本は台帳（docs/POINTS_V2.md・src/lib/points/）。Airtable「ポイント」は開始日の残高の写しとして凍結し、書かない。
import { adminDenialResult } from '../../src/lib/ops/adminFunctionGuard.js';
import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';

installAirtableCallMeter({ source: 'daily-points' });

export const handler = async (event) => {
  const denied = adminDenialResult(event);
  if (denied) return denied;
  return {
    statusCode: 410,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ error: 'retired', see: 'docs/POINTS_V2.md' }),
  };
};
