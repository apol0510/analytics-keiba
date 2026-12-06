/**
 * verifiedTotals.js — 結果を照合したレース数の合計（中央 + 南関）。純関数・依存なし。
 * 入力は src/data/archiveResults.json（南関）と archiveResultsJra.json（中央）の配列。
 * トップ・/technology/ の「全レース実測」の母数として、取込のたびにビルドで更新される。
 */
export function verifiedRaceTotal(...archives) {
  let races = 0;
  for (const days of archives) {
    if (!Array.isArray(days)) continue;
    for (const d of days) {
      const n = Number(d?.totalRaces);
      if (Number.isFinite(n) && n > 0) races += n;
    }
  }
  return races;
}
