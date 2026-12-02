export async function waitForGallerySettings(container) {
  const deadline = performance.now() + 3000
  do {
    const form = container.querySelector('.oe-gallery__style-form')
    if (form) return form
    await new Promise(resolve => setTimeout(resolve, 20))
  } while (performance.now() < deadline)
  throw new Error('Gallery settings did not load')
}
