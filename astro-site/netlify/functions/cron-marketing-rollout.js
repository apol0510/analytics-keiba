/**
 * cron-marketing-rollout.js — 展開の**運転手**（付与 → Step1 登録 → 送信起動を自分で進める）
 *
 * ── なぜ要るか ────────────────────────────────────────────────
 * 部品は揃っていたが、**繋がっていなかった**。
 *   - `cron-light-trial-grant` は付与しかしない（キュー登録も送信もしない）
 *   - キュー登録は管理画面から人が押す（dry-run → 確認 → 登録）
 *   - 送信起動も人が叩く
 * 14,479 名を 100 名ずつ配ると、**この 3 手 × 145 回 = 435 操作**を人がやることになる。
 * さらに `LIGHT_TRIAL_AUTOGRANT_ARMED` は「今日の日付」を要求するので、
 * **毎日 env を書き換えて redeploy** する必要があった。これでは運用にならない。
 *
 * この Function は 1 tick ごとに **1 段階だけ**進める:
 *   ① 展開状態を読む（Redis / 正本）
 *   ② 緊急停止・段階・1 日上限・関所を判定（`rolloutOrchestrator`）
 *   ③ 決まった 1 手を実行する（付与 / queue / 送信起動）
 *   ④ 結果を CAS で書き戻す → 次の tick が続きから進む
 *
 * ── 経路を増やさない（重要）───────────────────────────────────
 * **新しい書き込み経路を 1 本も作らない。** 実際に書くのは既存の 1 本ずつ:
 *   付与        … `runLightTrialGrant`（Customers を書く唯一の経路）
 *   queue 登録  … `admin-marketing` の `dryRun` → `send`（人が押すのと同じ関数）
 *   送信        … `marketing-campaign-dispatch-background`（同期版と同じ `runDispatch`）
 * ここが持つのは**順番と再開の判断だけ**。除外・冪等・二重送信防止は既存のまま。
 *
 * ── 日付 env をやめた（人手を消す本体）────────────────────────
 * 「今日ぶんの武装」は**残す**が、置き場所を env から**展開状態（Redis）**へ移す。
 *   - `stage` が `paused` でない、かつ `killed` でない、かつ `alwaysArmed`（または今日の `armedFor`）
 *   - このときだけ、付与 Function へ渡す env に当日日付を差し込む
 * 停止・再開・1 日上限・段階変更は**管理画面から即時**（redeploy 不要）。
 * ただし `COMEBACK_GRANT_FIELDS_READY` / `COMEBACK_GRANT_ENABLED` /
 * `LIGHT_TRIAL_AUTOGRANT_ENABLED` / `MARKETING_ROLLOUT_ENABLED` は**env のまま**。
 * 「自動化のための抜け道」を作らないため、人間の許可は env に残す。
 *
 * ⚠️ 既定は全部閉じている。env を開けない限り、この Function は**何も書かない**。
 */

import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';
// Airtable API の呼び出し回数を Function 別に数える（月 100,000 回の上限管理 / docs/AIRTABLE_CAPACITY.md）
installAirtableCallMeter({ source: 'cron-marketing-rollout' });
import { isCronTickRequest, directInvocationNotFound } from '../../src/lib/ops/cronTick.js';
import {
  tickRollout, settleTick, describeTick, isRolloutComplete, TICK_ACTION, TICK_BLOCK,
} from '../../src/lib/marketing/rolloutOrchestrator.js';
import {
  createRolloutStore, isRolloutEnabled, RolloutStoreError,
} from '../../src/lib/marketing/rolloutStore.js';
import {
  normalizeRolloutState, jstDay, ROLLOUT_BLOCK, resolveObservationWindow,
} from '../../src/lib/marketing/rolloutPlan.js';
import { createRolloutMetrics } from '../../src/lib/marketing/rolloutMetrics.js';
import { makeRedisCmd } from '../../src/lib/marketing/deliveryKeyStore.js';
import { loadAndPlanLightTrial } from '../../src/lib/comeback/lightTrialPlanLoader.js';
import { readAutoGrantGates, GRANT_OPERATION_MAX } from '../../src/lib/comeback/lightTrialAutoGrant.js';
import {
  classifyGrantOutcome, describeGrantOutcome, GRANT_OUTCOME,
} from '../../src/lib/marketing/grantOutcome.js';
import {
  pauseWithRetry, completeWithRetry, describePauseResult, PAUSE_CONFLICT,
} from '../../src/lib/marketing/rolloutPauseGuard.js';
import { resolveEmptyHandoff, HANDOFF_ACTION } from '../../src/lib/marketing/handoffResolution.js';
import { proveHandoffQueued } from '../../src/lib/marketing/handoffQueueProof.js';
import { getCampaign } from '../../src/lib/marketing/campaignCatalog.js';
import { getBrandConfig } from '../../src/lib/newsletter/brand-config.js';

/** 配信ブランド（DeliveryKey の材料。`lightTrialPlanLoader.js` と同じ値でなければならない） */
const TRIAL_BRAND = 'analytics-keiba';
import { readStageGates, canRunStage, describeBlocked, ROLLOUT_STAGE_GATE } from '../../src/lib/marketing/rolloutGates.js';
import { toTouch, JOURNEY_PHASES, MAX_TOUCHES } from '../../src/lib/marketing/journeyModel.js';
import { buildJourneyTotals, toMetricsTotals } from '../../src/lib/marketing/journeyTotals.js';
import { canStartNextBatch, describeBatchHealth } from '../../src/lib/marketing/batchHealth.js';
import {
  captureOutcomeSnapshot, diffOutcomeSnapshot, hasOutcomeBaseline, toStoredOutcome,
} from '../../src/lib/marketing/batchOutcomeSignals.js';
import { readEventWindow } from '../../src/lib/marketing/eventWindowReader.js';
import { readBatchDeliveryKeys } from '../../src/lib/marketing/batchDeliveryKeys.js';
import { runLightTrialGrant } from './cron-light-trial-grant.js';
import { handler as adminMarketingHandler } from './admin-marketing.js';
import { handler as dispatchHandler, resolveDispatchSecret } from './marketing-campaign-dispatch.js';
import {
  createDispatchLock, TICK_LOCK_ROOT, LOCK_FAIL, isSafeJobId,
} from '../../src/lib/marketing/dispatchLock.js';
import { describeQueueBatch, needsMorePhases } from '../../src/lib/marketing/tickWorkload.js';
import { readWillSend } from '../../src/lib/marketing/autoDispatchPlan.js';
import {
  planTickReads, needsGrantPlan, needsSequenceRead, resolveSequenceDefer,
  clearSequenceDefer, countPendingHandoffs, describeCheapBlock, TICK_READ,
} from '../../src/lib/marketing/rolloutReadPlan.js';

/**
 * この展開が対象とする道のり。**2 キャンペーンで 1 本**（合計 24 接点）。
 *   体験中     `light-trial-to-premium-sequence`   Step1〜6   → 接点 1〜6
 *   体験終了後 `light-trial-post-expiry-sequence`  Step1〜18  → 接点 7〜24
 * 通し番号の変換は `journeyModel.js` が単一源。
 */
export const ROLLOUT_CAMPAIGN_ID = 'light-trial-to-premium-sequence';
export const POST_EXPIRY_CAMPAIGN_ID = 'light-trial-post-expiry-sequence';
/** 展開状態・集計の鍵は**道のり単位**（キャンペーンが分かれても 1 本として追う） */
const STATE_KEY = ROLLOUT_CAMPAIGN_ID;

/** 付与直後に積むのは必ず 1 通目 */
const STEP1 = 1;

const log = (o) => { try { console.log('🚚 [marketing-rollout]', JSON.stringify(o)); } catch { /* 観測で止めない */ } };

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });
}

/**
 * 展開状態が「今日動かしてよい」と言っているか。
 *
 * ⚠️ ここが true でも**付与 Function 側の env ゲート**（列の実在・実行許可）は別に要る。
 *    自動化は「日付の置き直し」だけを肩代わりする。
 */
export function isArmedByState(state, nowMs) {
  const s = normalizeRolloutState(state);
  if (s.killed) return false;
  if (s.stage === 'paused') return false;
  return s.alwaysArmed === true || s.armedFor === jstDay(nowMs);
}

/**
 * 付与 Function へ渡す env。**当日日付だけ**を差し込む（他は一切変えない）。
 * 展開状態が武装していなければ**何も差し込まない**（＝付与側で閉じたまま）。
 */
export function armEnvForTick(env, state, nowMs) {
  if (!isArmedByState(state, nowMs)) return env;
  return { ...env, LIGHT_TRIAL_AUTOGRANT_ARMED: jstDay(nowMs) };
}

/**
 * いまの事実を数える。**1 つでも読めなければ null**（推測で進めない）。
 *
 * `grantedPendingQueue` の決め方:
 *   送信待ちジョブが 1 つでもあるなら **0** とする。
 *   その人たちは「付与済みだが Step1 未着」ではあるが、**もう queue には載っている**。
 *   ここを outstanding のまま返すと、同じ人へ二重にジョブを積むことになる
 *   （DeliveryKey で最終的には止まるが、無駄なジョブと混乱が残る）。
 */
export function deriveFacts({
  barrier, moreAvailable, pendingJobs, cohortObserved, candidatesObserved,
  followUpStep, followUpDue,
}) {
  // ⚠️ `Number(null) === 0`。素で Number() に通すと**「読めない」が「0 件」になる**。
  //    0 件と不明は運用上まったく違う（不明で進めると二重付与・二重送信になりうる）。
  const count = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const outstanding = barrier ? count(barrier.outstanding) : null;
  const jobs = count(pendingJobs);
  /**
   * ⚠️ **送信待ちの数だけは、他が読めなくても持ち帰る。**
   *    ①送信起動の判断はこれ 1 つで決まるので、付与計画（関所）を
   *    **読む必要が無かった** tick でも「送信待ちが 3 件ある」は事実として正しい。
   *    2026-08-27 まではここで全部 null に潰していたため、関所を読まない
   *    tick が必ず `facts_unreadable` になり、**積んだメールが出なくなる**。
   * ⚠️ 関所が読めていない（= null）ときに ②③④ へ進ませないのは
   *    `tickRollout` 側の仕事（そこで改めて null を弾く）。ここで 0 に化けさせない。
   */
  if (jobs === null || outstanding === null) {
    return {
      remainingCandidates: null, remainingIsLowerBound: false,
      grantedPendingQueue: null, pendingJobs: jobs, outstandingStep1: null,
      followUpStep: null, followUpDue: null,
    };
  }
  // 残数は全件走査しないと確定しないので、**観測できた「配れる人」の数**を使う。
  // ⚠️ 観測は bounded（観測窓ぶんしか取らない）。`moreAvailable === true` のときの
  //    件数は「少なくともこれだけいる」という **下限**であって、全残数ではない。
  //    その旨を `remainingIsLowerBound` で持ち回り、**残日数の断定に使わせない**。
  // ⚠️ `moreAvailable` が分からない場合は **null**（0 と書かない）。
  const observed = count(candidatesObserved) ?? count(cohortObserved);
  let remaining;
  let lowerBound = false;
  if (moreAvailable === false) {
    // 窓の先にはもう居ない。**窓の中で拾えた分は配り切る**（端数を取りこぼさない）。
    // 数えられていなければ 0（先に居ないうえに拾えた数も無い＝配る相手が居ない）
    remaining = observed ?? 0;
  } else if (moreAvailable === true && observed !== null) {
    remaining = Math.max(observed, 1);
    lowerBound = true;
  } else {
    remaining = null;
  }
  return {
    remainingCandidates: remaining,
    remainingIsLowerBound: lowerBound,
    grantedPendingQueue: jobs > 0 ? 0 : outstanding,
    pendingJobs: jobs,
    outstandingStep1: outstanding,
    // ⚠️ 期日は**既存の単一源**が決めた結果をそのまま運ぶ（ここで数え直さない）
    followUpStep: count(followUpStep),
    followUpDue: count(followUpDue),
  };
}

/** admin-marketing を**同じプロセス内で**呼ぶ（人が管理画面から押すのと同じ関数） */
async function callAdminMarketing(body) {
  const secret = process.env.MARKETING_ADMIN_SECRET || process.env.PREMIUM_PLUS_ADMIN_SECRET;
  if (!secret) return { statusCode: 503, body: { error: 'admin secret 未設定' } };
  const res = await adminMarketingHandler({
    httpMethod: 'POST',
    headers: { 'x-admin-secret': secret },
    body: JSON.stringify(body),
  });
  let parsed = {};
  try { parsed = JSON.parse(res.body || '{}'); } catch { parsed = {}; }
  return { statusCode: res.statusCode, body: parsed };
}

/**
 * この campaign のジョブを 1 回だけ読む。**fail closed**（読めなければ null）。
 * 送信待ちの数と、状態を追いかけているジョブの結果をここから作る。
 */
async function loadJobs({ watchJobIds = [] } = {}) {
  /**
   * ⚠️ 使うのは `action=jobsBrief`（**軽い版**）。
   *    画面用の `action=jobs` は直近 30 件ぶんの配信行まで引くので、
   *    1 tick で 30〜40 リクエストを `CampaignDeliveries` へ投げていた。
   *    ここが要るのは `Status` / `SentCount` / `FailedCount` の 3 列だけで、
   *    どれも `ScheduledEmails` にある（`collectFinishedJobs` /
   *    `checkDispatchProgress` がそれしか見ていないことが根拠）。
   * ⚠️ 見張り中のジョブは**名指し**で渡す。PENDING を抜けた（＝終わった）ジョブは
   *    PENDING の検索には出てこないので、渡さないと永久に「まだ走っている」に見える。
   */
  const res = await callAdminMarketing({ action: 'jobsBrief', jobIds: watchJobIds });
  if (res.statusCode !== 200 || !res.body || !Array.isArray(res.body.jobs)) return null;
  // **両フェーズ**のジョブを拾う（キャンペーンが分かれても送信の面倒は 1 か所で見る）
  const ours = new Set(JOURNEY_PHASES.map((p) => p.campaignId));
  const mine = res.body.jobs.filter((j) => j && ours.has(String(j.campaignId || '')));
  const pending = mine.filter((j) => j.status === 'PENDING');
  return {
    count: pending.length,
    jobIds: pending.map((j) => String(j.jobId || '')).filter(Boolean),
    byId: new Map(mine.map((j) => [String(j.jobId || ''), j])),
  };
}

/**
 * 終わったジョブの実績を集計へ入れる（**画面のためだけ**）。
 *
 * ⚠️ 送信件数の正本は台帳（`ScheduledEmails` / `CampaignDeliveries`）。
 *    ここは「台帳に出た数を写す」だけで、送信経路には 1 行も触らない。
 *    写し終えたジョブは `pendingJobIds` から外すので、**二重に数えない**。
 */
export function collectFinishedJobs({ pendingJobIds, byId, jobSteps }) {
  const finished = [];
  const stillRunning = [];
  for (const jobId of pendingJobIds || []) {
    const job = byId && byId.get ? byId.get(jobId) : null;
    if (!job) { stillRunning.push(jobId); continue; }      // 見えない = 判断しない
    if (job.status === 'PENDING') { stillRunning.push(jobId); continue; }
    const step = Number((jobSteps || {})[jobId]);
    finished.push({
      jobId,
      // ⚠️ 何通目かが分からないジョブは Step 別集計へ入れない（Step1 に混ぜない）
      step: Number.isFinite(step) && step >= 1 ? step : null,
      sent: Number(job.sentCount) || 0,
      failed: Number(job.failedCount) || 0,
    });
  }
  const sent = finished.reduce((a, j) => a + j.sent, 0);
  const failed = finished.reduce((a, j) => a + j.failed, 0);
  // Step 別の増分（集計へそのまま渡せる形）
  const byStep = {};
  for (const j of finished) {
    if (j.step === null) continue;
    const cur = byStep[j.step] || { sent: 0, failed: 0 };
    byStep[j.step] = { sent: cur.sent + j.sent, failed: cur.failed + j.failed };
  }
  return { finished, stillRunning, sent, failed, byStep };
}

/**
 * 1 通ぶんを積む（**dry-run で対象と文面を確定 → 同じ指紋で登録**）。
 *
 * Step1 は付与の引き継ぎ（`grantOperationId`）、Step2〜24 は
 * 既存の進行判定が選んだ `recordIds` を渡す。**どちらも同じ安全経路**を通る:
 *   dry-run（対象・文面・組み立て版の確定）→ 指紋を持ったまま登録
 */
async function queueStep({ campaignId = ROLLOUT_CAMPAIGN_ID, step, grantOperationId = null, recordIds = null }) {
  const target = grantOperationId ? { grantOperationId } : { recordIds };
  const dry = await callAdminMarketing({
    action: 'dryRun', campaignId, step, ...target,
  });
  if (dry.statusCode !== 200) {
    return { ok: false, stage: 'dryRun', step, status: dry.statusCode, error: dry.body?.error || null };
  }
  const recipients = Number(dry.body?.recipients ?? dry.body?.willSend ?? 0);
  /**
   * ⚠️ **「対象 0 件」は失敗ではない。**
   *    その付与ぶんは既に積み終わっている（queue は冪等）か、まだ Airtable に
   *    反映されていないだけ。**引き継ぎを畳んで次へ進む**のが正しい。
   *    2026-08-18: これを失敗として自動停止していた（`queue_failed`）。
   */
  if (!recipients) {
    return { ok: true, empty: true, step, campaignId, touch: toTouch(campaignId, step), queued: 0, jobIds: [], duplicates: 0 };
  }

  // ⚠️ dry-run で確認した**そのもの**を積む（指紋・文面・組み立て版を全部持ち回る）
  const live = await callAdminMarketing({
    action: 'send', campaignId, step, ...target,
    planFingerprint: dry.body.planFingerprint,
    contentHash: dry.body.contentHash,
    shellVersion: dry.body.shellVersion,
  });
  if (live.statusCode !== 200) {
    return { ok: false, stage: 'send', step, status: live.statusCode, error: live.body?.error || null };
  }
  return {
    ok: true,
    // 送信経路が「もう届けた」として弾いた数 = **二重送信の試み**（正常は 0）
    duplicates: Number(live.body?.skippedByReason?.already_delivered
      ?? live.body?.byReason?.already_delivered ?? 0),
    step,
    campaignId,
    /** 通し番号（1〜24）。集計と画面はこちらで数える */
    touch: toTouch(campaignId, step),
    queued: Number(live.body?.queued || 0),
    jobIds: (live.body?.jobs || []).map((j) => String(j.jobId || '')).filter(Boolean),
  };
}

/**
 * 次に流せる Step と対象を**既存の単一源から**受け取る。
 *
 * ⚠️ ここで「送信済み + 1」のような独自判定を持たない。
 *    `action=sequence` は `buildSequenceProgress` / `selectNextDueStep` を通り、
 *    購入・配信停止・ハードバウンス・苦情・provider suppression・対象外・
 *    間隔・頻度上限まで見たうえで「いま流してよい人」だけを返す。
 *    独自に数えると、**止めるべき人へ送る**事故になる。
 */
async function readPhaseDue(campaignId) {
  const res = await callAdminMarketing({ action: 'sequence', campaignId });
  if (res.statusCode !== 200 || !res.body || !res.body.next) return null; // fail closed
  const step = Number(res.body.next.step);
  const recordIds = Array.isArray(res.body.next.recordIds) ? res.body.next.recordIds.map(String) : [];
  return {
    campaignId,
    step: Number.isFinite(step) ? step : null,
    recordIds,
    due: recordIds.length,
    truncated: res.body.next.truncated === true,
    summary: res.body.summary || null,
    nextScheduledAt: res.body.nextScheduledAt || null,
  };
}

/**
 * **両フェーズ**の期日を見て、次に積むものを 1 つ決める。
 *
 * ⚠️ 体験中フェーズを先に見る。期限が切れる直前の人には、
 *    終了後の案内より先に体験中の案内を届けたい。
 * ⚠️ どちらかが**読めなければ null**（fail closed）。片方だけで判断すると、
 *    もう片方の期日を取りこぼしたまま「やることなし」と誤認する。
 */
async function readNextDueStep() {
  const phases = [];
  for (const p of JOURNEY_PHASES) {
    // eslint-disable-next-line no-await-in-loop
    const r = await readPhaseDue(p.campaignId).catch(() => null);
    if (!r) return null;                       // 読めなければ fail closed（従来どおり）
    phases.push(r);
    /**
     * ⚠️ **結論が変わらない読みは飛ばす。** 採用するのは「最初に due があるフェーズ」なので、
     *    体験中フェーズに due があるなら終了後フェーズを読んでも選ぶものは変わらない。
     *    `action=sequence` は 1 フェーズ 19〜21 秒（2026-08-21 実測）かかり、
     *    毎 tick 両方読むだけで約 41 秒を消費していた。
     * ⚠️ due が無いフェーズのときは**必ず次を読む**（取りこぼさない）。
     */
    if (!needsMorePhases(r)) break;
  }
  const pick = phases.find((r) => r.step && r.due > 0) || phases[0];
  const nextAt = phases
    .map((r) => r.nextScheduledAt).filter(Boolean)
    .sort()[0] || null;
  /**
   * ⚠️ **全フェーズを読んだかどうかを持ち回る。** 集計の同期（`buildJourneyTotals`）は
   *    終了後フェーズの `summary` が要るので、省略した tick では**同期しない**
   *    （`buildJourneyTotals` は欠けていれば `ok:false` を返し、**0 件へ倒れない**）。
   */
  return {
    ...pick, phases, phasesComplete: phases.length === JOURNEY_PHASES.length,
    nextScheduledAt: pick.nextScheduledAt || nextAt,
  };
}

/** 同期 dispatcher を**同じプロセス内で**呼ぶ（read-only の再確認に使う） */
async function callDispatch(body) {
  const secret = resolveDispatchSecret(process.env);
  if (!secret) return { statusCode: 503, body: { error: 'dispatch secret 未設定' } };
  const res = await dispatchHandler({
    httpMethod: 'POST',
    headers: { 'x-admin-secret': secret },
    body: JSON.stringify(body),
  });
  let parsed = {};
  try { parsed = JSON.parse(res.body || '{}'); } catch { parsed = {}; }
  return { statusCode: res.statusCode, body: parsed };
}

/**
 * dry-run から「いま送る人数」を取り出す判定は
 * **`autoDispatchPlan.js` が単一源**（送信起動は展開の運転手と自動 dispatcher の 2 か所にあり、
 * 片方だけ直すと判断がズレるため）。ここは既存の import 経路を保つための再エクスポート。
 */
export { readWillSend };

/**
 * `startDispatch` の skip 理由のうち、**異常ではない**もの。
 *
 * ⚠️ allow-list である（deny-list にしない）。知らない理由が増えたら
 *    **異常側**に倒れるので、fail closed が既定になる。
 */
export const BENIGN_DISPATCH_SKIP = Object.freeze(['will_send_zero']);

/**
 * `willSend === 0` を**正当**と言ってよい ScheduledEmails の Status。
 *
 * ⚠️ **`SENT` だけ**。既存契約で Status を書くのは 2 か所しかない:
 *    - `marketing-campaign-dispatch.js`: `Status: summary.failed > 0 ? 'FAILED' : 'SENT'`
 *      ＝ **`SENT` は「失敗 0 で送り切った」**、`FAILED` は失敗が残っている
 *    - `admin-marketing.js` の取消: `CANCELLED`
 *    `PENDING` は送信待ち（`loadJobs` もそう扱う）。
 *    `FAILED` / `CANCELLED` を「正常に解決した」と読める根拠は**どこにも無い**ので、
 *    `willSend === 0` の正当な理由（全員が既送信）には**入れない**。
 *    知らない Status も同じく異常側（**分からないものを正当にしない**）。
 */
export const DISPATCH_SETTLED_STATUS = Object.freeze(['SENT']);

/** `classifyDispatchStart` に渡された形が壊れている（`dry_run_shape_unknown` と同じ言い方） */
export const DISPATCH_OUTCOME_SHAPE_UNKNOWN = 'dispatch_outcome_shape_unknown';

/**
 * 「1 件も起動しなかった」を**正当な 0 と異常な 0 に分ける**（純粋）。
 *
 * ── なぜ要るか（2026-08-18 の auto-stop）────────────────────────
 * 旧実装は `ok: started > 0` だけを見ていた。ところが `startDispatch` は
 * **`willSend === 0` のジョブを意図的に起動しない**（その場の注記どおり
 * 「0 名は異常ではない。全員が既送信・配信停止・バウンス等」）。
 * その結果、**送るべき人が正当にゼロ**の回が `started === 0` になり、
 * 呼び出し側が `dispatch_failed` として自動停止していた。
 * 本番実測でも PENDING 0 / 全ジョブ SENT / failed 0 / 重複 0 で、
 * **送信は成功しているのに展開だけが止まった**。
 *
 * ── 判定の中心は `failures === 0`（**起動件数ではない**）──────────
 * ⚠️ `started > 0` を成功条件に混ぜてはいけない。混ぜると
 *    「3 件起動できたが 1 件は `http_500`」が成功になり、**異常が起動件数で隠れる**。
 *    正当な `will_send_zero` が混ざるのは構わないが、異常理由が 1 件でもあれば止める。
 * ⚠️ 渡された形が壊れているときも**異常側**（`nothingToStart` にしない）。
 *
 * @param {{started: number, skipped: Array<{reason: string}>}} input
 * @returns {{ok: boolean, started: number, failures: number,
 *            failureReasons: string[], nothingToStart: boolean}}
 */
export function classifyDispatchStart(input) {
  const invalid = () => ({
    ok: false,
    started: 0,
    failures: 1,
    failureReasons: [DISPATCH_OUTCOME_SHAPE_UNKNOWN],
    nothingToStart: false,
  });
  // ⚠️ 既定値で埋めない。**未指定＝正当な 0** にしてしまうと fail open になる
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid();
  const n = Number(input.started);
  if (!Number.isFinite(n) || n < 0) return invalid();
  if (!Array.isArray(input.skipped)) return invalid();

  const benign = new Set(BENIGN_DISPATCH_SKIP);
  const failures = input.skipped.filter((s) => !benign.has(String((s && s.reason) || '')));
  return {
    // **異常が 1 件でもあれば false**（起動できた件数で隠さない）
    ok: failures.length === 0,
    started: n,
    failures: failures.length,
    failureReasons: [...new Set(failures.map((f) => String((f && f.reason) || 'unknown')))],
    /** 起動すべきものが**正当に**無かった（異常ではない） */
    nothingToStart: n === 0 && failures.length === 0,
  };
}

/**
 * 送信を起動する。**起動直前に必ず read-only の dry-run を通す。**
 *
 * Background は `expectedWillSend` が無ければ 202 を返して**何も送らない**（安全策）。
 * その安全策は外さず、こちら側が「いま何人へ送るのか」を**そのつど数えて**渡す。
 *
 * ⚠️ **202 は「送れた」ではない。** Background は結果を返せないので、
 *    送信の事実は台帳（ScheduledEmails / CampaignDeliveries）でしか確かめられない。
 *    起動時の送信済み件数を控えておき、次の tick で**台帳が進んだか**を見る。
 */
async function startDispatch({ jobIds, byId }) {
  const secret = process.env.MARKETING_DISPATCH_SECRET
    || process.env.MARKETING_ADMIN_SECRET || process.env.PREMIUM_PLUS_ADMIN_SECRET;
  const site = String(process.env.URL || process.env.DEPLOY_URL || '').replace(/\/$/, '');
  if (!secret || !site) {
    // 設定不備は**異常**（`nothingToStart` にしない）
    return {
      ok: false, error: 'dispatch_not_configured', started: 0,
      failures: 1, failureReasons: ['dispatch_not_configured'],
      nothingToStart: false, requested: (jobIds || []).length, skipped: [], watch: {},
    };
  }

  let started = 0;
  const skipped = [];
  const watch = {};
  for (const jobId of jobIds) {
    // ① 起動直前の read-only 再確認（**ここが expectedWillSend の出どころ**）
    // eslint-disable-next-line no-await-in-loop
    const dry = await callDispatch({ dryRun: true, jobId }).catch(() => null);
    if (!dry || dry.statusCode !== 200) {
      skipped.push({ jobId, reason: 'dry_run_failed', status: dry ? dry.statusCode : null });
      continue; // 分からないまま起動しない
    }
    const w = readWillSend(dry.body, jobId);
    if (!w.ok) { skipped.push({ jobId, reason: w.reason }); continue; }
    if (w.willSend === 0) {
      // 0 名は異常ではない（全員が既送信・配信停止・バウンス等）。**理由ごと記録して起動しない**
      // ⚠️ ただし**正当な 0 と言えるのは台帳でその通が終わっているときだけ**。
      //    まだ PENDING なら起動しない限り永久に終わらない（queue が溜まる）ので異常側へ。
      //    台帳で見えないジョブも異常側（**分からないものを正当にしない**）。
      //    正当と言えるのは **`SENT`（失敗 0 で送り切った）** のときだけ。
      //    `PENDING` は送信待ち、`FAILED` / `CANCELLED` / 未知の Status を
      //    「正常に解決した」と読める根拠は既存契約に無い（`DISPATCH_SETTLED_STATUS` 参照）。
      const job = byId && byId.get ? byId.get(jobId) : null;
      const settled = !!job
        && DISPATCH_SETTLED_STATUS.includes(String(job.status || '').trim().toUpperCase());
      skipped.push({
        jobId,
        reason: settled ? 'will_send_zero' : 'will_send_zero_unfinished',
        skipByReason: w.skipByReason,
        alreadySent: w.alreadySent,
      });
      continue;
    }
    // ② 起動（202 即返し）。送信済み件数を控えて、次 tick で台帳の進みを見る
    const before = byId && byId.get ? Number((byId.get(jobId) || {}).sentCount) || 0 : 0;
    try {
      // eslint-disable-next-line no-await-in-loop
      const res = await fetch(`${site}/.netlify/functions/marketing-campaign-dispatch-background`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret },
        body: JSON.stringify({ jobId, expectedWillSend: w.willSend }),
      });
      if (res.status === 202 || res.ok) {
        started += 1;
        watch[jobId] = before;
      } else {
        skipped.push({ jobId, reason: `http_${res.status}` });
      }
    } catch {
      skipped.push({ jobId, reason: 'start_failed' }); // 次 tick が同じ判断で拾う
    }
  }
  // ⚠️ `started > 0` だけで成否を決めない（正当な 0 と異常な 0 は別物）
  return { ...classifyDispatchStart({ started, skipped }), requested: jobIds.length, skipped, watch };
}

/**
 * 前回起動したジョブで**台帳が進んだか**を見る。
 * 進んでいなければ「送信済み」とは扱わず、事実として `stalled` を返す
 *（次 tick は同じ経路をもう一度 dry-run から通す）。
 */
export function checkDispatchProgress({ watch, byId }) {
  const stalled = [];
  const advanced = [];
  for (const [jobId, before] of Object.entries(watch || {})) {
    const job = byId && byId.get ? byId.get(jobId) : null;
    if (!job) continue;                       // 見えない = 判断しない
    const now = Number(job.sentCount) || 0;
    if (now > Number(before)) advanced.push({ jobId, sent: now });
    else if (job.status === 'PENDING') stalled.push({ jobId, sentBefore: Number(before) || 0 });
  }
  return { stalled, advanced };
}

/**
 * 1 tick。**テストからはここを呼ぶ**（I/O は依存注入で差し替えられる）。
 */
/** 緊急停止中の結果（副作用なし） */
function killedResult() {
  return {
    ok: true,
    action: TICK_ACTION.SKIP,
    reason: ROLLOUT_BLOCK.KILLED,
    campaignId: ROLLOUT_CAMPAIGN_ID,
    sideEffects: 'none',
    notice: '緊急停止中です。付与・キュー登録・送信起動をすべて行いません'
      + '（起動済みの送信は走り切ることがあります）。',
  };
}

/**
 * 緊急停止中なら、tick 鍵を取る前に終わる（読み取り 1 回だけ）。
 *
 * 停止中も 5 分ごとに鍵の取得・解放を繰り返し、Upstash の課金だけが増えていた（2026-12-21）。
 * 停止が確認できないとき（読めない・停止していない）は `null` を返し、従来どおり鍵を取って進む。
 */
export async function peekKilledRollout({ env = process.env } = {}) {
  if (!isRolloutEnabled(env)) return null;
  try {
    const loaded = await createRolloutStore({ cmd: makeRedisCmd(env) }).load(STATE_KEY);
    return normalizeRolloutState(loaded.state).killed === true ? killedResult() : null;
  } catch {
    return null;
  }
}

export async function runRolloutTick({ env = process.env, now = Date.now(), dryRun = false } = {}) {
  // ── ゲート（既定は全部閉じている）──────────────────────────
  if (!isRolloutEnabled(env)) {
    return { ok: false, abort: 'rollout_disabled', sideEffects: 'none' };
  }
  let redisCmd;
  try { redisCmd = makeRedisCmd(env); } catch { redisCmd = null; }
  if (!redisCmd) return { ok: false, abort: 'redis_not_configured', sideEffects: 'none' };

  const store = createRolloutStore({ cmd: redisCmd });
  let loaded;
  try {
    loaded = await store.load(STATE_KEY);
  } catch (e) {
    // ⚠️ 状態が読めないなら**何もしない**（止まっているつもりで動くのが一番危ない）
    const code = e instanceof RolloutStoreError ? e.code : 'unreachable';
    log({ ok: false, abort: 'state_unreadable', code });
    return { ok: false, abort: 'state_unreadable', code, sideEffects: 'none' };
  }
  const state = normalizeRolloutState(loaded.state);

  // ── 緊急停止（**読み込んだ直後に見る**）────────────────────────
  //    ⚠️ 事実の収集より前に返す。ここから先は集計の書き込み（Redis）や
  //       送信の起動が混ざるので、`killed` のときは**何も書かずに戻る**。
  //    ⚠️ 既に起動済みの Background 送信は取り消せない（走り切る）。
  //       送信経路そのものを閉じる最終手段は
  //       `MARKETING_CAMPAIGN_DISPATCH_ENABLED` を外して redeploy すること。
  if (state.killed === true) {
    const killed = killedResult();
    log(killed);
    return killed;
  }

  // ⚠️ **一時停止でも tick は止めない。** 止めるのは新規付与だけで、
  //    積み残しの queue 登録・送信は進める（`planRolloutTick` が付与を断る）。
  //    2026-08-18: ここで早期に抜けていたため、自動停止したときに
  //    **queue 済み 197 通が送信されないまま滞留**した。

  /**
   * ── 読む前に、読む価値があるかを確かめる ──────────────────────
   *
   * ⚠️ 2026-08-27 まで、ここから下の事実収集（付与計画・ジョブ照会・進行読み）は
   *    **結論が SKIP になる tick でも無条件に**走っていた。2 分間隔 = 月 21,600 tick で
   *    1 tick あたり数百リクエストなので、空振りだけで Airtable の月間上限
   *    （100,000 回）を 80 倍超過した（実測 8,372,540 回）。
   *
   * ⚠️ ここで**ゲートを緩めない**。決めるのは「読まない」だけで、
   *    実行してよいかの判定は従来どおり `tickRollout` と各 Function が持つ。
   * ⚠️ 読まなかった事実は **null のまま**運ぶ（0 として渡さない）。
   *    `tickRollout` は数えられない事実で付与も送信もしない。
   */
  const readPlan = planTickReads({ state, env, nowMs: now });
  /** この tick で実際に起こした Airtable 読み取り（ログで効き目を見る） */
  const reads = [];
  if (readPlan.skip) {
    const body = {
      ok: true,
      action: TICK_ACTION.SKIP,
      reason: readPlan.skip.reason,
      campaignId: ROLLOUT_CAMPAIGN_ID,
      airtableReads: [],
      blocked: describeBlocked(env),
      sideEffects: 'none',
      notice: '工程が開いていないため、Airtable を 1 回も読まずに終了しました。',
    };
    log(body);
    return body;
  }

  // ── 事実を数える（**必要になった順に**読む）─────────────────
  const grantGates = readAutoGrantGates(armEnvForTick(env, state, now), now);
  /**
   * ⚠️ **観測窓は展開状態（`batchSize` / 今日の残り枠）に必ず合わせる。**
   *    ここを既定値のままにすると、`batchSize=500` を設定しても付与側の既定
   *    （100 名）でしか候補を見ず、`remainingCandidates` が 100 になり、
   *    **エラーを出さずに** allowance が 100 へ縮む（2026-08-17 の事故）。
   *    窓が 0（今日の残り枠なし・停止中など）のときは既定のまま読むだけ
   *    （どのみち `planRolloutTick` が配らせない）。
   *
   * ⚠️ `perCallMax` は**付与 1 回で実際に扱える上限**（`GRANT_OPERATION_MAX`
   *    = `min(HARD_MAX_BATCH_SIZE 500, MAX_GRANT_RECORDS 200)` = **200**）。
   *    どちらも既存仕様で、**低い方が勝つ**。`batchSize` にこれを超える値
   *    （500 / 1000 など）を設定しても**断らない**。1 回あたりをこの単位で刻み、
   *    残りは次の tick が続きを拾う（`dayGrantedCount` が積み上がるので
   *    `dailyLimit` の意味は変わらない）。
   *    ⚠️ **既定値 100 へ落とすことはしない**（それが 2026-08-17 午前の事故）。
   *    ⚠️ 200 を超えて依頼すると `buildComebackPlan` が計画を作らず
   *       `too_many_records:N>200` で 0 件になる（2026-08-17 午後の事故）。
   */
  const observationWindow = resolveObservationWindow(state, now, {
    perCallMax: GRANT_OPERATION_MAX,
  });

  /**
   * ① 送信待ちジョブ（**軽い照会**）。①送信起動の判断はこれだけで決まる。
   *    見張り中のジョブは名指しで渡す（PENDING を抜けたものを拾うため）。
   */
  /**
   * ⚠️ **読めなかった理由を握り潰さない**（2026-09-08 の調査で判明）。
   *    ここが null になると `tickRollout` は `facts_unreadable` で SKIP し、
   *    送信待ちジョブがあっても**起動しない**。旧実装は `.catch(() => null)` で
   *    理由を捨てていたため、外からは「静かに何もしていない」としか見えず、
   *    本番で 5 日間 PENDING のまま残ったジョブの原因を特定できなかった。
   */
  let jobsFailure = null;
  const jobs = await loadJobs({ watchJobIds: state.pendingJobIds }).catch((e) => {
    jobsFailure = String((e && e.message) || 'unknown');
    return null;
  });
  if (!jobs) log({ ok: false, warn: 'jobs_unreadable', reason: jobsFailure || 'jobs_brief_unavailable' });
  reads.push(TICK_READ.JOBS);

  /** まだ queue していない付与の数（**運転手のローカル状態**が正。Airtable を読まない） */
  const pendingHandoffs = countPendingHandoffs(state);

  /**
   * ② 付与計画（候補走査・関所走査・配信台帳・blacklist）。**重い。**
   *    送信待ちが居る tick / 引き継ぎが残っている tick では、これを読んでも
   *    `tickRollout` の結論は変わらない（①②で先に返る）ので**読まない**。
   */
  const wantGrantPlan = needsGrantPlan({
    pendingJobs: jobs ? jobs.count : null,
    pendingHandoffs,
    gates: readPlan.gates,
    state,
    nowMs: now,
  });
  const planLoad = wantGrantPlan
    ? await loadAndPlanLightTrial({
      env,
      nowMs: now,
      gates: grantGates,
      batchSizeOverride: observationWindow > 0 ? observationWindow : null,
    }).catch(() => null)
    : null;
  if (wantGrantPlan) {
    reads.push(TICK_READ.GRANT_PLAN);
    // 「今日はもう配れない」tick で救済の読みを間引くための基準時刻
    state.grantPlanReadAtMs = now;
  }

  /**
   * ③ Step2〜24 の期日は**既存の単一源**（`action=sequence`）に聞く。**最重量**
   *    （1 フェーズ 19〜21 秒 = 約 100 リクエスト・最大 2 フェーズ）。
   *    単一源が返した `nextScheduledAt` より前は、読んでも「まだ誰も期日ではない」
   *    としか返らないので据え置く（上限 `SEQUENCE_MAX_STALE_MS`）。
   */
  const wantSequence = needsSequenceRead({
    pendingJobs: jobs ? jobs.count : null,
    pendingHandoffs,
    // 送信待ちが居る tick はここへ来ない（`needsSequenceRead` が先に false を返す）
    pendingQueue: planLoad?.planned?.barrier?.outstanding ?? null,
    gates: readPlan.gates,
    state,
    nowMs: now,
  });
  const due = wantSequence ? await readNextDueStep().catch(() => null) : null;
  if (wantSequence) reads.push(TICK_READ.SEQUENCE);
  /** 進行読みを次にいつ再開するか（読んだ tick でだけ更新する） */
  const sequenceDefer = wantSequence ? resolveSequenceDefer({ due, nowMs: now }) : null;
  if (sequenceDefer) {
    state.nextDueAtMs = sequenceDefer.nextDueAtMs;
    state.sequenceReadAtMs = sequenceDefer.sequenceReadAtMs;
  }

  const facts = deriveFacts({
    barrier: planLoad?.planned?.barrier || null,
    moreAvailable: planLoad?.fetch ? planLoad.fetch.moreAvailable : null,
    pendingJobs: jobs ? jobs.count : null,
    // ⚠️ 残数は**実際に配れる候補の数**で数える。`cohort.inCohort` は
    //    「読んだ Airtable の行数」なので、除外された人まで数えてしまう。
    candidatesObserved: planLoad?.planned?.counts?.candidates ?? null,
    cohortObserved: planLoad?.planned?.cohort?.inCohort ?? null,
    followUpStep: due ? due.step : null,
    followUpDue: due ? due.due : null,
  });
  facts.pendingHandoffs = pendingHandoffs;

  // ── 終わったジョブの実績を集計へ写す（画面のためだけ・正本は台帳）──
  //    決断より前にやる。ここを後回しにすると「送ったのに 0 通」と見える時間が伸びる。
  const settledJobs = jobs
    ? collectFinishedJobs({ pendingJobIds: state.pendingJobIds, byId: jobs.byId, jobSteps: state.jobSteps })
    : { finished: [], stillRunning: state.pendingJobIds, sent: 0, failed: 0, byStep: {} };

  // ⚠️ **202 は送信成功ではない。** 前回起動したジョブで台帳が進んだかを確かめる。
  const progress = jobs
    ? checkDispatchProgress({ watch: state.dispatchWatch, byId: jobs.byId })
    : { stalled: [], advanced: [] };

  // ── 何をするか決める ──────────────────────────────────────
  const decision = tickRollout({
    state, nowMs: now, envEnabled: isArmedByState(state, now), facts, env,
  });
  const stageGates = readStageGates(env);
  const view = {
    ...describeTick({ ...decision, gates: stageGates }), facts, campaignId: ROLLOUT_CAMPAIGN_ID,
    /** この tick で実際に読んだもの（効き目をログで数えられるように） */
    airtableReads: reads,
    /** 状態だけで分かる停止理由（「なぜ静かなのか」を読めるように） */
    cheapBlock: describeCheapBlock({ state, nowMs: now }),
    settled: { jobs: settledJobs.finished.length, sent: settledJobs.sent, failed: settledJobs.failed },
    /** 起動したのに台帳が進んでいないジョブ（送信済みとは扱わない） */
    dispatchStalled: progress.stalled.map((x) => x.jobId),
    nextDue: due ? {
      campaignId: due.campaignId,
      step: due.step,
      touch: toTouch(due.campaignId, due.step),
      recipients: due.due,
      at: due.nextScheduledAt,
      maxTouches: MAX_TOUCHES,
    } : null,
    blocked: describeBlocked(env),
  };

  if (dryRun) {
    return { ok: true, mode: 'dry-run', sideEffects: 'none', ...view, state };
  }

  const metrics = createRolloutMetrics({ cmd: redisCmd });
  // 集計は**画面のためだけ**。ここが失敗しても運用は止めない（正本は台帳）
  const bumpTotals = async (delta) => {
    try { await metrics.bumpTotals({ campaignId: STATE_KEY, delta, nowMs: now }); } catch { /* 表示だけ */ }
  };
  const bumpSteps = async (delta) => {
    try { await metrics.bumpSteps({ campaignId: STATE_KEY, delta, nowMs: now }); } catch { /* 表示だけ */ }
  };
  /**
   * CAS で書き戻す。競合したら**書かない**（次 tick が読み直して続きから進む）。
   *
   * ⚠️ **1 tick で 2 回保存することがある**（settle の先行永続化 → 行動後の書き戻し）。
   *    保存に成功したら手元の `version` / 存在フラグを**必ず進める**。進めないと
   *    2 回目が必ず CAS 競合で落ち、「片付けたのに保存されない」状態に逆戻りする。
   */
  let persistedExists = loaded.exists;
  const saveState = async (next) => {
    try {
      const res = await store.save({
        campaignId: STATE_KEY, state: next,
        expectedVersion: persistedExists ? state.version : null,
      });
      if (res && res.state && Number.isFinite(Number(res.state.version))) {
        state.version = Number(res.state.version);
      }
      persistedExists = true;
      return true;
    } catch (e) {
      log({ ok: false, stage: 'state_write', code: (e && e.code) || 'unknown' });
      return false;
    }
  };
  /**
   * 行動した tick の書き戻し。**進行読みの据え置きを必ず解く。**
   *
   * Step1 を積めば、その人たちの Step2 の期日が新しく生まれる。送信を起動しても同じ。
   * 据え置いたままだと「積んだのに次が来ない」時間が最大 `SEQUENCE_MAX_STALE_MS` 伸びる。
   * 据え置きを**張る**のは、進行読みを実際にした tick だけ（`resolveSequenceDefer`）。
   */
  const saveStateAfterAction = (next) => saveState(clearSequenceDefer(next));

  // ── 進行の内訳を集計へ同期する（**画面が正本を読まなくて済むように**）──
  //    `action=sequence` は既に受信対象だけを名指しで読んでいる。
  //    その結果をここで写しておけば、管理画面は Redis の 2 GET で開ける。
  //    ⚠️ 人を二重に数えないよう、まとめ方は `journeyTotals.js` が単一源。
  if (due && Array.isArray(due.phases) && due.phasesComplete !== true) {
    /**
     * ⚠️ フェーズ読みを省略した tick（体験中に due があるとき）は**集計を同期しない**。
     *    ここで欠けたまま作ると人数が壊れる。`buildJourneyTotals` も
     *    終了後フェーズが無ければ `ok:false`（**0 件へ倒れない**）。
     *    集計は据え置き（前回値のまま）＝画面は `metricsUpdatedAt` で古さが分かる。
     *    ⚠️ **送信判断には影響しない**（対象の選定は単一源の `next` のまま）。
     */
    log({ ok: true, warn: 'journey_totals_skipped', reason: 'phase_read_skipped', sideEffects: 'none' });
  } else if (due && Array.isArray(due.phases)) {
    const active = due.phases.find((p) => p.campaignId === ROLLOUT_CAMPAIGN_ID);
    const post = due.phases.find((p) => p.campaignId === POST_EXPIRY_CAMPAIGN_ID);
    const built = buildJourneyTotals({
      active: active ? active.summary : null,
      postExpiry: post ? post.summary : null,
    });
    if (built.ok) {
      try {
        // ⚠️ **人数だけ**を同期する（Step 別の実績は積み上げたまま残す）
        await metrics.reconcileTotals({
          campaignId: STATE_KEY,
          totals: toMetricsTotals({ totals: built.totals, granted: state.totalGranted }),
          nowMs: now,
        });
      } catch { /* 表示だけ。運用は止めない */ }
    } else {
      log({ ok: false, warn: 'journey_totals_unavailable', reason: built.reason });
    }
  }

  /**
   * ── 終わったジョブの片付けは、**決断より前に永続化する**（2026-09-08 の恒久修正）──
   *
   * ## 何が起きていたか（本番実測）
   *
   * `queue:unverified` が付いたまま残った **PENDING** ジョブがあると、
   * 送信起動の直前 dry-run が `willSend 0` を返す。ジョブは `SENT` ではないので
   * `will_send_zero_unfinished` = **異常側**に分類され、運転手は
   * auto-stop 経路（`dispatch_failed`）へ入って**状態を保存せずに return** していた。
   *
   * 片付け（`pendingJobIds` から外す / `jobSteps` を消す）はメモリ上だけで消え、
   * 次の tick が**同じ完了ジョブをもう一度 settle して `bumpSteps` を呼ぶ**。
   * これが 5 分ごとに繰り返され、step4 の `sent` が
   * **68,168 → 70,918（実測 5 時間）**まで膨れ上がった（実送信は 862 通）。
   *
   * ## 直した形（順序が本体）
   *
   *   ① メモリ上の状態を整える（追跡リスト・対応表・監視）
   *   ② **保存する**（ここで失敗したら数えない）
   *   ③ 保存できたときだけ **1 回だけ** `bumpSteps` する
   *
   * ⚠️ **保存 → 計上**の順序を入れ替えないこと。逆にすると、保存に失敗した回の
   *    計上だけが残り、次の tick が同じジョブをまた数える（＝ 二重計上の再発）。
   * ⚠️ 集計は**画面のためだけ**（正本は台帳）。保存できた回に数え損ねる方が、
   *    実態の何十倍にも膨らむより安全。
   * ⚠️ ここは**送信の判断に一切触れない**。`queue:unverified` の印を外したり、
   *    停止中の展開を動かしたりはしない（印を外すのは `campaignJobPromote` だけ）。
   */
  const pendingJobIdsChanged = Boolean(jobs)
    && (state.pendingJobIds.length !== settledJobs.stillRunning.length
      || state.pendingJobIds.some((id, i) => id !== settledJobs.stillRunning[i]));
  if (jobs) {
    // ① 追跡から外す（`collectFinishedJobs` は見えないジョブを `stillRunning` に残す）
    state.pendingJobIds = settledJobs.stillRunning;
    for (const j of settledJobs.finished) {
      delete state.jobSteps[j.jobId];
      delete state.dispatchWatch[j.jobId];
    }
  }
  // 進んだジョブは監視から外す。**進んでいないものは残す**（次 tick で再評価する）
  for (const a of progress.advanced) delete state.dispatchWatch[a.jobId];
  if (progress.stalled.length > 0) {
    log({ ok: false, warn: 'dispatch_no_progress', jobIds: progress.stalled.map((x) => x.jobId) });
  }

  // ② 片付けが変わったなら、**この時点で**保存する（以降どの経路で return しても失われない）
  const settleChanged = Boolean(jobs)
    && (settledJobs.finished.length > 0 || pendingJobIdsChanged || progress.advanced.length > 0);
  let settlePersisted = false;
  if (settleChanged) {
    settlePersisted = await saveState({ ...state });
    if (!settlePersisted) {
      // 保存できない回は**数えない**。次の tick が同じジョブを片付け直して数える
      log({
        ok: false, warn: 'settle_not_persisted',
        settled: settledJobs.finished.length, pendingJobIds: state.pendingJobIds.length,
      });
    }
  }

  // ③ 実績の写しは**保存できたときだけ・1 回だけ**（失敗しても運用は止めない）
  if (settledJobs.finished.length > 0) {
    if (settlePersisted && Object.keys(settledJobs.byStep).length > 0) {
      await bumpSteps(settledJobs.byStep);
    }
    log({
      settled: settledJobs.finished.length, sent: settledJobs.sent, failed: settledJobs.failed,
      counted: settlePersisted,
    });
  }

  // ── 終端に入る（配る相手が居なくなった）────────────────────────
  //    ⚠️ 候補 0 だけでは終わらせない。関所・queue 待ち・送信待ち・期日待ちが
  //       全部片付いていること（`isRolloutComplete`）を確かめてから入る。
  //    ⚠️ 入れなければ「終わった」と報告しない（次の tick が改めて入れる）。
  const finished = isRolloutComplete({ facts });
  if (finished.done && state.stage !== 'completed') {
    const done = await completeWithRetry({
      store, campaignId: STATE_KEY, nowMs: now, note: 'completed: cohort exhausted',
    });
    const body = {
      ok: done.ok, ...view,
      action: TICK_ACTION.SKIP,
      completed: done.ok,
      abort: done.ok ? null : (done.code || PAUSE_CONFLICT),
      sideEffects: done.ok && done.alreadyCompleted !== true ? 'state_only' : 'none',
      notice: done.ok
        ? '**展開が完了しました**（配る相手がもういません）。以後の tick は何もしません。'
        : '完了の記録が競合しました。まだ完了とは扱いません（次の tick でやり直します）。',
    };
    log(body);
    return body;
  }

  // ⚠️ 実績の写しは**進めない tick でも行う**。
  //    送信を起動した次の tick は普通「今日はもう配った」で skip する。
  //    ここで先に return すると、送ったのに画面が 0 通のまま何日も残る。
  if (decision.action === TICK_ACTION.SKIP) {
    // 片付けは②で保存済み。ここで見るのは**保存し損ねた変化**だけ（もう一度だけ試す）
    const settleRetry = settleChanged && !settlePersisted;
    /**
     * ⚠️ 読みの据え置き（`nextDueAtMs` / `grantPlanReadAtMs`）は
     *    **書き戻さないと意味が無い**。書かずに戻ると次の tick が同じ重い読みを
     *    やり直し、間隔ぶんだけ同じ請求を払い続けることになる。
     */
    const marked = Boolean(sequenceDefer) || wantGrantPlan;
    if (settleRetry || marked) await saveState({ ...state });
    const sideEffects = settlePersisted || settleRetry ? 'state_only' : (marked ? 'state_only' : 'none');
    log({ ...view, sideEffects });
    return { ok: true, ...view, sideEffects };
  }

  // ⚠️ 判定に使った env と、**実際に実行する env（process.env）**が食い違わないか確かめる。
  //    Function を跨ぐと dispatcher / admin は `process.env` を読むので、
  //    渡された env だけで判断すると「開いているつもりで閉じている」ことが起きる。
  const runtimeBlocked = (stage) => !canRunStage(process.env, stage);

  // ── ① 送信起動（積んだメールを出す。**起動直前に dry-run で人数を確定**）──
  if (decision.action === TICK_ACTION.DISPATCH) {
    if (runtimeBlocked(ROLLOUT_STAGE_GATE.DISPATCH)) {
      return { ok: false, ...view, abort: 'gate_closed_dispatch', sideEffects: 'none' };
    }
    const jobIds = (jobs && jobs.jobIds.length ? jobs.jobIds : state.pendingJobIds) || [];
    if (jobIds.length === 0) {
      return { ok: false, ...view, abort: 'no_job_ids', sideEffects: 'none' };
    }
    const res = await startDispatch({ jobIds, byId: jobs ? jobs.byId : null });
    // ⚠️ 止めるのは**異常な 0 のときだけ**。「送るべき人が正当にゼロ」で止めない
    //    （`classifyDispatchStart` が両者を分ける）。次 tick で台帳が SENT を示せば
    //    `collectFinishedJobs` が `pendingJobIds` から外し、展開は先へ進む。
    if (res && res.ok === false) {
      // ⚠️ **起動できるはずのものを 1 件も起動できないのは異常**。放置すると queue だけ溜まり続ける
      const paused = await pauseWithRetry({
        store, campaignId: STATE_KEY, nowMs: now,
        note: 'auto-stop: dispatch_failed', reason: 'dispatch_failed',
      });
      const body = {
        ok: false, ...view, abort: 'dispatch_failed',
        autoStopped: paused.ok, pause: describePauseResult(paused),
        dispatch: res, sideEffects: 'none',
        notice: '送信を起動できなかったため**新規付与を止めました**（人が直すまで再開しません）。',
      };
      log(body);
      return body;
    }
    // 起動したジョブだけ「送信済み件数の起点」を控える（次 tick で進みを見る）
    await saveStateAfterAction({ ...state, dispatchWatch: { ...state.dispatchWatch, ...(res.watch || {}) } });
    // ⚠️ 送った件数は**ここでは分からない**（Background は結果を返せない）。台帳が正本。
    log({
      ...view, started: res.started, requested: res.requested,
      skipped: res.skipped, sideEffects: res.started > 0 ? 'dispatch_started' : 'none',
    });
    return {
      ok: res.ok, ...view, dispatch: res,
      sideEffects: res.started > 0 ? 'dispatch_started' : 'none',
      notice: '起動しただけです。**送信できたかは台帳（ScheduledEmails / CampaignDeliveries）で確認します**。',
    };
  }

  // ── ② Step1 を積む（付与の引き継ぎ）──────────────────────────
  if (decision.action === TICK_ACTION.QUEUE) {
    if (runtimeBlocked(ROLLOUT_STAGE_GATE.QUEUE)) {
      return { ok: false, ...view, abort: 'gate_closed_queue', sideEffects: 'none' };
    }
    const opIds = Array.isArray(state.pendingHandoffOps) && state.pendingHandoffOps.length > 0
      ? state.pendingHandoffOps
      : (state.pendingHandoffOp ? [state.pendingHandoffOp] : []);
    const opId = opIds[0] || null;
    // ⚠️ 引き継ぎの記録が無いことは起こりうる（cron が付与の直後に落ちた / 人が手で付与した）。
    //    ここで諦めると、**権利はあるのに案内が一生届かない人**が残る。
    //    その場合は既存の進行判定（`action=sequence`）が「Step1 が期日」と言う人だけを積む。
    //    判定はあくまで単一源に任せるので、止めるべき人へ送ることはない。
    if (!opId) {
      // ⚠️ 救済で積んでよいのは**体験中フェーズの 1 通目**だけ。
      //    終了後フェーズの期日をここで積むと、付与の引き継ぎとは別の相手になる。
      if (!due || due.campaignId !== ROLLOUT_CAMPAIGN_ID
        || due.step !== STEP1 || due.recordIds.length === 0) {
        log({ ...view, skipped: 'no_handoff', sideEffects: 'none' });
        return { ok: false, ...view, abort: 'no_handoff', sideEffects: 'none' };
      }
      // ⚠️ 救済も **1 tick 1 ジョブぶん**（残りは次の tick が単一源から取り直す）
      const rescueBound = describeQueueBatch({
        recordIds: due.recordIds,
        truncated: due.truncated,
        totalDue: due.summary && due.summary.dueByStep ? due.summary.dueByStep[due.step] : null,
      });
      const rescue = await queueStep({
        campaignId: ROLLOUT_CAMPAIGN_ID, step: STEP1, recordIds: rescueBound.take,
      });
      if (!rescue.ok) {
        log({ ...view, ok: false, stage: rescue.stage, error: rescue.error, sideEffects: 'none' });
        return { ok: false, ...view, abort: 'queue_failed', detail: rescue, sideEffects: 'none' };
      }
      await saveStateAfterAction({
        ...state,
        pendingJobIds: [...state.pendingJobIds, ...rescue.jobIds],
        jobSteps: { ...state.jobSteps, ...Object.fromEntries(rescue.jobIds.map((id) => [id, rescue.touch])) },
      });
      await bumpSteps({ [rescue.touch]: { queued: rescue.queued } });
      log({
        ...view, queued: rescue.queued, via: 'sequence',
        remainingInWindow: rescueBound.remainingInWindow, sourceTruncated: rescueBound.sourceTruncated,
        totalDueBefore: rescueBound.totalDueBefore, totalDueRemaining: rescueBound.totalDueRemaining,
        boundedBy: rescueBound.boundedBy,
        sideEffects: 'queued_only',
      });
      return {
        ok: true, ...view, queued: rescue.queued, jobs: rescue.jobIds,
        remainingInWindow: rescueBound.remainingInWindow, sourceTruncated: rescueBound.sourceTruncated,
        totalDueBefore: rescueBound.totalDueBefore, totalDueRemaining: rescueBound.totalDueRemaining,
        boundedBy: rescueBound.boundedBy,
        sideEffects: 'queued_only',
      };
    }
    // ⚠️ 論理バッチぶん（最大 3 回の付与）をまとめて積む。**1 tick 1 段階**は保つ
    //    （段階は「queue」のまま。相手が 3 回ぶんに分かれているだけ）。
    const queued = { jobIds: [], count: 0, touch: null, done: [] };
    for (const id of opIds) {
      // eslint-disable-next-line no-await-in-loop -- 付与 op ごとに既存の 1 本を通す
      const one = await queueStep({ campaignId: ROLLOUT_CAMPAIGN_ID, step: STEP1, grantOperationId: id });
      // 「対象 0 件」= その付与ぶんは積み終わっている。**引き継ぎを畳んで次の op へ**
      if (one.ok && one.empty) { queued.done.push(id); continue; }
      if (!one.ok) {
        // ⚠️ **queue の失敗は自動停止**（放置すると権利だけ付いて案内が届かない）。
        //    済んだぶんは状態へ残し、残りの引き継ぎは次に持ち越す。
        const rest = opIds.filter((x) => !queued.done.includes(x));
        await saveStateAfterAction({
          ...state,
          pendingHandoffOps: rest,
          pendingHandoffOp: null,
          pendingJobIds: [...state.pendingJobIds, ...queued.jobIds],
          jobSteps: { ...state.jobSteps, ...Object.fromEntries(queued.jobIds.map((j) => [j, queued.touch])) },
        });
        const paused = await pauseWithRetry({
          store, campaignId: STATE_KEY, nowMs: now,
          note: `auto-stop: queue_failed:${one.stage || 'unknown'}`, reason: 'queue_failed',
        });
        const body = {
          ok: false, ...view, abort: 'queue_failed',
          autoStopped: paused.ok, pause: describePauseResult(paused),
          queued: queued.count, sideEffects: queued.count > 0 ? 'queued_only' : 'none',
          notice: 'キュー登録に失敗したため**新規付与を止めました**（人が直すまで再開しません）。',
        };
        log(body);
        return body;
      }
      queued.jobIds.push(...one.jobIds);
      queued.count += one.queued;
      queued.touch = one.touch;
      queued.done.push(id);
    }
    if (queued.jobIds.length === 0 && queued.count === 0) {
      /**
       * 「対象 0 件」の意味は 2 つある（`handoffResolution.js` が単一源）:
       *   A. もう積み終わっている → 引き継ぎを畳んでよい
       *   B. まだ Airtable に見えていない（付与直後の読み取り遅延）→ **畳んではいけない**
       * ⚠️ #363 は一律 A として消していた（**fail open**）。B のとき
       *    「付与済みなのに案内が来ない人」が黙って残る。
       *    関所（`outstandingStep1`）が 0 のときだけ畳み、そうでなければ
       *    やり直し、続くなら止めて人に見せる。
       */
      /**
       * ⚠️ **正の証拠だけで畳む。** dry-run の 0 件も、関所の 0 も根拠にしない
       *    （どちらも Airtable の読み取り遅延で 0 に見えることが本番で実証済み）。
       *    その付与 operation の対象者**全員**の Step1 が台帳に載っていることを確かめる。
       */
      const campaignForProof = getCampaign(ROLLOUT_CAMPAIGN_ID, { includeDisabled: true });
      // ⚠️ ブランドは既存の単一源に合わせる（`lightTrialPlanLoader.js` と同じ値）。
      //    ここで別の値を使うと DeliveryKey が変わり、**証明が常に失敗する**
      const brandCfg = getBrandConfig(TRIAL_BRAND);
      let proof = { ok: false, reason: 'not_checked' };
      for (const id of opIds) {
        // eslint-disable-next-line no-await-in-loop -- op ごとに 1 回
        proof = await proveHandoffQueued({
          apiKey: process.env.AIRTABLE_API_KEY,
          baseId: process.env.AIRTABLE_BASE_ID,
          operationId: id,
          campaign: campaignForProof,
          brand: TRIAL_BRAND,
          fromEmail: brandCfg ? brandCfg.defaultFromEmail : null,
          step: STEP1,
          nowMs: now,
          env: process.env,
        }).catch(() => ({ ok: false, reason: 'proof_failed' }));
        if (!proof.ok) break;   // 1 つでも証明できなければ畳まない
      }
      const verdict = resolveEmptyHandoff({
        proof,
        attempts: state.handoffEmptyAttempts,
      });
      if (verdict.action === HANDOFF_ACTION.CLEAR) {
        await saveStateAfterAction({
          ...state, pendingHandoffOp: null, pendingHandoffOps: [], handoffEmptyAttempts: 0,
        });
        const body = {
          ok: true, ...view, queued: 0, handoffsCleared: queued.done.length,
          sideEffects: 'state_only',
          notice: '引き継ぎぶんは**全員ぶん台帳で確認**できたので畳みました。',
        };
        log(body);
        return body;
      }
      if (verdict.action === HANDOFF_ACTION.RETRY) {
        // **引き継ぎは消さない**。次の tick でやり直す
        await saveStateAfterAction({ ...state, handoffEmptyAttempts: verdict.attempts });
        const body = {
          ok: true, ...view, queued: 0, handoffRetry: verdict.attempts,
          sideEffects: 'state_only',
          notice: '引き継ぎを積み終わったと**証明できなかった**ので、消さずにやり直します。',
        };
        log(body);
        return body;
      }
      // 解決しない = 人に見せる（fail closed）
      const paused = await pauseWithRetry({
        store, campaignId: STATE_KEY, nowMs: now,
        note: `auto-stop: ${verdict.reason}`, reason: verdict.reason,
      });
      const body = {
        ok: false, ...view, abort: verdict.reason,
        autoStopped: paused.ok, pause: describePauseResult(paused),
        handoffRetry: verdict.attempts, queued: 0,
        sideEffects: 'state_only',
        notice: '引き継ぎを積めないまま案内待ちが残っています。**引き継ぎは消さずに停止**しました。',
      };
      log(body);
      return body;
    }
    const res = { ok: true, jobIds: queued.jobIds, queued: queued.count, touch: queued.touch };
    await saveStateAfterAction({
      ...state, pendingHandoffOp: null, pendingHandoffOps: [], handoffEmptyAttempts: 0,
      pendingJobIds: [...state.pendingJobIds, ...res.jobIds],
      jobSteps: { ...state.jobSteps, ...Object.fromEntries(res.jobIds.map((id) => [id, res.touch])) },
      // ⚠️ 送信経路が `already_delivered` として弾いた数 = **二重送信の試み**。
      //    0 件が正常（DeliveryKey が構造的に防ぐ）。累計で持ち、健全性は差分で見る
      batchDuplicates: Number(state.batchDuplicates || 0) + Number(res.duplicates || 0),
      // ⚠️ **このバッチのジョブ**を控える。健全性のイベントを
      //    「このバッチの通（DeliveryKey）」だけへ絞るための唯一の手掛かり
      lastBatchJobIds: res.jobIds,
    });
    await bumpSteps({ [res.touch]: { queued: res.queued } });
    log({ ...view, queued: res.queued, jobs: res.jobIds.length, sideEffects: 'queued_only' });
    return { ok: true, ...view, queued: res.queued, jobs: res.jobIds, sideEffects: 'queued_only' };
  }

  // ── ③ Step2〜24 を積む（**期日が来た人だけ**）────────────────────
  if (decision.action === TICK_ACTION.FOLLOW_UP) {
    if (runtimeBlocked(ROLLOUT_STAGE_GATE.QUEUE)) {
      return { ok: false, ...view, abort: 'gate_closed_queue', sideEffects: 'none' };
    }
    if (!due || !due.step || due.recordIds.length === 0) {
      // 事実が変わった（誰かが購入・配信停止した等）。**この tick では積まない**
      return { ok: false, ...view, abort: 'no_due_recipients', sideEffects: 'none' };
    }
    /**
     * ⚠️ **1 tick で積むのは既存の 1 ジョブぶん（`RECIPIENTS_PER_JOB`）まで。**
     *    残りは次の tick が**単一源から取り直して**続きを積む（積んだ人は `queued` になり
     *    due から外れるので、同じ人を二度積まない）。
     *    due 全件（実測 396〜593 名）を 1 tick で dry-run → queue → 読み戻し → 印外し まで
     *    やると、フェーズ読み（19〜21 秒）と合わせて 1 回の実行が長くなりすぎる。
     * ⚠️ **新しい件数仕様を作らない**（既存の分割契約をそのまま使う）。
     */
    const bound = describeQueueBatch({
      recordIds: due.recordIds,
      truncated: due.truncated,
      // その step の due **総数**（窓ではない）。単一源の集計から取る
      totalDue: due.summary && due.summary.dueByStep ? due.summary.dueByStep[due.step] : null,
    });
    const res = await queueStep({
      campaignId: due.campaignId, step: due.step, recordIds: bound.take,
    });
    if (!res.ok) {
      log({ ...view, ok: false, stage: res.stage, step: due.step, error: res.error, sideEffects: 'none' });
      return { ok: false, ...view, abort: 'queue_failed', detail: res, sideEffects: 'none' };
    }
    await saveStateAfterAction({
      ...state,
      pendingJobIds: [...state.pendingJobIds, ...res.jobIds],
      jobSteps: { ...state.jobSteps, ...Object.fromEntries(res.jobIds.map((id) => [id, res.touch])) },
    });
    await bumpSteps({ [res.touch]: { queued: res.queued } });
    log({
      ...view, step: due.step, touch: res.touch, campaignId: due.campaignId,
      queued: res.queued, jobs: res.jobIds.length,
      /** 切ったぶんは**必ず数で出す**（黙って打ち切らない） */
      /** ⚠️ **窓の残りと全体の残りを分けて出す**（混ぜると人数を誤読する）*/
      remainingInWindow: bound.remainingInWindow, sourceTruncated: bound.sourceTruncated,
      totalDueBefore: bound.totalDueBefore, totalDueRemaining: bound.totalDueRemaining,
      boundedBy: bound.boundedBy,
      sideEffects: 'queued_only',
    });
    return {
      ok: true, ...view, step: due.step, touch: res.touch, campaignId: due.campaignId,
      queued: res.queued, jobs: res.jobIds,
      remainingInWindow: bound.remainingInWindow, sourceTruncated: bound.sourceTruncated,
      totalDueBefore: bound.totalDueBefore, totalDueRemaining: bound.totalDueRemaining,
      boundedBy: bound.boundedBy,
      sideEffects: 'queued_only',
    };
  }

  // ── ④ 付与 ───────────────────────────────────────────────
  if (decision.action === TICK_ACTION.GRANT) {
    if (runtimeBlocked(ROLLOUT_STAGE_GATE.GRANT)) {
      return { ok: false, ...view, abort: 'gate_closed_grant', sideEffects: 'none' };
    }

    // ⚠️ **2 バッチ目以降は、前のバッチの結果を確かめてから始める。**
    //    「1 日 1 回」をやめた代わりに、ここが人の目の役割をする。
    //    数えられない値が 1 つでもあれば進まない（0 件として通さない）。
    const seq = Number(decision.plan && decision.plan.batchSeq) || 1;
    /**
     * ⚠️ 健全性は**累積値ではなく増分**で見る。
     *    `byStopReason.provider_suppressed` は「候補を除外した理由」で、
     *    コホートに元から居る停止リスト該当者がそのまま数えられる。
     *    それを苦情（0 件許容）として渡すと**永久に開始できない**
     *    （2026-08-17: 全コホート開始の 1 tick 目で `complaints_detected` 誤検知）。
     */
    /**
     * ⚠️ 健全性の件数は**前バッチで起きたイベント**だけを、**1 イベント 1 件**で数える。
     *    正本は配信イベント台帳（Blob の NDJSON。Event Webhook が書く）。
     *    - `byStopReason`（いま候補を除外する理由）は使わない
     *      … 母集団が 1 バッチ 500 名増えるだけで増える（2026-08-17 に 2 度誤停止）
     *    - `EmailBlacklist` も使わない
     *      … アドレス 1 行の upsert 台帳で、既存行は `BounceCount+1` の PATCH。
     *        `AddedAt` が古いまま＝**古い登録者の新イベントを取り逃がす**
     *    窓は「このバッチを始めた時刻 → いま」。campaign で絞り、providerEventId で重複を除く。
     */
    /**
     * ⚠️ **直前バッチの通だけ**を見る。campaign と時刻の窓だけでは、
     *    同じ campaign の別バッチ（遅れて届いたイベント）や
     *    別 touch（Step2〜24 の定期便）が混ざる。
     *    バッチの jobIds → `CampaignDeliveries` → DeliveryKey 集合で厳密に絞る。
     * ⚠️ 集合を取り切れなければ `null` のまま渡さず、**イベントも数えない**（fail closed）。
     */
    const batchKeys = await readBatchDeliveryKeys({
      apiKey: process.env.AIRTABLE_API_KEY,
      baseId: process.env.AIRTABLE_BASE_ID,
      jobIds: state.lastBatchJobIds,
    }).catch(() => null);
    const eventWindow = batchKeys && state.healthBaseline && Number(state.healthBaseline.atMs)
      ? await readEventWindow({
        sinceMs: Number(state.healthBaseline.atMs),
        untilMs: now,
        campaignId: ROLLOUT_CAMPAIGN_ID,
        deliveryKeys: batchKeys,
      }).catch(() => null)
      : null;
    const snapshot = captureOutcomeSnapshot({
      jobsSent: jobs
        ? [...jobs.byId.values()]
          .filter((j) => j && j.status !== 'PENDING')
          .reduce((a, j) => a + (Number(j.sentCount) || 0), 0)
        : null,
      jobsFailed: jobs
        ? [...jobs.byId.values()].reduce((a, j) => a + (Number(j.failedCount) || 0), 0)
        : null,
      // 二重送信は DeliveryKey が構造的に防ぐ。送信経路が弾いた数を状態から受け取る
      duplicates: Number(state.batchDuplicates || 0),
      events: eventWindow,
    });
    const baseline = state.healthBaseline;
    // 最初のバッチ（比較相手が無い）は健全性判定を行わない。関所・1 日上限・kill が守る
    if (seq > 1 && hasOutcomeBaseline(baseline)) {
      const delta = diffOutcomeSnapshot(baseline, snapshot);
      const health = canStartNextBatch({
        sent: delta.counts.sent,
        failed: delta.counts.failed,
        // 二重は「同じ人へ同じ touch」が無いこと。台帳の集計が単一源
        duplicates: delta.counts.duplicates,
        bounces: delta.counts.bounces,
        complaints: delta.counts.complaints,
        unsubscribes: delta.counts.unsubscribes,
        previousOutstanding: facts.outstandingStep1,
        suppressionReadable: !!(due && due.summary),
      });
      if (!health.ok) {
        // **自分で止まる**（新規付与だけ止め、積み残しの queue / 送信は進む）
        // ⚠️ 保存が CAS で競合したら「止めた」と報告しない（`pauseWithRetry` が確定させる）
        const paused = await pauseWithRetry({
          store, campaignId: STATE_KEY, nowMs: now, note: `auto-stop: ${health.reason}`,
        });
        const body = paused.ok ? {
          ok: false, ...view, abort: 'batch_health_stop',
          autoStopped: true,
          batchHealth: describeBatchHealth(health),
          pause: describePauseResult(paused),
          sideEffects: 'state_only',
          notice: '前のバッチの結果に問題があったため、新規付与を止めました'
            + '（積み残しのキュー登録・送信は続きます）。',
        } : {
          ok: false, ...view, abort: PAUSE_CONFLICT,
          autoStopped: false,
          batchHealth: describeBatchHealth(health),
          pause: describePauseResult(paused),
          sideEffects: 'none',
          notice: '**停止を確定できませんでした**（展開状態の書き込みが競合）。'
            + '止まったとは報告しません。付与もキュー登録も送信も行っていません。',
        };
        log(body);
        return body;
      }
    }

    const out = await runLightTrialGrant({
      env: armEnvForTick(env, state, now),
      now,
      batchSeq: seq,
      batchSizeOverride: decision.plan ? decision.plan.allowance : null,
    });
    const granted = Number(out?.granted || 0);
    const opId = String(out?.operationId || planLoad?.planned?.operationId || '');

    /**
     * ⚠️ **配る予定があったのに 0 件だったら「実行した」ことにしない。**
     *    2026-08-17 の本番: `too_many_records:400>200` で毎 tick 0 件のまま
     *    `settleTick` が走り、`batchSeq` だけ進んで 14 回空回りした。
     *    - `settle: false` → `batchSeq` も `dayGrantedCount` も `lastRunCount` も動かさない
     *    - `pause: true`  → 人が直すまで新規付与を止める（積み残しの queue / 送信は続く）
     *    - 候補 0（正常な終わり）は**止めない**（`idle`）
     */
    const verdict = classifyGrantOutcome({
      requested: Number(decision.plan?.allowance || 0),
      granted,
      failed: Number(out?.failed || 0),
      abort: out?.abort || null,
    });

    if (verdict.outcome === GRANT_OUTCOME.FAILED) {
      // ⚠️ **「止めた」と言うからには本当に止まっていること。**
      //    CAS 競合で保存できていないのに autoStopped を返さない（読み直して上限つきで再試行）。
      //    どちらの結果でも `settleTick` は呼ばない = batchSeq / dayGrantedCount /
      //    lastRunCount は動かない。Customers への再付与も行わない。
      const paused = await pauseWithRetry({
        store, campaignId: STATE_KEY, nowMs: now,
        note: `auto-stop: ${verdict.detail || verdict.reason}`,
      });
      const body = paused.ok ? {
        ok: false, ...view, abort: verdict.reason,
        autoStopped: true,
        grantOutcome: describeGrantOutcome(verdict),
        pause: describePauseResult(paused),
        granted: 0, failed: Number(out?.failed || 0),
        sideEffects: 'state_only',
        notice: '付与を予定しましたが 1 件も書けませんでした。**空回りを避けるため新規付与を止めます**'
          + '（バッチ番号も日次集計も進めていません。積み残しのキュー登録・送信は続きます）。',
      } : {
        ok: false, ...view, abort: PAUSE_CONFLICT,
        autoStopped: false,
        grantOutcome: describeGrantOutcome(verdict),
        pause: describePauseResult(paused),
        granted: 0, failed: Number(out?.failed || 0),
        sideEffects: 'none',
        notice: '付与は 1 件もできず、**停止も確定できませんでした**（展開状態の書き込みが競合）。'
          + '止まったとは報告しません。次の tick で改めて止めます。',
      };
      log(body);
      return body;
    }

    if (verdict.outcome === GRANT_OUTCOME.IDLE) {
      // 配る相手が居ないだけ。**状態を汚さない**（記録も停止もしない）
      const body = {
        ok: true, ...view, granted: 0,
        grantOutcome: describeGrantOutcome(verdict),
        sideEffects: 'none',
      };
      log(body);
      return body;
    }

    // ⚠️ **付与した数だけ**を刻む（queue が落ちても同じ日に二重に配らない）
    const next = settleTick({
      state, nowMs: now, granted, batchSeq: seq,
      startsNewBatch: decision.plan ? decision.plan.startsNewBatch === true : false,
      // ⚠️ 頼んだ人数に届かなかった = **いま配れる候補が尽きた**。
      //    バッチを閉じて queue → 送信へ進む（埋まるまで待つと先へ行けない）。
      requested: Number(decision.plan?.allowance || 0),
    });
    // ⚠️ 論理バッチ 500 名は付与 3 回（200 + 200 + 100）に分かれる。
    //    **1 回ぶんで上書きせず積む**（上書きすると先の 400 名が queue されない）。
    const handoffs = granted > 0 && opId
      ? [...new Set([...(state.pendingHandoffOps || []), opId])].slice(-10)
      : (state.pendingHandoffOps || []);
    // ⚠️ 新しいバッチを始めたときだけ基準点を置き直す（このバッチの「起点」）。
    //    バッチ途中（200 → 400 → 500）で置き直すと、そのバッチ自身の結果が消える。
    const nextBaseline = decision.plan && decision.plan.startsNewBatch === true
      ? toStoredOutcome(snapshot, now)
      : (state.healthBaseline || toStoredOutcome(snapshot, now));
    await saveStateAfterAction({
      ...next, pendingHandoffOps: handoffs, pendingHandoffOp: null,
      healthBaseline: nextBaseline,
    });
    if (granted > 0) await bumpTotals({ granted });
    log({ ...view, granted, failed: Number(out?.failed || 0), sideEffects: 'granted_only' });
    return { ok: true, ...view, granted, failed: Number(out?.failed || 0), sideEffects: 'granted_only' };
  }

  return { ok: true, ...view, sideEffects: 'none' };
}

/**
 * tick の排他 TTL（秒）。**実測の tick 所要（47〜55 秒）より十分長く**取り、
 * 実行が途中で終わっても次のスロット（300 秒後）までには必ず切れる長さにする。
 *
 * ⚠️ 鍵は**事実を読む前**に取る（下の handler）。重なった実行は Airtable を
 *    1 回も読まずに `tick_busy` で終わる。ここを事実収集の後ろへ動かさないこと。
 */
const TICK_LOCK_TTL_SEC = 110;

/** Netlify Functions v2 のエントリ（下見だけ手動で叩ける） */
export default async function handler(req) {
  // 起動は cron-tick だけ（schedule は cron-tick へ移した・公開 URL からは 404・src/lib/ops/cronTick.js）
  if (!isCronTickRequest(req)) return directInvocationNotFound();
  let body = {};
  try { body = await req.json(); } catch { body = {}; }
  const dryRun = body && body.dryRun === true;
  if (dryRun) {
    const SECRET = process.env.MARKETING_ADMIN_SECRET || process.env.PREMIUM_PLUS_ADMIN_SECRET;
    const provided = req.headers.get('x-admin-secret');
    if (!SECRET) return json(503, { error: '管理用 secret 未設定（機能無効）' });
    if (provided !== SECRET) return json(403, { error: 'Forbidden' });
  }
  /**
   * ⚠️ **同じ tick を重ねて走らせない。** 2 分間隔のはずが、実測では 1 スロットにつき
   *    **3 回**の実行が並んでいた（2026-08-19/20・各 47〜55 秒）。重なると同じ事実を読んで
   *    同じ処置をしようとし、キュー登録が二重になる余地ができる。
   *    鍵が取れなければ**何もせずに終わる**（副作用ゼロ）。
   * ⚠️ 下見（dryRun）は書かないので鍵を取らない。
   */
  if (!dryRun) {
    const killed = await peekKilledRollout({ env: process.env });
    if (killed) { log(killed); return json(200, killed); }
  }
  let lock = null;
  let token = null;
  const lockId = `tick:${ROLLOUT_CAMPAIGN_ID}`;
  if (!dryRun && isSafeJobId(lockId)) {
    try {
      lock = createDispatchLock({ cmd: makeRedisCmd(process.env), root: TICK_LOCK_ROOT });
      const got = await lock.acquire({ jobId: lockId, ttlSec: TICK_LOCK_TTL_SEC });
      if (!got.ok) {
        const reason = got.reason === LOCK_FAIL.BUSY ? 'tick_busy' : 'tick_lock_unavailable';
        log({ ok: true, action: 'skip', reason, sideEffects: 'none' });
        return json(200, { ok: true, action: 'skip', reason, sideEffects: 'none' });
      }
      token = got.token;
    } catch {
      log({ ok: true, action: 'skip', reason: 'tick_lock_unavailable', sideEffects: 'none' });
      return json(200, { ok: true, action: 'skip', reason: 'tick_lock_unavailable', sideEffects: 'none' });
    }
  }

  try {
    return json(200, await runRolloutTick({ env: process.env, now: Date.now(), dryRun }));
  } catch (e) {
    log({ ok: false, error: String((e && e.message) || 'unknown') });
    return json(200, { ok: false, error: 'tick_failed', sideEffects: 'unknown' });
  } finally {
    if (lock && token) {
      try { await lock.release({ jobId: lockId, token }); } catch { /* TTL で切れる */ }
    }
  }
}


/**
 * **5 分ごと**。1 tick 1 段階なので、1 バッチは 付与 → queue → 送信起動 の 3 tick で進む。
 *
 * ── なぜ 1 時間ではだめか ────────────────────────────────────
 * 約 15,000 件を 500 名ずつ配ると 30 バッチ = 90 tick。
 * 毎時 1 tick では 90 時間（約 4 日）かかり、「必要なら 1 日で配り切る」に届かない。
 * 5 分間隔なら 90 tick ≈ **7.5 時間**（1000 名ずつなら 45 tick ≈ 3.75 時間）で、
 * 同じ日のうちに完走できる。
 *
 * ⚠️ 速さの上限を決めているのは cron の間隔ではなく**関所**。
 *    前のバッチの Step1 が送り終わるまで次のバッチは始まらないので、
 *    送信基盤が詰まればその分だけ自然に遅くなる。
 * ⚠️ ゲートが閉じていれば接続前に終わる（副作用ゼロ）。空振りの tick は安い。
 */
/**
 * **5 分間隔**。1 tick 1 段階なので、論理バッチ 500 名は
 * 付与 3 回（200 + 200 + 100）+ queue 1 回 + 送信起動 1 回 = **5 tick**で進む。
 * 15,000 名 = 30 バッチ = 150 tick ≈ **12.5 時間**。
 *
 * ── なぜ 2 分から戻したか（2026-08-27）────────────────────────
 * 2 分間隔は月 21,600 tick。当時は 1 tick が数百リクエストを Airtable へ投げていたので、
 * これだけで月間上限（100,000 回）を 80 倍超えた（**実測 8,372,540 回**）。
 * 上の `planTickReads` / `needsGrantPlan` / `needsSequenceRead` で空振りの tick は
 * ほぼ 0 回になったが、**速さの上限を決めているのは cron の間隔ではなく関所**
 * （前のバッチの Step1 が送り終わるまで次のバッチは始まらない）なので、
 * 間隔を縮めても実際の配り切り速度はほとんど変わらない。
 * 一方で間隔は**払う API 回数にそのまま比例する**。安い方を選ぶ。
 *
 * ⚠️ 同日に配り切る必要が出たときは `batchSize` を上げる（間隔ではなく 1 回の人数で稼ぐ）。
 * ⚠️ 止まっている / 終わっている tick は台帳を読む前に抜ける（副作用ゼロ・Airtable 0 回）。
 */
// schedule は cron-tick へ移した（同じ間隔・2026-11-01・src/lib/ops/cronTick.js）。ここに config.schedule を戻すと二重に起動する
