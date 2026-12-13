// @ts-check

// Preserve unchanged native rules (especially FontFace ownership) while
// viewport-dependent declarations change. Both trees are native CSSOM from
// the same immutable application source, never application-owned DOM.
/**
 * @param {CSSStyleSheet | CSSGroupingRule | CSSKeyframesRule} target
 * @param {CSSStyleSheet | CSSGroupingRule | CSSKeyframesRule} next
 * @param {() => boolean} owns
 */
export function reconcileEmbeddedStyleRules(target, next, owns) {
  const headerKeys = ['conditionText', 'name', 'selectorText', 'keyText', 'start', 'end']
  if (!owns()) return
  const incomingRules = next.cssRules
  const count = incomingRules.length
  for (let index = 0; index < count; index++) {
    if (!owns()) return
    const incoming = incomingRules[index], previous = target.cssRules[index]
    if (!owns()) return
    const previousText = previous?.cssText
    if (!owns()) return
    const text = incoming.cssText
    if (!owns()) return
    if (previousText === text) continue
    if (previous?.type === incoming.type) {
      const media = Reflect.get(previous, 'media'), nextMedia = Reflect.get(incoming, 'media')
      if (!owns()) return
      if (media && nextMedia) {
        const current = media.mediaText, condition = nextMedia.mediaText
        if (!owns()) return
        if (current !== condition) media.mediaText = condition
      }
      if (!owns()) return
      const matchingHeader = headerKeys.every(key => Reflect.get(previous, key) === Reflect.get(incoming, key))
        && (headerKeys.some(key => Reflect.get(previous, key) !== undefined) || Reflect.has(previous, 'style') || previous.constructor.name === 'CSSStartingStyleRule')
      if (!owns()) return
      if (matchingHeader) {
        const style = Reflect.get(previous, 'style'), nextStyle = Reflect.get(incoming, 'style')
        const rules = Reflect.get(previous, 'cssRules'), nextRules = Reflect.get(incoming, 'cssRules')
        if (!owns()) return
        if (style && nextStyle) {
          const current = style.cssText, declarations = nextStyle.cssText
          if (!owns()) return
          if (current !== declarations) style.cssText = declarations
        }
        if (!owns()) return
        const indexed = typeof Reflect.get(previous, 'insertRule') === 'function'
        const matchingKeyframes = rules && nextRules && rules.length === nextRules.length
          && Array.from(/** @type {CSSRuleList} */ (rules)).every((rule, at) => Reflect.get(rule, 'keyText') === Reflect.get(nextRules[at], 'keyText'))
        if (!owns()) return
        if (rules && nextRules && (indexed || matchingKeyframes)) {
          reconcileEmbeddedStyleRules(
            /** @type {CSSGroupingRule | CSSKeyframesRule} */ (previous),
            /** @type {CSSGroupingRule | CSSKeyframesRule} */ (incoming),
            owns,
          )
          continue
        }
        if (style && nextStyle) continue
      }
    }
    // A changed immutable prelude needs its native parser. Keep unrelated
    // rules intact instead of republishing an entire sheet and its resources.
    if (!owns() || !('insertRule' in target)) return
    if (previous) target.deleteRule(index)
    if (!owns()) return
    target.insertRule(text, index)
  }
  while (owns()) {
    const length = target.cssRules.length
    if (!owns() || length <= count || !('insertRule' in target)) return
    target.deleteRule(length - 1)
  }
}

/** Project page media-query matches into the child stylesheet.
 * @param {readonly {rule: CSSMediaRule, query: MediaQueryList}[]} queries
 * @param {() => boolean} owns
 */
export function applyEmbeddedMediaQueries(queries, owns) {
  for (const { rule, query } of queries) {
    if (!owns()) return false
    const media = rule.media
    if (!owns()) return false
    const condition = query.matches ? 'all' : 'not all'
    if (!owns()) return false
    media.mediaText = condition
  }
  return owns()
}
