/**
 * 三連複の訴求統一（2026-10-03 MK 確定・docs/PREDICTION_ACQUISITION.md §6）の固定。
 * 「点数を絞る」「少点数」中心の旧訴求を、送信されうるメール・有料/販売ページに出さない。
 *
 * MK 2026-12-07: 7/31 版へ回帰。販売ページは 7/31 版の訴求（三連複絞り込み機能）を忠実に維持するので、
 * ページの検査を「7/31 版の訴求で揃っている・混在しない」に書き換えた。送信されうるメールの検査は変えていない。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CAMPAIGNS } from './campaignCatalog.js';
import { RETIRED_COPY_CAMPAIGNS, isRetiredCopyCampaign } from './retiredCopyCampaigns.js';
import { buildCampaignPlan } from './campaignSend.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (rel) => readFileSync(`${ROOT}${rel}`, 'utf8');
const OLD_PITCH = /点数を絞|少点数|自動で絞り込|絞り込み機能|自動絞り込み|AI絞り込み|[67]〜9点|7-9点/;
const stepsOf = (c) => (c.sequence?.steps?.length ? c.sequence.steps : [{ ...c, stepNumber: 0 }]);
const textOf = (c, s) => [s.subject, s.preheader, s.headline, s.body, s.ctaLabel, s.ctaNote, ...(s.benefitItems || []), s.benefitDescription].filter(Boolean).join('\n');

test('送信されうるメールに三連複の旧訴求（点数を絞る・少点数）が無い', () => {
  for (const c of CAMPAIGNS) {
    if (isRetiredCopyCampaign(c.campaignId) || c.testOnly) continue;
    for (const s of stepsOf(c)) {
      const t = textOf(c, s);
      if (!/三連複|Sanrenpuku/.test(t)) continue;
      assert.equal(OLD_PITCH.test(t), false, `${c.campaignId} step${s.stepNumber}: 三連複の旧訴求が残っている`);
    }
  }
});

test('停止リストは実在する campaign・理由付き／旧訴求が無いのに止めていない／止めた campaign は送信計画を作らない', () => {
  for (const [id, why] of Object.entries(RETIRED_COPY_CAMPAIGNS)) {
    const c = CAMPAIGNS.find((x) => x.campaignId === id);
    assert.ok(c, id);
    assert.ok(why.length > 10, id);
    assert.ok(stepsOf(c).some((s) => OLD_PITCH.test(textOf(c, s))), `${id}: 旧訴求が無いなら停止リストから外す`);
    const plan = buildCampaignPlan({ campaign: c, selected: [{ recordId: 'recA', email: 'a@example.com' }], fromEmail: 'noreply@keiba.link', nowMs: Date.now() });
    assert.equal(plan.error, 'retired_copy', id);
    assert.equal(plan.recipients.length, 0);
  }
});

test('有料・販売ページの三連複導線は 7/31 版の訴求（三連複絞り込み機能）で揃っている（MK 2026-12-07）', () => {
  // MK 2026-12-07: 7/31 版へ回帰。販売ページの文言は 7/31 版（「三連複絞り込み機能」「6〜9点前後まで整理」）を忠実に維持する。
  //   2026-10-03 の「レース選別」訴求は 7/31 版の画面には無い。メールの旧訴求の停止（上の 2 件）は変えない。
  const PITCH = '三連複絞り込み機能では、相手候補が広いレースでも、ボタン操作だけで買い目を6〜9点前後まで整理できます。';
  for (const p of ['src/pages/premium-prediction/jra.astro', 'src/pages/premium-prediction/nankan.astro']) {
    const s = read(p);
    assert.ok(s.includes(PITCH), `${p}: 7/31 版の三連複の訴求が無い`);
    assert.ok(s.includes('✨ 三連複絞り込み機能を使う'), `${p}: 三連複への導線が無い`);
    // 7/31 版の画面に無い訴求へ部分的に差し替えない（ページ内で訴求が食い違う）
    assert.doesNotMatch(s, /今日、三連複で狙うべきレース|推奨レースの予想を取得する/, `${p}: 訴求が混在している`);
  }
  assert.match(read('src/pages/premium-prediction/jra.astro'), /<a href="\/premium-sanrenpuku-jra\/" class="btn-sample">✨ 三連複絞り込み機能を使う<\/a>/);
  assert.match(read('src/pages/premium-prediction/nankan.astro'), /<a href="\/sanrenpuku-demo\/" class="btn-sample">/);
  assert.match(read('src/pages/sanrenpuku-demo.astro'), /<h1>高性能AI三連複の自動絞り込み機能 実体験<\/h1>/);
  for (const p of ['src/pages/archive-sanrenpuku/[year]/[month].astro', 'src/pages/archive-sanrenpuku-jra/[year]/[month].astro', 'src/pages/archive-sanrenpuku-all/index.astro']) {
    assert.ok(read(p).includes('Premium Sanrenpuku 一つで両方の三連複（AI自動絞り込み）が使えます'), `${p}: 7/31 版の下部 CTA の訴求`);
  }
  // 取得一覧の部品（今のコード）のラベルは従来どおり
  assert.match(read('src/components/acquisition/SrpRecommendedRaces.astro'), /推奨レースの予想を取得する/);
  assert.match(read('src/components/acquisition/AcquisitionRaceList.astro'), /product === 'srp' \? '推奨レースの予想を取得する' : '予想を取得する'/);
});
