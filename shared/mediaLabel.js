// @ts-check

/** Read a rendered label without removing line breaks from its live rich text.
 * @param {HTMLElement | DocumentFragment} root
 */
export function mediaLabel(root) {
  if (!root.querySelector?.('br')) return root.textContent ?? ''
  const walker = root.ownerDocument.createTreeWalker(root, 1 | 4) // SHOW_ELEMENT | SHOW_TEXT
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeName === 'BR') text += ' '
    else if (node.nodeType === 3) text += node.textContent ?? ''
  }
  return text
}
