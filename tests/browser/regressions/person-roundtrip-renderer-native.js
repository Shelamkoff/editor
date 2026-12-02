import { EditorRenderer } from '../../../renderer/index.js'
import { createMentionRenderer } from '../../../inline-plugins/mention/index.js'
import { createColorSwatchRenderer } from '../../../inline-plugins/color.js'
import { test, equal, assert, pause } from './harness.js'
import { clickNative, waitForStyles } from '../native-input-helpers.js'
import { pixel } from '../plugin-parity-fixtures.js'

for (const [width, classPrefix] of [[640, 'editor'], [320, 'editor'], [320, 'article']]) test(`Person detached profiles retain cards and widgets through ${width === 640 ? 'fitted list' : 'native carousel'} mounting${classPrefix === 'article' ? ' with a custom prefix' : ''}`, async () => {
  const data = { version: '2.0.0', blocks: [{ id: 'profiles', type: 'person', dataVersion: 2, data: { persons: [
    { id: 'ada', name: '<b>First</b> <i>{{mention}}</i>', role: 'Research', bio: '<s>{{swatch}}</s>', avatar: '', links: [] },
    { id: 'grace', name: 'Second', role: 'Architecture', bio: '<mark>Independent biography</mark>', avatar: '', links: [] },
  ] }, inline: {
    mention: { type: 'mention', dataVersion: 1, data: { id: 'ada', name: 'Ada' } },
    swatch: { type: 'color', dataVersion: 1, data: { value: '#123456' } },
  } }] }
  const original = JSON.stringify(data), holder = document.createElement('section')
  holder.style.width = width + 'px'; document.body.append(holder)
  const renderer = new EditorRenderer({ blockTypes: ['person'], classPrefix, injectStyles: true,
    inlineRenderers: [createMentionRenderer(), createColorSwatchRenderer()] })
  const styles = renderer.injectStyles()
  let output
  try {
    await waitForStyles(document)
    output = renderer.render(data)
    assert(!output.isConnected)
    const cards = [...output.querySelectorAll('.editor-person__card')]
    const widgets = [...output.querySelectorAll('[data-inline-plugin]')]
    equal(cards.map(card => card.querySelector('.editor-person__name').textContent), ['First @Ada', 'Second'])
    equal(widgets.map(widget => widget.textContent), ['@Ada', '#123456'])
    holder.append(output)
    const navigationControl = `.${classPrefix}-person__nav-btn`
    if (width === 320) {
      const deadline = performance.now() + 5000
      while (!output.querySelector(navigationControl)) {
        assert(performance.now() < deadline,
          'The responsive carousel did not publish its navigation controls: ' + JSON.stringify({
            viewportWidth: output.querySelector('.editor-person__carousel').offsetWidth,
            carouselMounted: !!output.querySelector('.carousel'),
            fallbackList: !!output.querySelector('.editor-person__list'),
          }))
        await pause(16)
      }
    } else await pause(80)
    equal([...output.querySelectorAll('.editor-person__card')].map((card, index) => card === cards[index]), [true, true],
      'Measuring a mounted Person output must retain its already parsed cards')
    equal([...output.querySelectorAll('[data-inline-plugin]')].map((widget, index) => widget === widgets[index]), [true, true])
    const controls = [...output.querySelectorAll(navigationControl)]
    equal(controls.map(control => control.getAttribute('aria-label')), width === 640 ? [] : ['Previous person', 'Next person'])
    if (width === 320) {
      equal(getComputedStyle(controls[0].parentElement).display, 'flex', 'The bundled navigation layout applies to the mounted controls')
      const trusted = []
      controls.forEach(control => control.addEventListener('click', event => trusted.push(event.isTrusted)))
      const positions = () => [...output.querySelectorAll('.carousel__slide')].map(slide => slide.style.transform)
      const before = positions()
      await clickNative(controls[1]); await pause(450)
      assert(JSON.stringify(positions()) !== JSON.stringify(before), 'Native Next must move the carousel')
      await clickNative(controls[0]); await pause(450)
      equal(positions(), before, 'Native Previous returns to the original profile')
      equal(trusted, [true, true])
      equal([...output.querySelectorAll('.editor-person__card')].map((card, index) => card === cards[index]), [true, true])
    }
    equal(JSON.stringify(data), original)
    renderer.destroy(output)
    equal(output.childNodes.length, 0)
    controls.forEach(control => control.click())
    await pause(30)
    equal(output.childNodes.length, 0, 'Retired navigation must not recreate output')
  } finally {
    if (output) renderer.destroy(output)
    renderer.destroy(); styles.destroy(); holder.remove()
  }
})

test('Person profiles adapt to container resizing without remounting cards', async () => {
  const data = { version: '2.0.0', blocks: [{ id: 'profiles', type: 'person', dataVersion: 2, data: { persons: [
    { id: 'ada', name: 'Ada {{mention}}', role: 'Research', bio: '', avatar: pixel, links: [] },
    { id: 'grace', name: 'Grace', role: 'Architecture', bio: '', avatar: '', links: [
      { id: 'grace-link', type: 'website', url: 'https://example.com/grace' },
    ] },
    { id: 'margaret', name: 'Margaret', role: 'Software', bio: '', avatar: '', links: [] },
  ] }, inline: { mention: { type: 'mention', dataVersion: 1, data: { id: 'ada', name: 'Ada' } } } }] }
  const original = JSON.stringify(data), holder = document.createElement('section')
  holder.style.width = '975px'
  document.body.append(holder)
  const renderer = new EditorRenderer({ blockTypes: ['person'], injectStyles: true,
    inlineRenderers: [createMentionRenderer()] })
  const styles = renderer.injectStyles()
  let output
  try {
    await waitForStyles(document)
    output = renderer.render(data)
    holder.append(output)
    const cards = [...output.querySelectorAll('.editor-person__card')]
    const widget = cards[0].querySelector('[data-inline-plugin="mention"]')
    assert(widget, 'The detached renderer did not mount the Person inline widget')
    const navigation = () => output.querySelector('.editor-person__nav-btn:last-child')
    const waitFor = async (condition, message) => {
      const deadline = performance.now() + 2000
      while (!condition()) {
        assert(performance.now() < deadline, message)
        await pause(16)
      }
      equal([...output.querySelectorAll('.editor-person__card')].map((card, index) => card === cards[index]),
        [true, true, true], 'Resizing Person replaced or duplicated a profile')
      assert(output.querySelector('[data-inline-plugin="mention"]') === widget,
        'Resizing Person remounted an inline widget')
      assert(holder.scrollWidth <= holder.clientWidth, 'Person overflows its current container width')
    }
    await pause(80)
    assert(!navigation(), 'The wide Person list mounted navigation')
    const link = cards[1].querySelector('a')
    link.focus()

    holder.style.width = '280px'
    await waitFor(navigation, 'Narrowing the Person holder did not make its profiles navigable')
    const retiredButton = navigation()
    assert(cards[0].getBoundingClientRect().width > holder.clientWidth * 0.9)
    assert(document.activeElement === link, 'Narrowing the Person output lost the focused profile link')

    holder.style.width = '660px'
    await waitFor(() => navigation() && cards[0].getBoundingClientRect().width < holder.clientWidth * 0.6,
      'Widening the Person carousel did not show a second profile')

    holder.style.width = '975px'
    await waitFor(() => !navigation(), 'A fitted Person list did not retire its carousel')
    const row = cards[0].getBoundingClientRect().top
    assert(cards.every(card => card.getBoundingClientRect().top === row), 'The fitted Person profiles did not share a row')
    assert(!retiredButton.isConnected, 'Carousel navigation remained mounted with the wide list')
    assert(document.activeElement === link, 'Returning to the Person list lost the focused profile link')

    holder.style.width = '280px'
    await waitFor(navigation, 'The Person list did not become navigable again')
    renderer.destroy(output)
    retiredButton.click()
    holder.style.width = '975px'
    await pause(80)
    equal(output.childNodes.length, 0, 'Retired Person resize or navigation recreated destroyed output')
    equal(JSON.stringify(data), original)
  } finally {
    if (output) renderer.destroy(output)
    renderer.destroy(); styles.destroy(); holder.remove()
  }
})
