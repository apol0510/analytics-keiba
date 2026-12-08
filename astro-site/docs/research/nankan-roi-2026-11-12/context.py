#!/usr/bin/env python3
"""月ごとの背景（読み取りだけ）: 4〜12 月の各月で
  - レース全体の馬単の配当（予想に関係ない・keiba-data-shared の払戻表）: 平均・中央値・1 番人気の勝率・5,000 円以上の割合
  - 馬単の配当が 5,000 円以上だったレースで、本命か対抗が 2 着以内に入った数と、的中した数（結果判定の監査の行）
  - 本命の 1 着率・2 着以内率、対抗の 1 着率
使い方: python3 context.py --kds ~/Projects/keiba-data-shared --audit ~/Projects/ak-revival/judgment-audit/rows_umatan_nankan.json > context.json
"""
import argparse, json, subprocess, re, statistics, collections
ap = argparse.ArgumentParser(); ap.add_argument('--kds', required=True); ap.add_argument('--audit', required=True); a = ap.parse_args()
FROM = '2026-04-15'
def git(*x): return subprocess.run(['git', '-C', a.kds, *x], capture_output=True, text=True).stdout
mk = collections.defaultdict(list)
for f in git('ls-tree', '-r', '--name-only', 'origin/main', 'nankan/results/2026/').split():
    m = re.search(r'(2026-\d\d-\d\d)-[A-Z]{3}\.json$', f)
    if not m or m[1] < FROM: continue
    d = json.loads(subprocess.run(['git', '-C', a.kds, 'show', 'origin/main:' + f], capture_output=True).stdout)
    for race in d.get('races', []):
        ys = [int(str(p['payout']).replace(',', '')) for p in (race.get('payouts') or {}).get('umatan') or [] if str(p.get('payout', '')).replace(',', '').isdigit()]
        fav = [h for h in race.get('results') or [] if h.get('popularity') == 1]
        if ys: mk[m[1][:7]].append({'pay': max(ys), 'favWin': bool(fav and str(fav[0].get('rank')) == '1')})
market = {}
for m, v in sorted(mk.items()):
    p = [x['pay'] for x in v]
    market[m] = {'races': len(v), 'mean': round(statistics.mean(p)), 'median': statistics.median(p), 'favWinPct': round(sum(x['favWin'] for x in v) / len(v) * 100, 1),
                 'pct5000plus': round(sum(1 for x in p if x >= 5000) / len(p) * 100, 1), 'pct10000plus': round(sum(1 for x in p if x >= 10000) / len(p) * 100, 1)}
rows = [r for r in json.load(open(a.audit)) if r['date'] >= FROM and r.get('status') != 'no_result']
by = collections.defaultdict(list)
for r in rows: by[r['date'][:7]].append(r)
def top(r): ys = [int(x.split(':')[1]) for x in r.get('payoutTable') or []]; return max(ys) if ys else 0
ak = {}
for m, g in sorted(by.items()):
    gp = [r for r in g if r.get('honmei') and r.get('rank1') and r.get('rank2')]
    if not gp: continue
    t2 = lambda r, n: n is not None and int(n) in r['rank1'] + r['rank2']
    big = [r for r in gp if top(r) >= 5000]
    ak[m] = {'races': len(gp), 'big': len(big), 'bigAxisTop2': sum(1 for r in big if t2(r, r['honmei']) or t2(r, r.get('taikou'))), 'bigCaught': sum(1 for r in big if r['archiveHit']),
             'hits5000Per100R': round(sum(1 for r in gp if r['archiveHit'] and (r['archivePayout'] or 0) >= 5000) / len(gp) * 100, 1),
             'honmeiWin': round(sum(1 for r in gp if int(r['honmei']) in r['rank1']) / len(gp) * 100, 1),
             'honmeiTop2': round(sum(1 for r in gp if t2(r, r['honmei'])) / len(gp) * 100, 1),
             'taikouWin': round(sum(1 for r in gp if r.get('taikou') and int(r['taikou']) in r['rank1']) / len(gp) * 100, 1)}
print(json.dumps({'market': market, 'ak': ak}, ensure_ascii=False, indent=1))
