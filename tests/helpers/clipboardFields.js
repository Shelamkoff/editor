/**
 * A precomputed selection from the clipboard capability's public context.
 * The owning DOM is represented only by explicit HTML/text witnesses; this
 * fixture is not a parser and must never infer text with tag-stripping regexes.
 * Actual Range splitting and HTML interpretation belong to browser tests.
 */
export function clipboardFields(fields, parsedText = new Map()) {
  return {
    ownerDocument: {
      createElement(tag) {
        if (tag !== 'template') throw new Error('Unsupported clipboard parser fixture element: ' + tag)
        const content = { textContent: '' }
        return {
          content,
          set innerHTML(html) {
            if (!parsedText.has(html)) throw new Error('Missing independent HTML meaning: ' + html)
            content.textContent = parsedText.get(html)
          },
        }
      },
    },
    createId: prefix => `${prefix}-1`,
    field(key) {
      return Object.hasOwn(fields, key) ? Object.freeze({ fieldKey: key, ...fields[key] }) : null
    },
  }
}
