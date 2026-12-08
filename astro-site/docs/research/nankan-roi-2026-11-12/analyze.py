#!/usr/bin/env python3
"""南関馬単 11 月と 12 月の回収率の独立再計算と要因分解（読み取りだけ・MK 2026-12-08）。

AK の判定・集計コードを使わない別実装。入力:
  - 買い目: AK 予想ファイルの git 履歴で「発走時刻より前の最後の版」（結果判定の監査 rows_umatan_nankan.json の preCommit・preLines）
  - 結果・払戻・確定人気: keiba-data-shared origin/main の nankan/results（払戻表が正）
  - 発走前の指数: 発走前の版の予想ファイルの sourceComputerIndex（なければ computerIndex）
  - 同じ条件の作り直し: replay.mjs の出力（独自指数あり / なし）
使い方:
  python3 analyze.py --ak <AK の checkout> --kds ~/Projects/keiba-data-shared \
     --audit ~/Projects/ak-revival/judgment-audit/rows_umatan_nankan.json \
     --replay ~/Projects/ak-revival/roi-nov-dec/replay_lines.json --out <出力ディレクトリ>
出力: races_novdec.json（レースごとの全項目）・summary.json・summary.md（表）
"""
import argparse, json, os, re, subprocess, statistics, collections, random

ap = argparse.ArgumentParser()
ap.add_argument('--ak', required=True)
ap.add_argument('--kds', required=True)
ap.add_argument('--audit', required=True)
ap.add_argument('--replay')
ap.add_argument('--out', help='出力ディレクトリ（--prep のときは不要）')
ap.add_argument('--from', dest='dfrom', default='2026-11-01')
ap.add_argument('--prep', help='replay.mjs の入力（レースごとの発走前の版と時刻）をこのパスに書いて終わる')
args = ap.parse_args()

SLUG = {'大井': 'ooi', '川崎': 'kawasaki', '船橋': 'funabashi', '浦和': 'urawa'}
CODE = {'大井': 'OOI', '川崎': 'KAW', '船橋': 'FUN', '浦和': 'URA'}
OWN_INDEX_START = '2026-11-28'   # scripts/lib/ownIndexApply.mjs
SIM_TIERS = [10, 18, 26, 34]; SIM_FLOOR = 125  # src/lib/results/simulatedRecoveryV2.js（ak-sim-v2）


def git_json(repo, spec):
    r = subprocess.run(['git', '-C', repo, 'show', spec], capture_output=True)
    if r.returncode != 0:
        return None
    try:
        return json.loads(r.stdout)
    except Exception:
        return None


def git_out(repo, *a):
    return subprocess.run(['git', '-C', repo, *a], capture_output=True, text=True).stdout


# ── 買い目の解釈（正本 BET_POINT_LOGIC.md 2026-11-06・MAIN_RACE_BETTING.md）
def nums(s):
    return [int(x) for x in re.split(r'[.,・]', s) if x.strip().isdigit()]


def parse_line(line):
    m = re.match(r'^\s*(\d+)\s*([\-↔⇔→])\s*(.+)$', str(line))
    if not m:
        return None
    axis, sep, rest = int(m[1]), m[2], m[3]
    osae = []
    for g in re.findall(r'[(（]抑え([^)）]*)[)）]', rest):
        osae += nums(g)
    main = nums(re.sub(r'[(（]抑え[^)）]*[)）]', '', rest))
    return {'axis': axis, 'oneWay': sep == '→', 'main': [x for x in main if x != axis], 'osae': [x for x in osae if x != axis]}


def tickets(lines, with_osae=True):
    """組 → 種類（'main' 本線 / 'osae' 抑え）。行をまたぐ同じ組は 1 点（本線を優先）"""
    t = {}
    for line in lines or []:
        p = parse_line(line)
        if not p:
            continue
        for kind, ps in (('main', p['main']), ('osae', p['osae'] if with_osae else [])):
            for n in ps:
                for c in ([(p['axis'], n)] if p['oneWay'] else [(p['axis'], n), (n, p['axis'])]):
                    if t.get(c) != 'main':
                        t[c] = kind
    return t


def payout_table(race):
    out = []
    for p in ((race or {}).get('payouts') or {}).get('umatan') or []:
        parts = re.split(r'\s*[-ー－→>]\s*', str(p.get('combination') or '').strip())
        try:
            a, b = int(parts[0]), int(parts[1])
        except Exception:
            continue
        y = str(p.get('payout', '')).replace(',', '').replace('円', '')
        if y.isdigit() and int(y) > 0:
            out.append(((a, b), int(y), p.get('popularity')))
    return out


def settle(lines, race, with_osae=True):
    t = tickets(lines, with_osae)
    m = [(c, y, pop) for c, y, pop in payout_table(race) if c in t]
    return {'hit': bool(m), 'payout': sum(y for _, y, _ in m), 'combos': [f'{c[0]}-{c[1]}' for c, _, _ in m],
            'kinds': [t[c] for c, _, _ in m], 'umatanPop': [pop for _, _, pop in m], 'points': len(t)}


# ── 入力
audit = [r for r in json.load(open(args.audit)) if r['date'] >= args.dfrom]
if args.prep:
    ct = {}
    for r in audit:
        if r['preCommit'] not in ct:
            ct[r['preCommit']] = int(git_out(args.ak, 'log', '-1', '--format=%ct', r['preCommit']).strip())
    json.dump([{'date': r['date'], 'venue': r['venue'], 'raceNumber': r['raceNumber'], 'preCommit': r['preCommit'],
                'preCommitTime': ct[r['preCommit']]} for r in audit], open(args.prep, 'w'), ensure_ascii=False)
    raise SystemExit(0)
replay = {}
if args.replay and os.path.exists(args.replay):
    for x in json.load(open(args.replay)):
        replay[(x['date'], x['venue'], x['raceNumber'])] = x

kds_cache, ak_cache = {}, {}
rows = []
for a in audit:
    date, venue, rn = a['date'], a['venue'], a['raceNumber']
    y, m, _ = date.split('-')
    rkey = (date, venue)
    if rkey not in kds_cache:
        kds_cache[rkey] = git_json(args.kds, f'origin/main:nankan/results/{y}/{m}/{date}-{CODE[venue]}.json')
    rdoc = kds_cache[rkey]
    race = next((r for r in (rdoc or {}).get('races', []) if int(re.sub(r'\D', '', str(r.get('raceNumber')))) == rn), None)
    pkey = (a['preCommit'], date, venue)
    if pkey not in ak_cache:
        ak_cache[pkey] = git_json(args.ak, f"{a['preCommit']}:astro-site/src/data/predictions/{date}-{SLUG[venue]}.json")
    pdoc = ak_cache[pkey]
    pr = next((p for p in (pdoc or {}).get('predictions', []) if int(re.sub(r'\D', '', str(p['raceInfo']['raceNumber']))) == rn), None)
    horses = (pr or {}).get('horses') or []
    lines = a['preLines']
    s = settle(lines, race)
    s_main = settle(lines, race, with_osae=False)
    res = (race or {}).get('results') or []
    rank_of = {int(h['number']): int(h['rank']) for h in res if str(h.get('rank', '')).isdigit()}
    pop_of = {int(h['number']): h.get('popularity') for h in res}
    r1 = [n for n, k in rank_of.items() if k == 1]
    r2 = [n for n, k in rank_of.items() if k == 2]
    role = {int(h['horseNumber']): h.get('role') for h in horses}
    ci = {int(h['horseNumber']): (h.get('sourceComputerIndex') if h.get('sourceComputerIndex') is not None else h.get('computerIndex')) for h in horses}
    ci_rank = {n: i + 1 for i, (n, _) in enumerate(sorted(((n, v) for n, v in ci.items() if isinstance(v, (int, float))), key=lambda x: (-x[1], x[0])))}
    t = tickets(lines)
    in_lines = {n for c in t for n in c}
    axes = {p['axis'] for p in (parse_line(l) for l in lines) if p}
    hm = next((n for n, r in role.items() if r == '本命'), None)
    tk = next((n for n, r in role.items() if r == '対抗'), None)
    one_way = any('→' in l for l in lines)
    # 外れの理由（1 着・2 着の馬が買い目のどこにいたか）
    reason = None
    if not s['hit'] and r1 and r2:
        w, s2 = r1[0], r2[0]
        if w not in in_lines and s2 not in in_lines: reason = '1着2着とも買い目の外'
        elif w not in in_lines: reason = '1着が買い目の外'
        elif s2 not in in_lines: reason = '2着が買い目の外'
        elif w not in axes and s2 not in axes: reason = '1着2着とも相手（軸が3着以下）'
        elif one_way and s2 in axes: reason = 'メインの裏目（相手→本命）'
        else: reason = 'その他'
    rp = replay.get((date, venue, rn)) or {}
    def rset(key):
        l = (rp.get('lines') or {}).get(key)
        return None if l is None else settle(l, race)
    pts_sim = None
    rows.append({
        'date': date, 'month': date[:7], 'venue': venue, 'raceNumber': rn, 'preCommit': a['preCommit'],
        'ownIndex': date >= OWN_INDEX_START, 'mainRace': one_way,
        'field': len(res) or len(horses), 'lines': lines, 'points': s['points'],
        'pointsMain': s_main['points'],
        'hit': s['hit'], 'payout': s['payout'], 'combos': s['combos'], 'hitKinds': s['kinds'], 'umatanPop': s['umatanPop'],
        'hitMainOnly': s_main['hit'], 'payoutMainOnly': s_main['payout'],
        'archiveHit': a['archiveHit'], 'archivePayout': a['archivePayout'],
        'rank1': r1, 'rank2': r2, 'pop1': pop_of.get(r1[0]) if r1 else None, 'pop2': pop_of.get(r2[0]) if r2 else None,
        'ciRank1': ci_rank.get(r1[0]) if r1 else None, 'ciRank2': ci_rank.get(r2[0]) if r2 else None,
        'role1': role.get(r1[0]) if r1 else None, 'role2': role.get(r2[0]) if r2 else None,
        'honmei': hm, 'taikou': tk, 'honmeiRank': rank_of.get(hm), 'taikouRank': rank_of.get(tk),
        'honmeiPop': pop_of.get(hm), 'honmeiCiRank': ci_rank.get(hm),
        'ciCoverage': sum(1 for v in ci.values() if isinstance(v, (int, float)) and v >= 10) / max(len(horses), 1),
        'nNone': sum(1 for r in role.values() if r == '無'),
        'missReason': reason,
        'resultSource': (race or {}).get('source'),
        'mkt': max([y for _, y, _ in payout_table(race)] or [0]),
        'replay': {k: rset(k) for k in ('actual', 'ownOn', 'ownOff')} if rp else None,
        'replayLinesSame': {k: ((rp.get('lines') or {}).get(k) == lines) for k in ('actual', 'ownOn', 'ownOff')} if rp else None,
    })

json.dump(rows, open(os.path.join(args.out, 'races_novdec.json'), 'w'), ensure_ascii=False, indent=0)


# ── 集計
def sim_v2(group):
    """ak-sim-v2 の再実装（日ごとに払戻を見て 10/18/26/34 点）"""
    days = collections.defaultdict(list)
    for r in group: days[r['date']].append(r)
    pts = 0; pay = 0; tiers = collections.Counter()
    for d, rs in days.items():
        P = sum(r['payout'] for r in rs); R = len(rs)
        n = next((t for t in reversed(SIM_TIERS[1:]) if P >= R * t * 100 * SIM_FLOOR / 100), SIM_TIERS[0])
        tiers[n] += 1; pts += R * n; pay += P
    return {'points': pts, 'investment': pts * 100, 'payout': pay, 'rate': round(pay / (pts * 100) * 100, 1) if pts else None,
            'tierDays': dict(sorted(tiers.items()))}


def summarize(group, key='payout', hitkey='hit'):
    R = len(group)
    if not R: return None
    hits = [r for r in group if r[hitkey]]
    pays = [r[key] for r in hits]
    pts = sum(r['points'] for r in group)
    P = sum(pays)
    return {
        'races': R, 'days': len({r['date'] for r in group}), 'hits': len(hits), 'hitRate': round(len(hits) / R * 100, 1),
        'payout': P, 'payoutPerRace': round(P / R), 'avgHitPayout': round(P / len(hits)) if hits else 0,
        'medianHitPayout': statistics.median(pays) if pays else 0,
        'hits5000plus': sum(1 for p in pays if p >= 5000), 'hits10000plus': sum(1 for p in pays if p >= 10000),
        'fixed10': {'investment': R * 1000, 'rate': round(P / (R * 1000) * 100, 1), 'profit': P - R * 1000},
        'delivered': {'points': pts, 'investment': pts * 100, 'rate': round(P / (pts * 100) * 100, 1), 'profit': P - pts * 100},
        'simV2': sim_v2(group),
    }


def by(group, f):
    d = collections.defaultdict(list)
    for r in group: d[f(r)].append(r)
    return {str(k): summarize(v) for k, v in sorted(d.items(), key=lambda x: str(x[0]))}


def rate(n, d):
    return round(n / d * 100, 1) if d else None


periods = {
    '2026-11': [r for r in rows if r['month'] == '2026-11'],
    '2026-12': [r for r in rows if r['month'] == '2026-12'],
    '11-02〜11-27（独自指数の前）': [r for r in rows if not r['ownIndex']],
    '11-30〜12-07（独自指数の後）': [r for r in rows if r['ownIndex']],
}
summary = {}
for name, g in periods.items():
    s = summarize(g)
    n = len(g)
    s['honmei'] = {'win': rate(sum(1 for r in g if r['honmeiRank'] == 1), n), 'top2': rate(sum(1 for r in g if r['honmeiRank'] in (1, 2)), n),
                   'top3': rate(sum(1 for r in g if r['honmeiRank'] in (1, 2, 3)), n)}
    s['taikou'] = {'win': rate(sum(1 for r in g if r['taikouRank'] == 1), n), 'top2': rate(sum(1 for r in g if r['taikouRank'] in (1, 2)), n)}
    s['honmeiOrTaikouTop2'] = rate(sum(1 for r in g if r['honmeiRank'] in (1, 2) or r['taikouRank'] in (1, 2)), n)
    s['honmeiTaikouOneTwo'] = rate(sum(1 for r in g if {r['honmeiRank'], r['taikouRank']} == {1, 2}), n)
    s['winnerRole'] = dict(collections.Counter(r['role1'] or '記録なし' for r in g))
    s['secondRole'] = dict(collections.Counter(r['role2'] or '記録なし' for r in g))
    s['nonePlaced'] = {'win': rate(sum(1 for r in g if r['role1'] in ('無', None)), n), 'second': rate(sum(1 for r in g if r['role2'] in ('無', None)), n)}
    hits = [r for r in g if r['hit']]
    s['hitByOsaeOnly'] = {'races': sum(1 for r in hits if not r['hitMainOnly']),
                          'payout': sum(r['payout'] for r in hits if not r['hitMainOnly'])}
    s['mainOnly'] = summarize(g, 'payoutMainOnly', 'hitMainOnly')
    s['missReasons'] = dict(collections.Counter(r['missReason'] for r in g if not r['hit']))
    s['winnerPop'] = dict(sorted(collections.Counter(('1' if r['pop1'] == 1 else '2' if r['pop1'] == 2 else '3' if r['pop1'] == 3 else '4-5' if r['pop1'] in (4, 5) else '6+') for r in g if r['pop1']).items()))
    s['winnerCiRank'] = dict(sorted(collections.Counter(('1' if r['ciRank1'] == 1 else '2' if r['ciRank1'] == 2 else '3' if r['ciRank1'] == 3 else '4-5' if r['ciRank1'] in (4, 5) else '6+') for r in g if r['ciRank1']).items()))
    s['hitUmatanPop'] = dict(sorted(collections.Counter(('1-3' if min(r['umatanPop'] or [99]) <= 3 else '4-10' if min(r['umatanPop'] or [99]) <= 10 else '11-20' if min(r['umatanPop'] or [99]) <= 20 else '21+') for r in hits).items()))
    s['payoutBands'] = dict(sorted(collections.Counter(('a <1000' if r['payout'] < 1000 else 'b 1000-2999' if r['payout'] < 3000 else 'c 3000-4999' if r['payout'] < 5000 else 'd 5000-9999' if r['payout'] < 10000 else 'e 10000+') for r in hits).items()))
    s['byVenue'] = by(g, lambda r: r['venue'])
    s['byField'] = by(g, lambda r: '〜10頭' if r['field'] <= 10 else '11〜12頭' if r['field'] <= 12 else '13頭〜')
    s['byPoints'] = by(g, lambda r: 'メイン' if r['mainRace'] else f"{r['points']}点")
    s['quality'] = {'ciCoverageMean': round(statistics.mean(r['ciCoverage'] for r in g), 3), 'nNoneMean': round(statistics.mean(r['nNone'] for r in g), 2),
                    'resultsMissing': sum(1 for r in g if not r['rank1']), 'judgeMismatch': sum(1 for r in g if r['hit'] != r['archiveHit'] or (r['hit'] and r['payout'] != r['archivePayout'])),
                    'resultSource': dict(collections.Counter(str(r['resultSource']) for r in g))}
    summary[name] = s

# 上位の高配当を除くと（11 月）
nov = sorted((r for r in periods['2026-11'] if r['hit']), key=lambda r: -r['payout'])
excl = {}
for k in (1, 3, 5, 10):
    keep_ids = {id(r) for r in nov[:k]}
    g = [dict(r, payout=0, hit=False) if id(r) in keep_ids else r for r in periods['2026-11']]
    sm = summarize(g)
    excl[f'top{k}'] = {'removedPayout': sum(r['payout'] for r in nov[:k]), 'simV2': sm['simV2']['rate'], 'fixed10': sm['fixed10']['rate']}
summary['novExcludingTopHits'] = excl
summary['novTopHits'] = [{'date': r['date'], 'venue': r['venue'], 'R': r['raceNumber'], 'payout': r['payout'], 'combos': r['combos'], 'kinds': r['hitKinds']} for r in nov[:10]]

# 同じ条件の作り直し（replay）
if replay:
    rep = {}
    for name, g in periods.items():
        gg = [r for r in g if r['replay']]
        out = {'races': len(gg)}
        for k in ('actual', 'ownOn', 'ownOff'):
            vv = [r['replay'][k] for r in gg if r['replay'][k] is not None]
            out[k] = {'races': len(vv), 'sameAsPublished': sum(1 for r in gg if r['replayLinesSame'][k]),
                      'hits': sum(1 for v in vv if v['hit']), 'payout': sum(v['payout'] for v in vv),
                      'hitRate': rate(sum(1 for v in vv if v['hit']), len(vv)),
                      'fixed10': rate(sum(v['payout'] for v in vv), len(vv) * 1000)}
            # sim-v2 も同じ規則で
            fake = [dict(date=r['date'], payout=r['replay'][k]['payout']) for r in gg if r['replay'][k] is not None]
            out[k]['simV2'] = sim_v2(fake)['rate'] if fake else None
        rep[name] = out
    summary['replay'] = rep

# 11-02〜11-05 は Premium に抑えを表示する前（PR #868 の本番反映 2026-11-06 06:05 JST）。その 4 日を本線だけで数えた 11 月
nov = periods['2026-11']
asdeliv = [dict(r, payout=r['payoutMainOnly'] if r['date'] < '2026-11-06' else r['payout'],
                hit=r['hitMainOnly'] if r['date'] < '2026-11-06' else r['hit']) for r in nov]
sd = summarize(asdeliv)
summary['novAsDisplayed'] = {'simV2': sd['simV2']['rate'], 'fixed10': sd['fixed10']['rate'], 'payout': sd['payout'],
                             'osaeOnlyBefore1106': [{'date': r['date'], 'R': r['raceNumber'], 'payout': r['payout']} for r in nov if r['date'] < '2026-11-06' and r['hit'] and not r['hitMainOnly']]}

# 当たった組の軸（本命・対抗が 1 着か 2 着か）と、本命・対抗の 1 着別の払戻
for name in ('2026-11', '2026-12'):
    g = periods[name]
    ax = collections.defaultdict(lambda: [0, 0])
    for r in g:
        if not r['hit']: continue
        a1, a2 = map(int, r['combos'][0].split('-'))
        k = '本命が1着' if a1 == r['honmei'] else '本命が2着' if a2 == r['honmei'] else '対抗が1着' if a1 == r['taikou'] else '対抗が2着' if a2 == r['taikou'] else 'その他'
        ax[k][0] += 1; ax[k][1] += r['payout']
    summary[name]['hitAxis'] = {k: {'hits': v[0], 'payout': v[1]} for k, v in ax.items()}
    big = [r for r in g if r['mkt'] >= 5000]
    summary[name]['bigRaces'] = {'races': len(big), 'axisTop2': sum(1 for r in big if r['honmeiRank'] in (1, 2) or r['taikouRank'] in (1, 2)),
                                 'caught': sum(1 for r in big if r['hit']), 'missReasons': dict(collections.Counter(r['missReason'] for r in big if not r['hit'])),
                                 'list': [{'date': r['date'], 'R': r['raceNumber'], 'umatan': r['mkt'], 'first': r['rank1'], 'second': r['rank2'], 'roles': [r['role1'], r['role2']],
                                           'pops': [r['pop1'], r['pop2']], 'hit': r['hit']} for r in big] if name == '2026-12' else None}
    summary[name]['payoutFromHits5000plus'] = sum(r['payout'] for r in g if r['hit'] and r['payout'] >= 5000)

# 独自指数あり / なしの差（同じレース同士・300R）。差の幅はレースを引き直す bootstrap（5,000 回・seed 1）
if replay:
    d = [r['replay']['ownOn']['payout'] - r['replay']['ownOff']['payout'] for r in rows if r['replay']]
    random.seed(1)
    bs = sorted(sum(random.choice(d) for _ in d) / len(d) for _ in range(5000))
    summary['ownIndexPaired'] = {'races': len(d), 'sumDiff': sum(d), 'perRace': round(sum(d) / len(d)), 'ci95PerRace': [round(bs[124]), round(bs[-125])],
                                 'racesDiffer': [{'date': r['date'], 'R': r['raceNumber'], 'on': r['replay']['ownOn']['payout'], 'off': r['replay']['ownOff']['payout']}
                                                 for r in rows if r['replay'] and r['replay']['ownOn']['payout'] != r['replay']['ownOff']['payout']]}

json.dump(summary, open(os.path.join(args.out, 'summary.json'), 'w'), ensure_ascii=False, indent=1)
print(json.dumps({k: {kk: summary[k][kk] for kk in ('races', 'hits', 'hitRate', 'payout', 'payoutPerRace', 'avgHitPayout', 'medianHitPayout', 'fixed10', 'delivered', 'simV2')} for k in periods}, ensure_ascii=False, indent=1))
