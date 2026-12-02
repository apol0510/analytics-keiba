/** テスト用: ローカルの redis-server を起動し、最小の RESP クライアントで cmd(args) を返す（無ければ skip） */
import { before, after } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';

export function useTestRedis() {
  const hasRedis = spawnSync('redis-server', ['--version']).status === 0;
  const PORT = 16000 + Math.floor(Math.random() * 2000);
  let server;
  let sock;
  const queue = [];
  let buf = Buffer.alloc(0);

  function encode(args) {
    let s = `*${args.length}\r\n`;
    for (const a of args) { const b = Buffer.from(String(a)); s += `$${b.length}\r\n${b}\r\n`; }
    return s;
  }
  function parse(b, i = 0) {
    const t = String.fromCharCode(b[i]);
    const end = b.indexOf('\r\n', i);
    if (end < 0) return null;
    const line = b.toString('utf8', i + 1, end);
    if (t === '+') return [line, end + 2];
    if (t === '-') return [new Error(line), end + 2];
    if (t === ':') return [Number(line), end + 2];
    if (t === '$') {
      const n = Number(line);
      if (n < 0) return [null, end + 2];
      if (b.length < end + 2 + n + 2) return null;
      return [b.toString('utf8', end + 2, end + 2 + n), end + 4 + n];
    }
    if (t === '*') {
      const n = Number(line);
      if (n < 0) return [null, end + 2];
      const out = [];
      let j = end + 2;
      for (let x = 0; x < n; x++) { const r = parse(b, j); if (!r) return null; out.push(r[0]); j = r[1]; }
      return [out, j];
    }
    throw new Error('resp');
  }
  const cmd = (args) => new Promise((resolve, reject) => { queue.push({ resolve, reject }); sock.write(encode(args)); });

  before(async () => {
    if (!hasRedis) return;
    server = spawn('redis-server', ['--port', String(PORT), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
    for (let i = 0; i < 50; i++) {
      try {
        sock = await new Promise((res, rej) => { const s = net.connect(PORT, '127.0.0.1', () => res(s)); s.on('error', rej); });
        break;
      } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        const r = parse(buf);
        if (!r) break;
        buf = buf.subarray(r[1]);
        const q = queue.shift();
        if (r[0] instanceof Error) q.reject(r[0]); else q.resolve(r[0]);
      }
    });
  });
  after(() => { sock?.destroy(); server?.kill(); });

  return { hasRedis, cmd, opts: { skip: !hasRedis && 'redis-server が無い' } };
}
