/**
 * 会員ページの馬単の買い目の表示行（本線の行＋「抑え」の行）。2026-12-08 MK 承認「抑え表示 ok」。
 *
 * 実績の的中は本線＋抑えで数える（2026-11-06 MK・checkUmatanHitWithOsae）。会員が画面で見る買い目も
 * 同じ組にそろえるため、保存 bettingLines.umatan の (抑え…) を本線の行から外し、「抑え」の行として出す。
 * 正本 astro-site/docs/BET_POINT_LOGIC.md「2026-12-08: 会員ページの表示と判定を一致させた」。
 *
 * - 全行の抑えが同じ（今の買い目はすべてこの形）なら、本線の行のあとに「抑え」の行を 1 つ。
 * - 行ごとに抑えが違えば、その行の直後にその行の抑え。
 * - 保存文字列は書き換えない。無料・ゲストのページでは使わない（無料は従来どおり抑えを伏せる）。
 */
const OSAE_RE = /[(（]抑え([^)）]*)[)）]/g;

/** 行から抑えを外した本線の表記（区切り記号・軸・相手はそのまま） */
export function stripUmatanOsae(line) {
  return String(line ?? '').replace(OSAE_RE, '').trim();
}

/** 行の抑えの馬番（書かれた順・重複なし） */
export function umatanOsaeNumbers(line) {
  const out = [];
  for (const m of String(line ?? '').matchAll(OSAE_RE)) {
    for (const v of m[1].split('.')) {
      const n = parseInt(v, 10);
      if (Number.isFinite(n) && !out.includes(n)) out.push(n);
    }
  }
  return out;
}

/**
 * 表示行。{ type: 'line', line（保存文字列）, text（本線の表記） } と { type: 'osae', numbers }。
 * 'osae' の行は、直前の 'osae' の行より後のすべての 'line' の行に付く。
 */
export function umatanDisplayRows(lines) {
  const list = (Array.isArray(lines) ? lines : []).filter(Boolean).map(String);
  const osaeOf = list.map(umatanOsaeNumbers);
  const key = (nums) => nums.join('.');
  const shared = list.length > 0 && osaeOf.every((nums) => key(nums) === key(osaeOf[0]));
  const rows = [];
  list.forEach((line, i) => {
    rows.push({ type: 'line', line, text: stripUmatanOsae(line) });
    if (!shared && osaeOf[i].length > 0) rows.push({ type: 'osae', numbers: osaeOf[i] });
  });
  if (shared && osaeOf[0].length > 0) rows.push({ type: 'osae', numbers: osaeOf[0] });
  return rows;
}

/**
 * 表示行から読み取れる馬単の組（"1着>2着" の Set）。会員が画面で見る組＝実績で数える組の確認に使う。
 * 'osae' の行の馬は、その行が付く本線の行の相手として読む（区切り記号の向きは本線の行と同じ）。
 */
export function ticketsFromDisplayRows(rows) {
  const tickets = new Set();
  let pending = [];
  const add = (text, extra) => {
    const m = String(text).match(/^(\d+)([\-↔⇔→])(.*)$/);
    if (!m) return;
    const axis = parseInt(m[1], 10);
    const partners = m[3].split('.').map((v) => parseInt(v, 10)).filter((n) => Number.isFinite(n));
    for (const n of [...partners, ...extra]) {
      if (n === axis) continue;
      tickets.add(`${axis}>${n}`);
      if (m[2] !== '→') tickets.add(`${n}>${axis}`);
    }
  };
  for (const row of rows || []) {
    if (row.type === 'line') {
      add(row.text, []);
      pending.push(row.text);
    } else if (row.type === 'osae') {
      for (const text of pending) add(text, row.numbers);
      pending = [];
    }
  }
  return tickets;
}
