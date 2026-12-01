"""Restore the pinned Table keyboard comparison Git objects."""
import gzip
import hashlib
import json
import os
import subprocess
import tempfile
from pathlib import Path

source_dir = Path(__file__).resolve().parent
manifest = json.loads((source_dir / 'manifest.json').read_text(encoding='utf-8'))
restored = []
with tempfile.TemporaryDirectory(prefix='rector-reference-index-') as temporary:
    environment = os.environ.copy()
    environment['GIT_INDEX_FILE'] = str(Path(temporary) / 'index')
    environment['GIT_NO_REPLACE_OBJECTS'] = '1'

    def git(*args, data=None):
        return subprocess.check_output(['git', *args], input=data, env=environment).decode().strip()

    for record in manifest['preservedSources']:
        patch = gzip.decompress((source_dir / record['patch']).read_bytes())
        assert hashlib.sha256(patch).hexdigest() == record['patchSha256']
        raw = record['rawCommit'].encode()
        assert hashlib.sha1(b'commit ' + str(len(raw)).encode() + b'\0' + raw).hexdigest() == record['sha']
        git('read-tree', manifest['base'])
        git('apply', '--cached', '--binary', '--whitespace=nowarn', '-', data=patch)
        assert git('write-tree') == record['tree']
        assert git('hash-object', '-w', '-t', 'commit', '--stdin', data=raw) == record['sha']
        restored.append(dict(sha=record['sha'], tree=record['tree']))
print(json.dumps(dict(base=manifest['base'], restored=restored, checkoutIndexAndRefsChanged=False), indent=2))
