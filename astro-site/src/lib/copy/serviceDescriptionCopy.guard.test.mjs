// /service-description/ の文面の回帰防止
// - MK 2026-12-07: 7/31 版へ完全回帰（docs/ak-restore-202607.md §3）。「⚠️ 重要な注意事項」の枠は 7/31 版の位置に残し、
//   中身は例外 3 の 1 文（20 歳未満の方は勝馬投票券を購入できません（競馬法））だけにする。
//   7/31 版にあった「的中を保証するものではありません」「自己責任」「ギャンブル依存症にご注意ください」は、
//   顧客視点の最終検査（§8.1・例外 9: MK が求めていない免責・注意書き）で外した。「予告なく変更」も置かない。
// - 月額カード決済の決済会社名は料金ページと同じ単一源（subscriptionProviderCopy）から出し、固定の社名を書かない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const page = readFileSync(fileURLToPath(new URL('../../pages/service-description.astro', import.meta.url)), 'utf8');

test('注意書きの枠は年齢の 1 文だけ（例外 3）・免責や注意書きを足さない（例外 9）', () => {
  assert.ok(page.includes('重要な注意事項'), '7/31 版の枠の見出し');
  for (const phrase of ['保証するものではありません', '自己責任', 'ギャンブル依存症にご注意ください']) {
    assert.ok(!page.includes(phrase), `service-description.astro に MK が求めていない注意書き「${phrase}」がある（例外 9）`);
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
