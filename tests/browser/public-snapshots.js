import { publicSnapshotCases, runPublicSnapshotCase } from './public-snapshots-fixture.js'
import { test, run } from './regressions/harness.js'
import { assertPublicSnapshotEvidence } from './public-snapshot-evidence.mjs'
for (const spec of publicSnapshotCases) test(`Public block snapshots ${spec.id}`, async () => {
  const result = await runPublicSnapshotCase({ spec })
  ;(window.__publicSnapshotResults ??= []).push(result)
  assertPublicSnapshotEvidence(result, spec)
})
await run()
