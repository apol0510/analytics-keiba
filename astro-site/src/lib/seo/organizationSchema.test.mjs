/** 構造化データの正式名・運営元・連絡先が、公開の表記ページと一致すること（node --test src/lib/seo/*.test.mjs） */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  buildOrganizationSchema, buildWebSiteSchema, CONTACT_EMAIL, OPERATOR_NAME, TOKUSHOHO_URL,
} from './organizationSchema.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, 'utf8');

test('Organization: 正式名・別表記・運営元・公式 URL を示す', () => {
  const o = buildOrganizationSchema();
  assert.equal(o['@type'], 'Organization');
  assert.equal(o.name, 'KEIBA Analytics');
  assert.ok(o.alternateName.includes('競馬アナリティクス'));
  assert.equal(o.url, 'https://analytics.keiba.link/');
  assert.equal(o.parentOrganization.name, OPERATOR_NAME);
  assert.ok(existsSync(`${ROOT}public${new URL(o.logo).pathname}`), 'logo のファイルが無い');
});

test('WebSite の発行元は Organization を指す', () => {
  const w = buildWebSiteSchema('説明');
  assert.equal(w.name, 'KEIBA Analytics');
  assert.equal(w.alternateName, '競馬アナリティクス');
  assert.equal(w.description, '説明');
  assert.equal(w.publisher['@id'], buildOrganizationSchema()['@id']);
});

test('運営元・連絡先は公開の表記（/legal/・サービス内容説明資料）と同じ', () => {
  const legal = read('src/pages/legal.astro');
  assert.ok(legal.toLowerCase().includes(OPERATOR_NAME.toLowerCase()));
  assert.ok(legal.includes(CONTACT_EMAIL));
  assert.ok(legal.includes(TOKUSHOHO_URL));
  const service = read('src/pages/service-description.astro');
  assert.ok(service.includes(OPERATOR_NAME));
  assert.equal(service.includes('リリーフ'), false, '旧い運営者名が残っている');
});
