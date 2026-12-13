// These packages load CSS relative to their original ESM files.
const cssPackages = [
  '@shelamkoff/color-picker',
  '@shelamkoff/cropper',
  '@shelamkoff/carousel',
  '@shelamkoff/expose',
]

// Independent browser processes must not invalidate one another's optimized
// dependencies while a page is running. The runner owns and removes this cache.
export default {
  cacheDir: process.env.EDITOR_VITE_CACHE_DIR,
  optimizeDeps: { exclude: cssPackages },
  // Imports from the external Vite cache must resolve in the project under test.
  resolve: { preserveSymlinks: true, dedupe: cssPackages },
}
