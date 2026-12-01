// @ts-check

/** Stylesheet identity survives asset rewriting by a consumer's bundler.
 * @type {Set<string>}
 */
const bundledStyleUrls = new Set()

/** @param {string} url */
export function registerBundledRendererStyle(url) {
  bundledStyleUrls.add(url)
  return url
}

/** @param {readonly string[] | undefined} urls */
export function usesBundledRendererStyles(urls) {
  return urls?.some(url => bundledStyleUrls.has(url)) ?? false
}

/** Use the creating output's style namespaces for elements added later.
 * @param {HTMLElement} root
 * @param {string} prefix
 * @param {string} block
 * @returns {(suffix: string) => string}
 */
export function createDerivedRendererClassName(root, prefix, block) {
  const local = `${prefix}-${block}`
  const bundled = `editor-${block}`
  const includeBundled = local !== bundled && root.classList.contains(bundled)
  return suffix => includeBundled ? `${local}${suffix} ${bundled}${suffix}` : `${local}${suffix}`
}
