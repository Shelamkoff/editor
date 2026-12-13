import { getRichTextPlainText, replaceRichTextRange, replaceRichTextReference } from '@shelamkoff/rector-model/shared/richTextOperations.js'
import { parseInline } from '@shelamkoff/rector-model/shared/sanitize/parseInline.js'

const frame = document.createElement('iframe')
document.body.append(frame)
const ownerDocument = frame.contentDocument
const content = parseInline('A<b>B</b>C', ownerDocument)
const one = { type: 'mention', dataVersion: 1, data: { id: '1', name: 'One' } }
const other = { type: 'mention', dataVersion: 1, data: { id: '2', name: 'Two' } }
const replaced = replaceRichTextReference('A {{one}} B {{other}}', { one, other }, 'one', '{{other}}', ownerDocument)
const joined = replaceRichTextReference('A {{oth{{one}}er}} B {{other}}', { one, other }, 'one', '', ownerDocument)
const toText = html => getRichTextPlainText(html, { other }, ownerDocument, () => '@Two')
const insideLiteral = replaceRichTextRange(
  'A<span class="oe-inline-literal">{{other}}</span>B {{other}}',
  { other }, { start: 3, end: 8 }, { kind: 'inline-reference', id: 'other' }, ownerDocument,
)
const result = {
  insertedWidget: toText(insideLiteral),
  fragment: content.nodeType === 11 && content.ownerDocument === ownerDocument,
  nodes: Array.from(content.childNodes, node =>
    node.nodeType === 3 ? node.textContent : [node.localName, node.textContent]),
  replaced: replaceRichTextRange('ABCDE', undefined, { start: 1, end: 4 }, { kind: 'text', text: 'Hi' }, ownerDocument),
  empty: parseInline('', ownerDocument).childNodes.length,
  replacedLiteral: toText(replaced),
  joinedLiteral: toText(joined),
}
document.getElementById('result').textContent = JSON.stringify(result)
