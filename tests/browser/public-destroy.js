import { publicDestroyCases,runPublicDestroyCase } from './public-destroy-fixture.js'
import { test,run } from './regressions/harness.js'
import { assertPublicDestroyEvidence } from './public-destroy-evidence.mjs'
for(const spec of publicDestroyCases)test(`Public editor destroy ${spec.id}`,async()=>{
 const result=await runPublicDestroyCase({spec})
 ;(window.__publicDestroyResults??=[]).push(result)
 assertPublicDestroyEvidence(result,spec.id)
})
await run()
