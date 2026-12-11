import { createVersionedDataSchema } from '../../shared/versionedDataSchema.js'

export const textBlock = {
  type: 'text',
  label: { key: 'title', fallback: 'Text' },
  icon: '',
  schema: createVersionedDataSchema({
    currentVersion: 1,
    createDefault: () => ({ text: '' }),
    normalize: data => ({ text: data.text }),
  }),
  setup({ ownerDocument }) {
    return {
      create({ text }) {
        const element = ownerDocument.createElement('p')
        element.textContent = text
        return {
          element,
          read: () => ({ text: element.textContent }),
          setReadOnly() {},
          destroy() {},
        }
      },
      destroy() {},
    }
  },
}
