import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'vite'
import { withChromiumFixture } from './chromium-debugging.mjs'
import { editorRoot } from './environment.mjs'
import { runStaticFixture } from './static-fixture.mjs'

test('a changed heading variant retires a stale producer but regular nested updates remain undoable', async t => {
  const result = await runStaticFixture(t, new URL('./heading-variant-fixture.js', import.meta.url))
  const original = { data: { text: 'Original', level: 2 }, canUndo: false }
  const edited = { data: { text: 'Updated', level: 2 }, tunes: { textAlign: 'right' }, canUndo: true }
  assert.deepEqual(result, {
    converted: 3, rejected: true,
    afterAttempt: { ...original, events: [] },
    edited: { ...edited, events: ['commit'] },
    undone: true, restored: { ...original, events: ['commit', 'undo'] },
    redone: true, replayed: { ...edited, events: ['commit', 'undo', 'redo'] },
  })
})

test('block toolbar addition and conversion', async t => {
  const parent = await realpath(tmpdir())
  const directory = await mkdtemp(join(parent, 'rector-block-toolbox-'))
  t.after(async () => {
    const target = await realpath(directory)
    assert.equal(dirname(target), parent)
    assert.match(basename(target), /^rector-block-toolbox-/)
    await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  const bundle = await build({
    configFile: false,
    root: fileURLToPath(editorRoot),
    publicDir: false,
    logLevel: 'silent',
    build: {
      write: false,
      lib: {
        entry: fileURLToPath(new URL('./block-toolbox-fixture.js', import.meta.url)),
        formats: ['iife'],
        name: 'RectorBlockToolbox',
      },
    },
  })
  const script = [bundle].flat().flatMap(result => result.output)
    .find(asset => asset.type === 'chunk' && asset.isEntry)
  assert.ok(script)
  await withChromiumFixture(join(directory, 'profile'), script.code, async page => {
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 1100, height: 900, deviceScaleFactor: 1, mobile: false,
    })

    const click = async (label, blockId = null) => {
      const position = await page.evaluate('blockToolbox.position(' + JSON.stringify(label) + ',' + JSON.stringify(blockId) + ')')
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position })
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...position })
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...position })
    }
    const save = () => page.evaluate('blockToolbox.save()')

    try {
      const insertions = [
        {
          name: 'adds a configured variant after an empty block',
          text: '',
          choices: ['Heading', 'Heading 2'],
          type: 'heading',
          data: { text: 'New heading' },
        },
        {
          name: 'adds the same type after an empty block',
          text: '',
          choices: ['Paragraph'],
          type: 'paragraph',
          data: { text: '' },
        },
        {
          name: 'adds after a populated block',
          text: 'Existing paragraph',
          choices: ['Heading', 'Heading 2'],
          type: 'heading',
          data: { text: 'New heading' },
        },
      ]

      for (const { name, text, choices, type, data } of insertions) {
        await t.test(name, async () => {
          await page.evaluate('blockToolbox.prepare(' + JSON.stringify(text) + ')')
          const before = await save()
          await click('Add block')
          for (const choice of choices) await click(choice)

          const after = await save()
          assert.equal(after.length, 4, 'Adding must keep the original three blocks')
          const [first, anchor, inserted, last] = after
          assert.deepEqual([first, anchor, last], before)
          assert.ok(!before.some(block => block.id === inserted.id))
          assert.equal(inserted.type, type)
          assert.deepEqual(inserted.data, data)

          assert.equal(await page.evaluate('blockToolbox.undo()'), true)
          assert.deepEqual(await save(), before)
          assert.equal(await page.evaluate('blockToolbox.redo()'), true)
          assert.deepEqual(await save(), after)
        })
      }

      const consecutiveAdditions = [
        { label: 'Media', type: 'media', data: { url: '' }, focusesUrl: true },
        { label: 'Separator', type: 'separator', data: {}, focusesUrl: false },
      ]

      for (const { label, type, data, focusesUrl } of consecutiveAdditions) {
        await t.test('consecutive additions follow the inserted ' + type, async () => {
          await page.evaluate('blockToolbox.prepare("Keep this paragraph")')
          const before = await save()

          await click('Add block')
          await click(label)
          const afterFirst = await save()
          assert.equal(afterFirst.length, 4)
          const firstInsertion = afterFirst[2]
          assert.equal(firstInsertion.type, type)
          assert.deepEqual(firstInsertion.data, data)
          assert.equal(await page.evaluate('blockToolbox.current()'), firstInsertion.id)
          if (focusesUrl) assert.equal(await page.evaluate('blockToolbox.focusedLabel()'), 'Media URL')

          await click('Add block')
          await click('Heading')
          await click('Heading 2')
          const afterSecond = await save()
          assert.equal(afterSecond.length, 5)
          assert.deepEqual(afterSecond[2], firstInsertion, 'The same block must precede the new heading')
          assert.equal(afterSecond[3].type, 'heading')
          assert.deepEqual([afterSecond[0], afterSecond[1], afterSecond[4]], before)

          assert.equal(await page.evaluate('blockToolbox.undo()'), true)
          assert.deepEqual(await save(), afterFirst)
          assert.equal(await page.evaluate('blockToolbox.redo()'), true)
          assert.deepEqual(await save(), afterSecond)
        })
      }

      await t.test('standard settings actions appear in Tune and remain undoable', async () => {
        await page.evaluate('blockToolbox.prepare("Original")')
        const before = await save()
        await click('Block settings')
        assert.deepEqual(await page.evaluate('blockToolbox.visibleActions()'), ['Apply plugin setting'])
        const placement = await page.evaluate('blockToolbox.pluginSettingsPlacement()')
        assert.equal(placement.toolbarButtons, 2)
        assert.equal(placement.near, true)
        assert.equal(placement.triggerBelow, false)
        await click('Apply plugin setting')
        const after = await save()
        assert.deepEqual(after, [before[0], { ...before[1], data: { text: 'Updated by plugin' } }, before[2]])
        assert.equal(await page.evaluate('blockToolbox.undo()'), true)
        assert.deepEqual(await save(), before)
      })

      await t.test('plugins with their own settings do not have a second settings interface', async () => {
        await page.evaluate('blockToolbox.prepare("Original", "plugin")')
        await click('Block settings')
        assert.deepEqual(await page.evaluate('blockToolbox.visibleActions()'), [])
        assert.equal((await page.evaluate('blockToolbox.pluginSettingsPlacement()')).triggerBelow, false)
      })

      await t.test('opted-in settings open below the block and remain undoable', async () => {
        await page.evaluate('blockToolbox.prepare("Original", "editor")')
        const before = await save()
        await click('Block settings')
        assert.deepEqual(await page.evaluate('blockToolbox.visibleActions()'), [])
        const placement = await page.evaluate('blockToolbox.pluginSettingsPlacement()')
        assert.equal(placement.toolbarButtons, 2)
        assert.equal(placement.near, true)
        assert.equal(placement.triggerBelow, true)
        await click('Plugin settings', 'anchor')
        assert.equal((await page.evaluate('blockToolbox.pluginSettingsPlacement()')).panelBelow, true)
        assert.deepEqual(await page.evaluate('blockToolbox.visibleActions()'), ['Apply plugin setting'])
        await click('Apply plugin setting')
        const after = await save()
        assert.deepEqual(after, [before[0], { ...before[1], data: { text: 'Updated by plugin' } }, before[2]])
        assert.equal(await page.evaluate('blockToolbox.undo()'), true)
        assert.deepEqual(await save(), before)
      })

      await t.test('settings stay visible under each supported block and edit the clicked block', async () => {
        await page.evaluate('blockToolbox.prepare("Original", "editor")')
        const before = await save()
        assert.deepEqual(await page.evaluate('blockToolbox.settingsBlocks()'), ['before', 'anchor', 'after'])
        await click('Plugin settings', 'after')
        await click('Apply plugin setting', 'after')
        const [first, anchor, last] = before
        assert.deepEqual(await save(), [first, anchor, { ...last, data: { text: 'Updated by plugin' } }])
        assert.equal(await page.evaluate('blockToolbox.undo()'), true)
        assert.deepEqual(await save(), before)
        await page.evaluate('blockToolbox.setReadOnly(true)')
        assert.deepEqual(await page.evaluate('blockToolbox.settingsBlocks()'), [])
        await page.evaluate('blockToolbox.setReadOnly(false)')
        assert.deepEqual(await page.evaluate('blockToolbox.settingsBlocks()'), ['before', 'anchor', 'after'])
      })

      await t.test('a settings panel rejects asynchronous edits without leaving a browser rejection', async () => {
        await page.evaluate('blockToolbox.prepare("Original", "update-panel")')
        const before = await save()
        await click('Plugin settings', 'anchor')
        await click('Try asynchronous update', 'anchor')
        assert.deepEqual(await save(), before)
        assert.deepEqual(await page.evaluate('blockToolbox.settingsUpdateResult()'), {
          error: 'TypeError',
          unhandled: [],
          canUndo: false,
        })

        await click('Save settings update', 'anchor')
        const [first, anchor, last] = before
        assert.deepEqual(await save(), [first, { ...anchor, data: { text: 'Updated by settings panel' } }, last])
        assert.equal(await page.evaluate('blockToolbox.undo()'), true)
        assert.deepEqual(await save(), before)
      })

      await t.test('Convert to replaces the chosen block in place', async () => {
        await page.evaluate('blockToolbox.prepare()')
        const before = await save()
        await click('Block settings')
        await click('Convert to')
        await click('Heading')

        const [first, anchor, last] = before
        const after = await save()
        assert.deepEqual(after, [first, { ...anchor, type: 'heading' }, last])
        assert.equal(await page.evaluate('blockToolbox.undo()'), true)
        assert.deepEqual(await save(), before)
      })

      await t.test('the first tap on a control below the mobile toolbar reaches it once', async () => {
        await page.evaluate('blockToolbox.prepare("Original")')
        const before = await save()
        await click('Add block')
        await click('Media')
        const inserted = await save()
        await page.send('Emulation.setDeviceMetricsOverride', {
          width: 320, height: 800, deviceScaleFactor: 1, mobile: false,
        })
        await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
        const position = await page.evaluate('blockToolbox.prepareMediaTap()')
        assert.equal(await page.evaluate('blockToolbox.toolbarBlock()'), 'anchor')
        await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [position] })
        await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        assert.equal(await page.evaluate('blockToolbox.mediaTaps()'), 1)
        assert.equal(await page.evaluate('blockToolbox.focusedLabel()'), 'Media URL')
        assert.equal(await page.evaluate('blockToolbox.current()'), inserted[2].id)
        assert.equal(await page.evaluate('blockToolbox.toolbarBlock()'), inserted[2].id)
        assert.deepEqual(await save(), inserted)
        assert.equal(await page.evaluate('blockToolbox.undo()'), true)
        assert.deepEqual(await save(), before)
      })
    } finally {
      await page.evaluate('blockToolbox.dispose()')
    }
  })
})
