/**
 * sendgridSignatureWebCrypto.test.mjs — Edge 用 WebCrypto 版の署名検証が、Function の Node 版
 * （`sendgridSignature.js`）と**同じ鍵・同じ署名ベクタで同じ判定**になることを固定する。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  verifySendgridEventWebhookSignature, SIGNATURE_REASON, DEFAULT_MAX_SKEW_SEC,
} from './sendgridSignature.js';
import {
  verifySendgridEventWebhookSignatureWebCrypto, derSignatureToRaw, base64ToBytes,
} from './sendgridSignatureWebCrypto.js';

const NOW_MS = 1_770_000_000_000;
const TS = String(Math.floor(NOW_MS / 1000));

function makeKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { privateKey, publicKeyBase64: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
}
function sign(privateKey, timestamp, rawBody) {
  const s = crypto.createSign('SHA256');
  s.update(timestamp + rawBody);
  s.end();
  return s.sign(privateKey).toString('base64');
}

async function both(input) {
  const node = verifySendgridEventWebhookSignature({ nowMs: NOW_MS, ...input });
  const web = await verifySendgridEventWebhookSignatureWebCrypto({ nowMs: NOW_MS, ...input });
  return { node, web };
}

const A = makeKeyPair();
const B = makeKeyPair();
const BODY = JSON.stringify([{ event: 'open', email: 'x@example.test', timestamp: 1770000000, sg_event_id: 'evt-0001' }]);
const BODY_JA = JSON.stringify([{ event: 'delivered', email: 'y@example.test', reason: '配信 ✓', timestamp: 1770000000 }]);

const cases = [
  ['正しい署名', () => ({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sign(A.privateKey, TS, BODY), timestamp: TS, rawBody: BODY })],
  ['日本語を含む body', () => ({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sign(A.privateKey, TS, BODY_JA), timestamp: TS, rawBody: BODY_JA })],
  ['timestamp 前後の空白（trim して署名対象にする）', () => ({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sign(A.privateKey, TS, BODY), timestamp: ` ${TS} `, rawBody: BODY })],
  ['body 改竄', () => ({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sign(A.privateKey, TS, BODY), timestamp: TS, rawBody: BODY + ' ' })],
  ['別の鍵の署名', () => ({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sign(B.privateKey, TS, BODY), timestamp: TS, rawBody: BODY })],
  ['timestamp 差し替え', () => ({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sign(A.privateKey, TS, BODY), timestamp: String(Number(TS) + 1), rawBody: BODY })],
  ['鍵なし', () => ({ publicKeyBase64: undefined, signatureBase64: sign(A.privateKey, TS, BODY), timestamp: TS, rawBody: BODY })],
  ['鍵が空白', () => ({ publicKeyBase64: '   ', signatureBase64: sign(A.privateKey, TS, BODY), timestamp: TS, rawBody: BODY })],
  ['署名なし', () => ({ publicKeyBase64: A.publicKeyBase64, signatureBase64: null, timestamp: TS, rawBody: BODY })],
  ['timestamp なし', () => ({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sign(A.privateKey, TS, BODY), timestamp: null, rawBody: BODY })],
  ['timestamp が数値でない', () => ({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sign(A.privateKey, 'abc', BODY), timestamp: 'abc', rawBody: BODY })],
  ['24h を超える古い timestamp', () => {
    const old = String(Number(TS) - DEFAULT_MAX_SKEW_SEC - 60);
    return { publicKeyBase64: A.publicKeyBase64, signatureBase64: sign(A.privateKey, old, BODY), timestamp: old, rawBody: BODY };
  }],
  ['24h 以内の古い timestamp（再送）', () => {
    const old = String(Number(TS) - DEFAULT_MAX_SKEW_SEC + 60);
    return { publicKeyBase64: A.publicKeyBase64, signatureBase64: sign(A.privateKey, old, BODY), timestamp: old, rawBody: BODY };
  }],
  ['許容ずれを env で絞った場合', () => {
    const old = String(Number(TS) - 120);
    return { publicKeyBase64: A.publicKeyBase64, signatureBase64: sign(A.privateKey, old, BODY), timestamp: old, rawBody: BODY, maxSkewSec: 60 };
  }],
  ['body が文字列でない', () => ({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sign(A.privateKey, TS, BODY), timestamp: TS, rawBody: null })],
  ['壊れた DER 署名', () => ({ publicKeyBase64: A.publicKeyBase64, signatureBase64: Buffer.from([0x30, 0x02, 0x01, 0x01]).toString('base64'), timestamp: TS, rawBody: BODY })],
  ['ゼロ長署名（空 base64 相当）', () => ({ publicKeyBase64: A.publicKeyBase64, signatureBase64: '====', timestamp: TS, rawBody: BODY })],
];

for (const [name, make] of cases) {
  test(`Node 版と同じ判定: ${name}`, async () => {
    const { node, web } = await both(make());
    assert.equal(web.ok, node.ok, `ok が食い違う（node=${node.reason} web=${web.reason}）`);
    if (!node.ok) {
      // 壊れた入力の細部（DER の崩れ方・base64 の読み方）は理由が分かれうるが、拒否であることは同じ
      const same = web.reason === node.reason
        || [SIGNATURE_REASON.VERIFY_ERROR, SIGNATURE_REASON.SIGNATURE_MISMATCH].includes(web.reason)
          && [SIGNATURE_REASON.VERIFY_ERROR, SIGNATURE_REASON.SIGNATURE_MISMATCH].includes(node.reason);
      assert.ok(same, `理由が食い違う（node=${node.reason} web=${web.reason}）`);
    }
  });
}

test('無作為の署名 300 本で Node 版と完全一致（r/s の先頭 0 詰め・短い整数を含む）', async () => {
  const lengths = new Set();
  for (let i = 0; i < 300; i += 1) {
    const body = JSON.stringify([{ event: i % 2 ? 'open' : 'delivered', email: `u${i}@example.test`, timestamp: 1770000000 + i, sg_event_id: `evt-${i}` }]);
    const sig = sign(A.privateKey, TS, body);
    const der = Buffer.from(sig, 'base64');
    lengths.add(der.length);
    const { node, web } = await both({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sig, timestamp: TS, rawBody: body });
    assert.equal(node.ok, true);
    assert.equal(web.ok, true, `WebCrypto 版が正しい署名を拒否した（${web.reason}）`);
    const tampered = await both({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sig, timestamp: TS, rawBody: body.replace('example', 'exampla') });
    assert.equal(tampered.node.ok, false);
    assert.equal(tampered.web.ok, false);
  }
  // 先頭 0x00 の詰め（71 / 72 byte）を含んでいること
  assert.ok(lengths.has(71) || lengths.has(72), `先頭 0 詰めの署名が出なかった: ${[...lengths]}`);
});

test('r または s が 32 byte 未満の署名（DER が 70 byte 未満）も Node 版と同じく受理する', async () => {
  let found = 0;
  for (let i = 0; i < 20000 && found < 3; i += 1) {
    const body = JSON.stringify([{ event: 'open', email: `s${i}@example.test`, timestamp: 1770000000 }]);
    const sig = sign(A.privateKey, TS, body);
    if (Buffer.from(sig, 'base64').length >= 70) continue;
    found += 1;
    const { node, web } = await both({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sig, timestamp: TS, rawBody: body });
    assert.equal(node.ok, true);
    assert.equal(web.ok, true, `短い整数の署名を拒否した（${web.reason}）`);
  }
  assert.ok(found > 0, '短い整数の署名を作れなかった');
});

test('derSignatureToRaw: 64 byte の r||s を返し、崩れた DER は null', () => {
  const sig = Buffer.from(sign(A.privateKey, TS, BODY), 'base64');
  const raw = derSignatureToRaw(new Uint8Array(sig));
  assert.equal(raw.length, 64);
  assert.equal(derSignatureToRaw(new Uint8Array([0x31, 0x00])), null);
  assert.equal(derSignatureToRaw(new Uint8Array([...sig, 0x00])), null, '末尾の余り byte を許さない');
  assert.equal(base64ToBytes('@@@'), null);
});

test('失敗理由に鍵・署名・timestamp の値を含めない', async () => {
  const sig = sign(B.privateKey, TS, BODY);
  const r = await verifySendgridEventWebhookSignatureWebCrypto({ publicKeyBase64: A.publicKeyBase64, signatureBase64: sig, timestamp: TS, rawBody: BODY, nowMs: NOW_MS });
  const s = JSON.stringify(r);
  assert.ok(!s.includes(sig) && !s.includes(A.publicKeyBase64) && !s.includes(TS));
});
