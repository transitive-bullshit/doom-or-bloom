"""Plot saved simulation map exports, optionally comparing the same people.

python3 scripts/compare-personas.py before.json [after.json] -o map.png > stats.json
Requires matplotlib and numpy. Input rows follow docs/research/refresh/2026-12-24.json.
"""
import argparse
import json
from datetime import datetime
from pathlib import Path

import matplotlib
import numpy as np

matplotlib.use('Agg')
from matplotlib import pyplot as plt


def load(path):
    rows = json.loads(path.read_text())
    indexed = {row['slug']: row for row in rows}
    if not rows or len(indexed) != len(rows):
        raise ValueError(f'Empty or duplicate profiles in {path}')
    for row in rows:
        if not row['run'] or type(row['featured']) is not bool:
            raise ValueError(f"Invalid metadata for {row['slug']}")
        if not all(type(row[k]) in (int, float) and 0 <= row[k] <= 1 for k in 'xy'):
            raise ValueError(f"Unplaced or invalid point for {row['slug']}")
        if not datetime.fromisoformat(row['generated']).tzinfo:
            raise ValueError('Run dates must include time zones')
    return indexed


def describe(points):
    x, y = points.T
    return dict(mean=points.mean(0).tolist(), median=np.median(points, 0).tolist(),
                quartiles=np.percentile(points, [25, 75], axis=0).tolist(),
                correlation=float(np.corrcoef(x, y)[0, 1]) if x.std() and y.std() else None)


def compare(slugs, old, new):
    delta = new - old
    distances = np.linalg.norm(delta, axis=1)
    q1, median, q3 = np.percentile(distances, [25, 50, 75])
    fence = q3 + 1.5 * (q3 - q1)
    return dict(mean_delta=delta.mean(0).tolist(), median_delta=np.median(delta, 0).tolist(),
                increased=(delta > 0).sum(0).tolist(), decreased=(delta < 0).sum(0).tolist(),
                median_distance=median, upper_tukey_fence=fence,
                changes=[dict(slug=slugs[i], delta=delta[i].tolist(),
                              distance=distances[i], outlier=bool(distances[i] > fence))
                         for i in np.argsort(-distances)])


ink, muted, paper = '#192C35', '#455B64', '#F8F7F2'


def panel(ax, title, points, featured):
    ax.set(xlim=(-.02, 1.02), ylim=(-.02, 1.02), facecolor='#FFFFFF')
    ticks = [0, .25, .5, .75, 1]
    ax.set_xticks(ticks, ['0   Doom', '.25', '.50', '.75', 'Bloom   1'])
    ax.set_yticks(ticks, ['0', '.25', '.50', '.75', '1'])
    ax.tick_params(length=0, colors=muted, pad=8)
    ax.spines[:].set_visible(False)
    ax.set_axisbelow(True)
    ax.grid(color='#E3E9E7')
    ax.axvline(.5, color='#84949A', lw=1, ls='--')
    ax.axhline(.5, color='#84949A', lw=1, ls='--')
    ax.set_title(title, color=ink, fontsize=15, weight='bold', loc='left', pad=14)
    ax.scatter(*points.T, color='#156F76' if featured else '#4259AD',
               s=76 if featured else 48, alpha=.8, edgecolor='white', lw=.85)
    x, y = points.mean(0)
    ax.scatter(x, y, color='#D74B15', marker='D', s=100, edgecolor='white', lw=1.4)
    ax.text(.5, -.16, f'Mean outlook  {x:.3f}      Mean transformation  {y:.3f}',
            color=muted, fontsize=11, ha='center', transform=ax.transAxes)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('before', type=Path)
    parser.add_argument('after', nargs='?', type=Path)
    parser.add_argument('--incremental', action='store_true',
                        help='Allow unchanged selections and report them separately')
    parser.add_argument('-o', '--output', type=Path, required=True)
    args = parser.parse_args()
    before = load(args.before)
    after = load(args.after) if args.after else None
    if after:
        if before.keys() - after.keys():
            raise ValueError('New export is missing baseline profiles')
        for slug, old in before.items():
            new = after[slug]
            if args.incremental and new['run'] == old['run']:
                if any(old[k] != new[k] for k in ('x', 'y', 'generated')):
                    raise ValueError(f'Inconsistent frozen selection for {slug}')
                continue
            if (old['run'] == new['run'] or datetime.fromisoformat(new['generated'])
                    <= datetime.fromisoformat(old['generated'])):
                raise ValueError(f'No new simulation for {slug}')

    fig, axes = plt.subplots(2 if after else 1, 2, figsize=(14, 13 if after else 7.6),
                             squeeze=False, facecolor=paper)
    fig.subplots_adjust(left=.085, right=.96, bottom=.125 if after else .18,
                        top=.855 if after else .76, wspace=.18, hspace=.43)
    title = 'Before and after the refresh' if after else 'Published baseline'
    fig.text(.055, .955 if after else .93, 'DOOM OR BLOOM     /     SIMULATED PROFILES',
             fontsize=11, weight='bold', color='#156F76')
    fig.text(.055, .91 if after else .855, title, color=ink, fontsize=27, weight='bold')
    fig.text(.96, .91 if after else .86, '◆  Cohort mean', color='#B34013', ha='right', fontsize=12)
    stats = {'axes': ['outlook', 'transformation']}
    if after:
        stats['new_profiles'] = sorted(after.keys() - before.keys())
        stats['unchanged_selections'] = sorted(
            slug for slug in before if before[slug]['run'] == after[slug]['run'])
    for index, label in enumerate(['Featured', 'All profiles']):
        slugs = [slug for slug, row in before.items() if index or row['featured']]
        if not slugs:
            raise ValueError('Missing featured cohort')
        def points(rows):
            return np.array([[rows[s]['x'], rows[s]['y']] for s in slugs], dtype=float)

        original = points(before)
        stats[label] = dict(count=len(slugs), before=describe(original))
        caption = f'{label}  ·  {len(slugs)}'
        if after:
            updated = points(after)
            matched = [s for s in slugs if before[s]['run'] != after[s]['run']]
            changed = [i for i, s in enumerate(slugs) if before[s]['run'] != after[s]['run']]
            stats[label].update(after=describe(updated), refreshed=len(matched),
                                paired=compare(matched, original[changed], updated[changed])
                                if matched else None)
            panel(axes[index, 0], 'Before   /   ' + caption, original, not index)
            panel(axes[index, 1], 'After   /   ' + caption, updated, not index)
            if index and stats['new_profiles']:
                ax = axes[index, 1]
                new_points = np.array(
                    [[after[s]['x'], after[s]['y']] for s in stats['new_profiles']])
                ax.scatter(*new_points.T, marker='*', color='#972E65', s=240,
                           edgecolor='white', lw=1, zorder=6)
                ax.set_title(f'After   /   {caption} paired + {len(new_points)} new',
                             loc='left', fontsize=15, weight='bold', color=ink)
                note = ('New  ·  ' + stats['new_profiles'][0] if len(new_points) == 1
                        else f'{len(new_points)} new profiles')
                ax.text(.965, .08, '★  ' + note, ha='right', color='#972E65',
                        transform=ax.transAxes, fontsize=11)
        else:
            panel(axes[0, index], caption, original, not index)

    for ax in axes[:, 0]:
        ax.set_ylabel('Scale of transformation', color=muted, fontsize=12, labelpad=10)
    dates = sorted(row['generated'][:10] for row in before.values())
    note = f'Baseline runs {dates[0]} to {dates[-1]}.  '
    if after:
        current = sorted(after[s]['generated'][:10] for s in before)
        note += f'After {current[0]}.  ' if current[0] == current[-1] else f'After {current[0]} to {current[-1]}.  '
    note += 'Means use the baseline cohort.  Scores use linear axes.'
    fig.text(.055, .035, note, fontsize=10, color=muted)
    fig.savefig(args.output, dpi=160)
    print(json.dumps(stats, indent=2, allow_nan=False))


if __name__ == '__main__':
    main()
