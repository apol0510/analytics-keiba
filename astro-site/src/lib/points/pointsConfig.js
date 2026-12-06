/**
 * ポイントの運用設定（docs/POINTS_V2.md §9）: KEIBA OWNER との共有鍵と「KEIBA OWNER で使う」の公開。
 * Netlify の env は Lambda の 4KB の上限に近く（2026-12-02 に超えて本番の deploy が止まった）、ここは台帳と同じ Upstash に置く。
 * - 鍵の値は応答・ログに出さない（設定の有無だけを返す）。env（KO_SETTLE_SECRET / POINTS_OWNER_CODE_ENABLED）があればそちらを優先する。
 */
import { POINTS_ROOT } from './pointsLedger.js';

export const POINTS_CONFIG_KEY = `${POINTS_ROOT}config`;
const HEX_KEY_RE = /^[0-9a-f]{64,128}$/;

/** @param {{ cmd: Function, env?: Record<string, string|undefined> }} d */
export async function readPointsConfig({ cmd, env = {} }) {
  const [secret, enabled] = (await cmd(['HMGET', POINTS_CONFIG_KEY, 'koSettleSecret', 'ownerCodeEnabled'])) || [];
  return {
    koSettleSecret: env.KO_SETTLE_SECRET || secret || '',
    ownerCodeEnabled: env.POINTS_OWNER_CODE_ENABLED === 'true' || enabled === 'true',
  };
}

/** 管理者の設定（admin-points {op:'config'}）。渡した項目だけを変える。応答に鍵の値を含めない */
export async function savePointsConfig({ cmd, input }) {
  const args = [];
  if (input.koSettleSecret !== undefined) {
    const v = String(input.koSettleSecret).trim().toLowerCase();
    if (!HEX_KEY_RE.test(v)) return { status: 400, body: { ok: false, error: 'invalid_secret' } };
    args.push('koSettleSecret', v);
  }
  if (input.ownerCodeEnabled !== undefined) {
    if (typeof input.ownerCodeEnabled !== 'boolean') return { status: 400, body: { ok: false, error: 'invalid_enabled' } };
    args.push('ownerCodeEnabled', input.ownerCodeEnabled ? 'true' : 'false');
  }
  if (!args.length) return { status: 400, body: { ok: false, error: 'nothing_to_save' } };
  await cmd(['HSET', POINTS_CONFIG_KEY, ...args]);
  return { status: 200, body: { ok: true, config: await pointsConfigView({ cmd }) } };
}

/** 管理画面向け: 値を出さず、設定の有無だけ */
export async function pointsConfigView({ cmd, env = {} }) {
  const c = await readPointsConfig({ cmd, env });
  return { koSettleSecretSet: c.koSettleSecret.length >= 32, ownerCodeEnabled: c.ownerCodeEnabled };
}
