// The default theme ships its scroll helper as JavaScript without declarations.
declare module 'vitepress/dist/client/theme-default/support/utils.js' {
  export function throttleAndDebounce(update: () => void, delay: number): () => void
}
