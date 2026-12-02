/**
 * GET /api/free-board/live.json — 無料 LIVE ボードの南関のレース単位の ✅/✗ と変更後の発走時刻（公開・読むだけ）
 * 返すのは { hits: {'会場|R': bool}, times: {'会場|R': ISO}, final: bool } だけ。単一源は lib/freeBoardLive.js。
 * エッジに 60 秒キャッシュする（閲覧者が増えても公式へのアクセスは増えない）。
 * 2026-12-02: `durable`（全拠点で 1 つのキャッシュ）と stale-while-revalidate を追加し、Function 起動を全体で最大 1 分 1 回にした。
 * final（当日の全レース確定）後は 10 分。どちらも JST 0 時を越えて保持しない（lib/cdnCache.mjs の publicLiveJsonHeaders）。
 */
export const prerender = false;

import { loadDay } from '../../../lib/acquisition/raceSource.js';
import { jstDate } from '../../../lib/ailab/aiLab.js';
import { jstToIso } from '../../../lib/freeLiveBoard.js';
import { loadLive } from '../../../lib/freeBoardLive.js';
import { makeRedisCmd } from '../../../lib/premiumPlus/premiumPlusFunnelServer.js';
import { publicLiveJsonHeaders } from '../../../lib/cdnCache.mjs';

export async function GET() {
  const now = Date.now();
  const date = jstDate(now);
  let view = { hits: {}, times: {}, final: false };
  try {
    const races = loadDay('nankan', date, { pastRaces: false }).flatMap((v) => v.races.map((r) => ({
      venueName: v.venueName,
      raceNumber: Number(r.raceInfo.raceNumber),
      startAt: jstToIso(date, r.raceInfo.startTime),
      lines: r.bettingLines?.umatan || [],
    }))).filter((r) => r.startAt);
    view = await loadLive({ redis: makeRedisCmd(process.env), races, date, nowMs: now });
  } catch (error) {
    console.error('[free-board/live] error:', error?.message || 'error');
  }
  return new Response(JSON.stringify({ date, ...view }), {
    status: 200,
    headers: publicLiveJsonHeaders(now, { final: view.final === true }),
  });
}
