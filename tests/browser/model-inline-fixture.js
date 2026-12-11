import { parseInline } from '@shelamkoff/rector-model/shared/sanitize/parseInline.js'

const frame = document.createElement('iframe')
document.body.append(frame)
const ownerDocument = frame.contentDocument
const content = parseInline('A<b>B</b>C', ownerDocument)
const result = {
  fragment: content.nodeType === 11 && content.ownerDocument === ownerDocument,
  nodes: Array.from(content.childNodes, node =>
    node.nodeType === 3 ? node.textContent : [node.localName, node.textContent]),
  empty: parseInline('', ownerDocument).childNodes.length,
}
document.getElementById('result').textContent = JSON.stringify(result)
