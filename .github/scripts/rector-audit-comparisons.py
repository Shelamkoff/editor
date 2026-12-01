"""Run one complete shard of the Rector maintained comparison registry."""

import argparse
import importlib.util
import json
import os
import signal
import subprocess
import tarfile
import time
from functools import lru_cache
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('shard', type=int)
    parser.add_argument('count', type=int)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    assert 0 <= args.shard < args.count
    source = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
    assert source == os.environ['AUDIT_SOURCE']
    assert not subprocess.check_output(['git', 'status', '--porcelain'], text=True)
    checkpoint = Path('scripts/parity/checkpoints/2026-11-05/audit-completion')
    with tarfile.open(checkpoint / 'execution.tar.gz') as archive:
        previous = json.load(archive.extractfile('corpora/manifest.json'))
    files = previous['files']
    assert len(set(files)) == len(files) == 100
    modules = importlib.util.spec_from_file_location('completeness', checkpoint / 'review.py')
    reviewer = importlib.util.module_from_spec(modules)
    modules.loader.exec_module(reviewer)
    reviewer.CANDIDATE = source
    reviewer.git_bytes = lru_cache(maxsize=None)(reviewer.git_bytes)

    suite = files[args.shard::args.count]
    manifest = {'source': source, 'shard': args.shard, 'shards': args.count, 'files': suite, 'results': []}
    durations = {row['file']: row['durationMs'] for row in previous['results']}
    for name in sorted(suite, key=lambda path: durations[path], reverse=True):
        started = time.monotonic()
        output = args.out / (name + '.json')
        error_log = args.out / (name + '.stderr')
        timed_out = False
        with output.open('w') as stdout, error_log.open('w') as stderr:
            command = ['node', 'scripts/parity/' + name]
            process = subprocess.Popen(command, stdout=stdout, stderr=stderr, start_new_session=True)
            try:
                code = process.wait(timeout=1200)
            except subprocess.TimeoutExpired:
                timed_out = True
                os.killpg(process.pid, signal.SIGTERM)
                try:
                    code = process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    os.killpg(process.pid, signal.SIGKILL)
                    code = process.wait()
        row = dict(file=name, processExit=code, timedOut=timed_out,
                   seconds=round(time.monotonic() - started, 2), currentPass=False)
        try:
            assert not timed_out and code in (0, 1)
            report = json.loads(output.read_text())
            row.update(reviewer.corpus(name, report))
            if code == 1:
                historical = [result for result in report['results']
                              if result.get('source') not in (None, 'candidate')]
                differences = reviewer.historical_differences(historical)
                assert differences > 0, 'Nonzero exit is not explained by a historical result'
                row['historicalDifferences'] = differences
            row['reportSha256'] = reviewer.digest(output.read_bytes())
            row['currentPass'] = True
        except (AssertionError, KeyError, TypeError, ValueError, OSError) as exc:
            row['validationError'] = f'{type(exc).__name__}: {exc}'
        print('CORPUS ' + json.dumps(row), flush=True)
        manifest['results'].append(row)
        (args.out / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    manifest['sourceAfter'] = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
    manifest['sourceUnchanged'] = manifest['sourceAfter'] == source and not subprocess.check_output(
        ['git', 'status', '--porcelain'], text=True)
    manifest['passed'] = manifest['sourceUnchanged'] and all(row['currentPass'] for row in manifest['results'])
    (args.out / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print('SHARD ' + json.dumps(manifest), flush=True)
    return 0 if manifest['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
