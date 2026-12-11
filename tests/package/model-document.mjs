import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeCurrentDocument } from '@shelamkoff/rector-model/shared/DocumentSchema.js'
import { createVersionedDataSchema } from '@shelamkoff/rector-model/shared/versionedDataSchema.js'
import { mentionWidgetSchema } from '@shelamkoff/rector-model/shared/inlineSchemas/mention.js'

test('installed Model preserves producer metadata and uses canonical block data', () => {
  const schema = createVersionedDataSchema({
    currentVersion: 2,
    createDefault: () => ({ text: '' }),
    normalize: data => ({ text: data.text.trim() }),
  })
  const decoded = decodeCurrentDocument({
    version: '2.0.0',
    time: 1725000000000,
    blocks: [{
      id: 'intro',
      type: 'text',
      dataVersion: 2,
      revision: 'upstream-3',
      data: { text: '  Hello  ' },
    }],
  }, {
    getBlockSchema: type => type === 'text' ? schema : undefined,
  })

  assert.deepEqual(decoded, {
    version: '2.0.0',
    time: 1725000000000,
    blocks: [{
      id: 'intro',
      type: 'text',
      dataVersion: 2,
      revision: 'upstream-3',
      data: { text: 'Hello' },
    }],
  })
})

test('installed Model retains the mention identity and name in its schema output', () => {
  const named = { id: 'person-7', name: 'Анна' }
  assert.deepEqual(mentionWidgetSchema.encode(named), { dataVersion: 1, data: named })
  assert.throws(() => mentionWidgetSchema.encode({ id: 7, name: 'Анна' }), TypeError)
})
