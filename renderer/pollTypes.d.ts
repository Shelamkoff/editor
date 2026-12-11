import type { PollResults } from '../shared/blockDataTypes.js'

export interface PollDataSource {
    /** Load the first authoritative result snapshot. */
    load(context: { pollId: string; signal: AbortSignal }): Promise<PollResults>
    /** Submit the complete current selection and return an authoritative snapshot. */
    vote(context: { pollId: string; optionIds: string[]; revision?: string; signal: AbortSignal }): Promise<PollResults>
    /** Subscribe to later authoritative snapshots and optionally return idempotent cleanup. */
    subscribe?(context: {
        pollId: string
        signal: AbortSignal
        onUpdate(results: PollResults): void
        onError(error: unknown): void
    }): void | (() => void)
}

export interface PollRendererConfig {
    /** Optional server-owned result adapter; local voting is used when omitted. */
    dataSource?: PollDataSource
    /** Observes adapter, cleanup, and revision-comparator errors. */
    onError?: (error: unknown) => void | Promise<void>
    /** Maximum retained voter records; defaults to 50. */
    maxVoters?: number
    /** Orders opaque revisions; a positive result accepts `next` as newer. */
    compareRevisions?: (next: string, current: string) => number
}
