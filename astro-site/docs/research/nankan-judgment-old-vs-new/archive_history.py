#!/usr/bin/env python3
"""使い方: python3 archive_history.py <AK checkout> <出力先>

AK 南関 馬単: 公開の実績（archiveResults.json）が、過去のレースについていつ書き換わったかを git 履歴でたどる（読み取りだけ）。

対象の履歴: 2026-05-19〜07-31 の系列（e015f703 の祖先）と、2026-08-01 以降の main（origin/main の祖先）。
（AK の git は 2026-08-01 に新しい起点 c2b9823f から始まり、それより前は e015f703 の系列に残る。2026-05-19 より前の履歴は git に無い）

出力:
  archive_history_changes.json … 既にあったレースの 的中・払戻・買い目 が変わった commit ごとの一覧
  archive_history_snapshots.json … 主な時点の、月ごとの 的中数・払戻合計（そのとき公開されていた実績）
"""
import json, subprocess, os, sys, hashlib, collections

AK = os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 else '~/Projects/analytics-keiba')
OUT = os.path.expanduser(sys.argv[2] if len(sys.argv) > 2 else '~/Projects/ak-revival/judgment-old-vs-new')
F = 'astro-site/src/data/archiveResults.json'


def git(*a):
    return subprocess.run(['git', '-C', AK, *a], capture_output=True, text=True, check=True).stdout


def commits():
    seen, out = set(), []
    for ref in ('e015f703', 'origin/main'):
        for line in git('log', '--reverse', '--format=%H %ct %cI %s', ref, '--', F).splitlines():
            h, ct, iso, subj = line.split(' ', 3)
            if h not in seen:
                seen.add(h); out.append((int(ct), h, iso, subj))
    return sorted(out)


def load(h):
    try:
        return json.loads(git('show', f'{h}:{F}'))
    except Exception:
        return None


def races_of(doc):
    out = {}
    for e in doc or []:
        d = e.get('date')
        for r in e.get('races') or []:
            v = r.get('venue') or e.get('venue') or ''
            rn = int(''.join(c for c in str(r.get('raceNumber')) if c.isdigit()) or 0)
            hit = bool(r.get('isHit', r.get('hit')))
            pay = (r.get('umatan') or {}).get('payout', r.get('payout'))
            lines = r.get('bettingLines') or []
            out[(d, v, rn)] = (hit, pay if hit else None, hashlib.md5(json.dumps(lines, ensure_ascii=False).encode()).hexdigest()[:8], lines)
    return out


def main():
    cs = commits()
    prev = None
    changes = []
    snaps = {}
    marks = {}
    for ct, h, iso, subj in cs:
        doc = load(h)
        if doc is None:
            continue
        cur = races_of(doc)
        if prev is not None:
            ev = []
            for k, (hit, pay, lh, lines) in cur.items():
                if k in prev:
                    ph, pp, plh, plines = prev[k]
                    if (ph, pp, plh) != (hit, pay, lh):
                        ev.append({'race': f'{k[0]} {k[1]} {k[2]}R', 'before': {'hit': ph, 'payout': pp, 'lines': plines},
                                   'after': {'hit': hit, 'payout': pay, 'lines': lines},
                                   'linesChanged': plh != lh})
            if ev:
                changes.append({'commit': h[:8], 'at': iso, 'subject': subj[:140], 'nRaces': len(ev),
                                'hitToMiss': sum(1 for e in ev if e['before']['hit'] and not e['after']['hit']),
                                'missToHit': sum(1 for e in ev if not e['before']['hit'] and e['after']['hit']),
                                'payoutOnly': sum(1 for e in ev if e['before']['hit'] == e['after']['hit'] and not e['linesChanged']),
                                'linesChanged': sum(1 for e in ev if e['linesChanged']),
                                'races': ev})
        # 月ごとの集計（そのときの公開の実績）
        agg = collections.defaultdict(lambda: [0, 0, 0])
        for (d, v, rn), (hit, pay, lh, lines) in cur.items():
            a = agg[d[:7]]
            a[0] += 1; a[1] += int(hit); a[2] += int(pay or 0) if hit else 0
        snaps[h[:8]] = {'at': iso, 'subject': subj[:100], 'byMonth': {m: {'races': x[0], 'hits': x[1], 'payout': x[2]} for m, x in sorted(agg.items())}}
        prev = cur
    json.dump(changes, open(os.path.join(OUT, 'archive_history_changes.json'), 'w'), ensure_ascii=False, indent=1)
    keep = {}
    big = [c['commit'] for c in changes if c['nRaces'] >= 5]
    for c in big:
        idx = [k for k in snaps].index(c)
        keys = list(snaps)
        keep[keys[idx - 1]] = snaps[keys[idx - 1]]
        keep[c] = snaps[c]
    keep[list(snaps)[-1]] = snaps[list(snaps)[-1]]
    json.dump(keep, open(os.path.join(OUT, 'archive_history_snapshots.json'), 'w'), ensure_ascii=False, indent=1)
    for c in changes:
        if c['nRaces'] >= 1:
            print(c['commit'], c['at'][:16], f"n={c['nRaces']} hit→miss={c['hitToMiss']} miss→hit={c['missToHit']} payOnly={c['payoutOnly']} lines={c['linesChanged']}", c['subject'][:80])


if __name__ == '__main__':
    main()
