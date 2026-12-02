/**
 * admin-points — 管理画面のポイント操作（Basic 認証の内側・docs/POINTS_V2.md §5）。
 * GET → { summary, campaigns, config } / POST { op: 'save'|'delete'|'adjust'|'config'|'selftest'|'opening', ... }
 */
import { adminDenialResult } from '../../src/lib/ops/adminFunctionGuard.js';
import { installAirtableCallMeter } from '../../src/lib/ops/airtableCallMeter.js';
import { randomBytes } from 'node:crypto';
import {
  listCampaigns, saveCampaign, deleteCampaign, adjustPoints, pointsSummary, importOpeningBalances, selfTest,
} from '../../src/lib/points/pointsAdmin.js';
import { pointsConfigView, savePointsConfig } from '../../src/lib/points/pointsConfig.js';
import { airtableBase, findCustomersByEmail, jsonResult, redisCmdOrNull, selectCustomers } from '../../src/lib/points/pointsFunctionSupport.js';

installAirtableCallMeter({ source: 'admin-points' });

export const handler = async (event) => {
  const denied = adminDenialResult(event);
  if (denied) return denied;
  const cmd = redisCmdOrNull();
  if (!cmd) return jsonResult(503, { ok: false, error: 'unavailable' });
  try {
    if (event.httpMethod === 'GET') {
      return jsonResult(200, { ok: true, summary: await pointsSummary({ cmd }), campaigns: await listCampaigns({ cmd }), config: await pointsConfigView({ cmd, env: process.env }) });
    }
    if (event.httpMethod !== 'POST') return jsonResult(405, { ok: false });
    const req = JSON.parse(event.body || '{}');
    if (req.op === 'save') { const r = await saveCampaign({ cmd, input: req.campaign || {} }); return jsonResult(r.status, r.body); }
    if (req.op === 'delete') { const r = await deleteCampaign({ cmd, id: req.id }); return jsonResult(r.status, r.body); }
    if (req.op === 'adjust') {
      const base = await airtableBase();
      if (!base) return jsonResult(503, { ok: false });
      const recs = await findCustomersByEmail(base, String(req.email || '').trim().toLowerCase());
      if (recs.length !== 1) return jsonResult(404, { ok: false, error: recs.length ? 'ambiguous' : 'not_found' });
      const r = await adjustPoints({ cmd, rid: recs[0].id, delta: req.delta, reason: req.reason, idemKey: req.idemKey, nowMs: Date.now() });
      return jsonResult(r.status, r.body);
    }
    // KEIBA OWNER との共有鍵・「KEIBA OWNER で使う」の公開（値は応答に出さない）
    if (req.op === 'config') { const r = await savePointsConfig({ cmd, input: req.config || {} }); return jsonResult(r.status, r.body); }
    if (req.op === 'selftest') return jsonResult(200, { ok: true, selftest: await selfTest({ cmd, nowMs: Date.now(), randomBytes }) });
    if (req.op === 'opening') {
      // 開始残高（Airtable「ポイント」> 0 の方だけ）を 1 回だけ台帳へ。execute が true でなければ集計だけ
      const base = await airtableBase();
      if (!base) return jsonResult(503, { ok: false });
      const customers = await selectCustomers(base, '{ポイント} > 0');
      const r = await importOpeningBalances({ cmd, customers, nowMs: Date.now(), execute: req.execute === true });
      console.log(`[admin-points] opening ${JSON.stringify(r)}`);
      return jsonResult(200, { ok: true, opening: r });
    }
    return jsonResult(400, { ok: false, error: 'unknown_op' });
  } catch {
    console.error('[admin-points] failed');
    return jsonResult(502, { ok: false, error: 'failed' });
  }
};
