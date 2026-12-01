"""Summarize verified structural observations on one audited editor commit."""

import json
from pathlib import Path
import sys

artifact = Path(sys.argv[1])
source = sys.argv[2]


def read(name):
    return json.loads((artifact / (name + '.json')).read_text())


roundtrip = read('roundtrip')
html = read('html-layers')
canonical = read('canonical-results')
review = read('structural-review')
structural = read('structural/results')
assert roundtrip['headBefore'] == roundtrip['headAfter'] == html['head'] == source
assert html['productionSource']['sha'] == canonical['sources'][1]['head'] == review['candidate'] == source
assert roundtrip['sourceUnchanged'] and roundtrip['sourceIdentityVerified']
assert html['sourceUnchanged'] and canonical['sourceUnchanged'] and review['status'] == 'PASS'
assert not roundtrip['requestedFilter'] and html['kindFilter'] is None
cases = next(row['cases'] for row in roundtrip['results'] if row['source'] == 'candidate')
assert len(roundtrip['selectedCaseIds']) == len(cases) == len(html['results']) == 65
assert all(not case.get('failures') and not case.get('incompletePhases') for case in cases)
assert all(not case.get('error') and not case['errors'] for case in html['results'])
assert len(canonical['rows']) == 10
assert all(row['avoidedJsonRecordVisits'] > 0 and row['avoidedTablePayloadVisits'] > 0
           for row in canonical['rows'])
assert len(structural['controls']) == 74 and len(structural['memory']) == 14
assert len(structural['timings']) == len(structural['attribution']) == 56
assert review['artifactCount'] == 112 and review['quantiles'] == 336

print(json.dumps({
    'source': source, 'browser': html['browser'], 'roundtrips': len(cases),
    'htmlCases': len(html['results']), 'canonicalCases': len(canonical['rows']),
    'controls': len(structural['controls']), 'quantiles': review['quantiles'],
    'archives': review['artifactCount'], 'dependencies': review['dependencies'],
    'moduleRecords': review['modules'], 'traceGroups': len(structural['attribution']),
    'timingGroups': len(structural['timings']), 'memoryObservations': len(structural['memory']),
    'resultSha256': review['resultSha256'],
    'largeCases': [{'shape': row['shape'], 'action': row['kind'],
                    'childListsRead': [row['counters'][key]['childListsRead'] for key in ('baseline', 'candidate')],
                    'settledP95Ms': [row['timing'][key]['settledRenderOpportunityMs']['p95']
                                     for key in ('baseline', 'candidate')]}
                   for row in review['comparisons']],
}, indent=2))
