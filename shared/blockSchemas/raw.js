// @ts-check
import { createVersionedDataSchema } from '../versionedDataSchema.js'

/** @type {ReturnType<typeof createVersionedDataSchema<import('../blockDataTypes.js').RawData>>} */
export const rawDataSchema = createVersionedDataSchema({
  currentVersion: 1,
  createDefault: () => ({ html: '' }),
  normalize(input) {
    if (typeof input?.html !== 'string') throw new TypeError('Raw html must be a string')
    return { html: input.html }
  },
})
