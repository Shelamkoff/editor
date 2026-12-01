export async function waitForCarouselSettings(container) {
  const deadline = performance.now() + 3000
  do {
    const panel = container.querySelector('.oe-carousel-block__settings-panel')
    if (panel) return panel
    await new Promise(resolve => setTimeout(resolve, 20))
  } while (performance.now() < deadline)
  throw new Error('Carousel settings did not load')
}
