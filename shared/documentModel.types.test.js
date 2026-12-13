import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

test('strict model consumers retain object payloads and handle absent schemas and inline maps', () => {
  const consumer = fileURLToPath(new URL('model-consumer.ts', import.meta.url))
  const blocks = [
    'paragraph', 'heading', 'list', 'quote', 'code', 'image', 'delimiter', 'table', 'checklist',
    'warning', 'embed', 'raw', 'gallery', 'carousel', 'attaches', 'linkPreview', 'toggle', 'columns',
    'spoiler', 'poll', 'person',
  ]
  const directImports = blocks.map(type => `
    import { ${type}DataSchema } from './blockSchemas/${type}.js'
    declare const ${type}Input: Extract<Block, {type: '${type}'}>['data']
    const ${type}Encoded = ${type}DataSchema.encode(${type}Input)
    const ${type}Output: typeof ${type}Input = ${type}DataSchema.decode(${type}Encoded).data
    const ${type}Mapped: typeof ${type}Input = ${type}DataSchema.mapRichText(${type}Input, html => html)
  `).join('\n')
  const files = new Map([[consumer, `
    import { getBuiltInBlockDataSchema } from './blockSchemas/index.js'
    import type { Block, HeadingData } from './blockDataTypes.js'
    ${directImports}

    // Invalid nested and text fields must be rejected before reaching the runtime.
    // @ts-expect-error list text is a string
    listDataSchema.encode({ style: 'ordered', items: [{ id: 'a', text: 10 }] })
    // @ts-expect-error quote captions are strings
    quoteDataSchema.encode({ text: 'Intro', caption: 10 })
    // @ts-expect-error a delimiter also requires an object root
    delimiterDataSchema.encode('rule')
    // @ts-expect-error a registry lookup must require the same object payload
    getBuiltInBlockDataSchema('delimiter').encode('rule')
    // @ts-expect-error arrays are not JSON object roots, even for an empty block
    delimiterDataSchema.encode([])
    // @ts-expect-error a registry lookup must reject an array payload too
    getBuiltInBlockDataSchema('delimiter').encode([])
    // @ts-expect-error checklist state is a boolean
    checklistDataSchema.encode({ items: [{ id: 'a', text: 'Intro', checked: 'false' }] })
    // @ts-expect-error a warning needs a string message
    warningDataSchema.encode({ title: 'Careful', message: 0 })
    // @ts-expect-error raw markup is a string
    rawDataSchema.encode({ html: 10 })
    // @ts-expect-error column content is a string
    columnsDataSchema.encode({ layout: '1-1', columns: [{ id: 'a', content: 10 }, { id: 'b', content: '' }] })
    // @ts-expect-error spoiler labels are strings
    spoilerDataSchema.encode({ label: 10, content: 'Answer' })
    // @ts-expect-error a person link includes its own stable ID
    personDataSchema.encode({ persons: [{ ...personInput.persons[0], links: [{ type: 'web', url: '/a' }] }] })

    const imageWidth: number | undefined = imageEncoded.data.file.width
    const codeSize: number | undefined = codeEncoded.data.fontSize
    const pollTotal: number | undefined = pollEncoded.data.initialResults?.total
    // Normalized values keep the defaults guaranteed by each direct schema.
    const language: string = codeDataSchema.createDefault().language
    const caption: string = imageDataSchema.createDefault().caption
    const title: string = embedDataSchema.createDefault().title
    const headings: boolean = tableDataSchema.createDefault().withHeadings
    const open: boolean = toggleDataSchema.createDefault().open
    const template: string = linkPreviewDataSchema.createDefault().template
    const zoom: boolean = galleryDataSchema.createDefault().options.zoom
    imageDataSchema.encode({ ...imageInput, styles: { width: '75%', margin: 'auto' } })
    galleryDataSchema.encode({ ...galleryInput, styles: { gap: '8px', margin: 'auto' } })
    const styledImage = getBuiltInBlockDataSchema('image').encode({ ...imageInput, styles: { margin: 'auto' } })
    const styledGallery = getBuiltInBlockDataSchema('gallery').encode({ ...galleryInput, styles: { margin: 'auto' } })
    const imageMargin: string | undefined = styledImage.data.styles?.margin
    const galleryMargin: string | undefined = styledGallery.data.styles?.margin
    // @ts-expect-error custom style values are strings
    getBuiltInBlockDataSchema('image').encode({ ...imageInput, styles: { margin: 8 } })
    import { decodeCurrentInlineMap, snapshotCurrentInlineMap } from './DocumentSchema.js'
    import { createVersionedDataSchema } from './versionedDataSchema.js'
    import { snapshotDataSchema } from './snapshotDataSchema.js'

    import { mentionWidgetSchema } from './inlineSchemas/mention.js'
    const personId: string = mentionWidgetSchema.encode({ id: '42', name: 'Ada' }).data.id
    // @ts-expect-error Mention IDs must be strings
    mentionWidgetSchema.encode({ id: 42, name: 'Ada' })
    import { colorWidgetSchema } from './inlineSchemas/color.js'
    const cssColor: string = colorWidgetSchema.encode({ value: '#4357b4' }).data.value
    // @ts-expect-error a CSS color must be a string
    colorWidgetSchema.encode({ value: 42 })

    interface Note { text: string }
    const note = createVersionedDataSchema<Note>({
      currentVersion: 1, createDefault: () => ({ text: '' }), normalize: data => ({ text: data.text }),
    })
    const saved: Note = note.encode({ text: 'Intro' }).data
    declare const externalSchema: object
    const version: number = snapshotDataSchema(externalSchema, 'external', { validateDefault: false }).currentVersion
    const captured = snapshotDataSchema(note, 'note', { richText: true })
    const mapped: Note | undefined = captured.mapRichText?.(saved, html => html.trim())
    // @ts-expect-error a captured schema still needs a string field
    captured.encode({ text: 10 })
    // @ts-expect-error a schema's data root must be an object
    createVersionedDataSchema<string>({ currentVersion: 1, createDefault: () => '', normalize: () => '' })

    const heading = getBuiltInBlockDataSchema('heading')
    const data: HeadingData = heading.decode(heading.encode({ text: 'Intro', level: 4 })).data
    const level: HeadingData['level'] = heading.createDefault().level
    // @ts-expect-error a heading needs a valid level
    heading.encode({ text: 'Intro', level: 9 })

    declare const externalType: string
    // @ts-expect-error a dynamic type may have no built-in schema
    getBuiltInBlockDataSchema(externalType).createDefault()

    declare const inline: unknown
    // @ts-expect-error a block can omit its inline map
    decodeCurrentInlineMap(inline).mention
    // @ts-expect-error an omitted map also has no snapshot
    snapshotCurrentInlineMap(inline, () => undefined).mention
  `]])
  const options = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, skipLibCheck: true,
  }
  // Check the declarations seen by consumers, including optional values
  // which inference can otherwise erase when emitting from JavaScript.
  const roots = ['blockSchemas/index.js', 'DocumentSchema.js', 'snapshotDataSchema.js', 'inlineSchemas/mention.js', 'inlineSchemas/color.js']
    .map(path => fileURLToPath(new URL(path, import.meta.url)))
  const source = ts.createProgram(roots, {
    ...options, allowJs: true, declaration: true, emitDeclarationOnly: true,
  })
  source.emit(undefined, (name, content) => files.set(resolve(name), content))

  const strict = { ...options, strict: true, noEmit: true }
  const host = ts.createCompilerHost(strict)
  const { readFile, fileExists } = host
  host.readFile = name => files.get(resolve(name)) ?? readFile(name)
  host.fileExists = name => files.has(resolve(name)) || fileExists(name)
  const result = ts.createProgram([consumer], strict, host)
  const diagnostics = ts.getPreEmitDiagnostics(result)
  assert.equal(diagnostics.length, 0, ts.formatDiagnostics(diagnostics, host))
})
