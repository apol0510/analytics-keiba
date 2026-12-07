// /service-description/ の文面の回帰防止
// - MK 2026-12-07: 7/31 版へ完全回帰（docs/ak-restore-202607.md §3）。7/31 版の「⚠️ 重要な注意事項」の枠はそのまま戻し、
//   年齢の行だけ例外 3 の 1 文（20 歳未満の方は勝馬投票券を購入できません（競馬法））にする。「予告なく変更」は 7/31 版にも無い。
// - 月額カード決済の決済会社名は料金ページと同じ単一源（subscriptionProviderCopy）から出し、固定の社名を書かない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const page = readFileSync(fileURLToPath(new URL('../../pages/service-description.astro', import.meta.url)), 'utf8');

test('注意書きは 7/31 版の枠のまま・年齢は競馬法の 1 文（例外 3）・7/31 版に無い注意書きを足さない', () => {
  for (const phrase of ['重要な注意事項', '的中を保証するものではありません', '馬券の購入は自己責任で行ってください', 'ギャンブル依存症にご注意ください']) {
    assert.ok(page.includes(phrase), `service-description.astro に 7/31 版の「${phrase}」が無い`);
  }
  assert.ok(!page.includes('予告なく変更'), '7/31 版に無い注意書き');
  assert.ok(!page.includes('20歳未満の方のご利用はお断り'), '年齢で利用を断る文言（例外 3 の 1 文にする）');
  assert.equal(page.match(/20 歳未満の方は勝馬投票券を購入できません（競馬法）/g)?.length, 1);
});

test('月額カード決済の決済会社名は subscriptionProviderCopy から出す', () => {
  assert.match(page, /import \{ subscriptionProviderCopy \} from '\.\.\/lib\/billing\/subscriptionProviderCopy\.js';/);
  assert.ok(!page.includes('クレジット決済（PayPal'), '月額の決済会社名を固定で書かない');
  assert.ok(!page.includes('決済代行は PayPal'), '月額の決済会社名を固定で書かない');
});
