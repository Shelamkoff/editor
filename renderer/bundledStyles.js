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
