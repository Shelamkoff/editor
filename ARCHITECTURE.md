# Rector architecture

[The contract and boundary specification](RECTOR_V2_CONTRACT_AND_BOUNDARY_REFACTOR_SPEC.md) defines the current architecture. Its functional scope includes the legitimate capabilities of v1 and the improvements in v2.

## Authority

1. Explicit preservation and current-only requirements in the current specification.
2. The current specification for the boundaries it changes.
3. [Architecture refinement](RECTOR_V2_ARCHITECTURE_REFINEMENT_SPEC.md) for unaffected behavior, then [remediation](RECTOR_V2_REMEDIATION_SPEC.md) where unaffected by refinement.
4. Historical audit findings inform regression investigations. Acceptance applies to the source and environment that were tested.

Do not add a second document store, history engine, selection store, global authority manager, legacy decoder, compatibility shim, or alternate API merely to make a local repair easier. Large modules are split only at a demonstrated responsibility boundary.

## Verification

Use the checks in the [local verification guide](LOCAL-VERIFICATION.md). Keep local generated results in the ignored `test-results/` directory. CI records each run in a fresh result directory and publishes its output as workflow artifacts.
