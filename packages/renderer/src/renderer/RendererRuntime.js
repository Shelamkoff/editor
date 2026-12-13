// @ts-check
import { InvalidBlockDataError, UnknownBlockTypeError } from './errors.js'
import { parseInline } from '@shelamkoff/rector-model/shared/sanitize/parseInline.js'
import { renderInlineWidgets } from './inlineWidgets.js'
import { usesBundledRendererStyles } from '@shelamkoff/rector-model/renderer/bundledStyles.js'
import { cloneEditorData } from '@shelamkoff/rector-model/shared/cloneEditorData.js'
import { MAX_BLOCK_JSON_DEPTH } from '@shelamkoff/rector-model/shared/jsonData.js'
import { decodeSnapshottedInlineMap, snapshotCurrentInlineMap, snapshotCurrentBlockEnvelope, snapshotCurrentDocumentEnvelope } from '@shelamkoff/rector-model/shared/DocumentSchema.js'
import defaultLocale from './locale/en.js'
import { acquireStyleUrls, acquireContentStyles } from '@shelamkoff/rector-model/shared/styleRegistry.js'
import { createContentStyleScope, CONTENT_STYLE_OWNER, CONTENT_STYLE_FIELD } from '@shelamkoff/rector-model/shared/contentClassStyles.js'
import { normalizeTextAlign } from '@shelamkoff/rector-model/shared/textFormat.js'
import { documentValidationIssue, markDocumentValidationFailure } from '@shelamkoff/rector-model/shared/documentValidationIssue.js'
import { synchronousResult } from '@shelamkoff/rector-model/shared/synchronousResult.js'
import { EMPTY_CONTENT_STYLES } from '@shelamkoff/rector-model/shared/contentStyles.js'
import { reconcileMountedChildren } from './reconcileMountedChildren.js'

/** @typedef {(fragment: DocumentFragment) => void} ProjectWidgets */
/** @typedef {(classPrefix: string, ownerDocument: Document) => (text: string, ownsElement?: (element: HTMLElement) => boolean, projectWidgets?: ProjectWidgets) => DocumentFragment} InlineParserFactory */

const baseCssUrl = new URL('./styles/base.css?no-inline', import.meta.url).href
const graphiteCssUrl = new URL('./styles/graphite.css?no-inline', import.meta.url).href
const validationSourceKey = Symbol.for('@shelamkoff/rector/renderer-validation-source')
const liveRenderedElements = new WeakMap()

/**
 * @typedef {{
 *   element: HTMLElement,
 *   type: string,
 *   renderer?: import('./runtimeTypes.js').BlockRendererDefinition,
 *   styleOwnerDocument?: Document,
 *   releaseInline?: () => void,
 * }} RenderedBlock
 * @typedef {RenderedBlock & { signature: string }} MountedBlock
 */

/** @param {unknown} revision */
function hasProducerRevision(revision) {
  return typeof revision === 'string' || typeof revision === 'number'
}

/** Error reporting is a best-effort side effect, never a replacement for
 * validation, output ownership or the remaining independent cleanup steps.
 * @param {string} message
 * @param {unknown} error
 */
function warnRendererFailure(message, error) {
  try { console.warn('[EditorRenderer] ' + message, error) }
  catch {}
}

/** Restore prior DOM order after an aborted commit while preserving
 * unchanged connected elements whenever possible.
 * @param {HTMLElement} parent
 * @param {Node[]} expected
 */
function restoreChildOrder(parent, expected) {
  const retained = new Set(expected)
  for (const child of Array.from(parent.childNodes)) {
    if (!retained.has(child)) /** @type {ChildNode} */ (child).remove()
  }
  let cursor = parent.firstChild
  for (const child of expected) {
    if (child === cursor) cursor = cursor.nextSibling
    else parent.insertBefore(child, cursor)
  }
}

/** Revalidate a provisional block after later extension or DOM callbacks.
 * A document render has already staged its blocks inside its own wrapper;
 * a mounted render keeps new blocks detached until their individual commit.
 * @param {{ element: HTMLElement, type: string }} entry
 * @param {Document} ownerDocument
 * @param {HTMLElement | null} [parent]
 */
function assertRenderedElementOwnership({ element, type }, ownerDocument, parent = null) {
  if ((element.parentNode ?? null) !== parent || (!parent && element.isConnected)) {
    throw new TypeError(parent
      ? `Block renderer "${type}" element must remain in its renderer wrapper`
      : `Block renderer "${type}" must return a detached HTMLElement`)
  }
  if (element.ownerDocument && element.ownerDocument !== ownerDocument) {
    throw new TypeError(`Block renderer "${type}" must return an HTMLElement in the owning document`)
  }
}

/** @param {HTMLElement} wrapper @param {Document} ownerDocument */
function assertDetachedWrapper(wrapper, ownerDocument) {
  if (wrapper.parentNode || wrapper.isConnected
    || (wrapper.ownerDocument && wrapper.ownerDocument !== ownerDocument)) {
    throw new TypeError('Rendered document wrapper must remain detached in the owning document')
  }
}

/** A pending highlighter retains only this small output lease, not the renderer
 * or its other documents/configuration through a render-method closure.
 * @param {{element:HTMLElement|null, document:Document}} owner
 * @param {HTMLElement} code
 */
function ownsInlineElement(owner, code) {
  const output = owner.element
  if (!output || output.ownerDocument !== owner.document) return false
  const contains = output.contains(code)
  return contains && owner.element === output && output.ownerDocument === owner.document
}

/** Stable fingerprint of already-owned JSON. Unlike JSON.stringify(), this
 * treats object property insertion order as irrelevant while retaining array
 * order and primitive values. Only used on the deep-signature path; a trusted
 * producer revision must continue to avoid traversing unchanged payloads.
 * @param {unknown} value
 * @returns {string}
 */
function stableJsonSignature(value) {
  if (Array.isArray(value)) {
    return '[' + value.map(item => stableJsonSignature(item)).join(',') + ']'
  }
  if (value !== null && typeof value === 'object') {
    const record = /** @type {Record<string, unknown>} */ (value)
    const keys = Object.keys(record).sort()
    return '{' + keys.map(key => JSON.stringify(key) + ':' + stableJsonSignature(record[key])).join(',') + '}'
  }
  const primitive = JSON.stringify(value)
  if (primitive === undefined) throw new TypeError('Renderer deep signature requires JSON values')
  return primitive
}

/**
 * Renders Rector document blocks to DOM elements.
 */
export class RendererRuntime {
  /** @type {{ injectStyles: boolean, contentStyles: readonly string[], classPrefix: string, throwOnUnknown: boolean, theme: NonNullable<import('./runtimeTypes.js').RendererConfig['theme']>, onValidationError?: (issue: import('@shelamkoff/rector-model/types').DocumentValidationIssue & {type:string}) => void | Promise<void> }} */
  #config
  /** @type {Map<string, import('./runtimeTypes.js').BlockRendererDefinition>} */
  #renderers
  /** @type {Map<string, import('./runtimeTypes.js').InlineWidgetRenderer>} */
  #inlineRenderers
  /** @type {Map<HTMLElement, { ownerDocument: Document, wrapper: HTMLElement, blocks: Map<string, MountedBlock> }>} */
  #mountedContainers = new Map()
  /** Containers currently inside renderTo(); protects staged ownership from same-container reentry. */
  /** @type {WeakSet<HTMLElement>} */
  #renderingContainers = new WeakSet()
  #activeRenderToCount = 0
  /** Targets detached from ownership while their user disposers run. */
  /** @type {WeakSet<HTMLElement>} */
  #destroyingTargets = new WeakSet()

  /** Results returned by render(); keyed by their document wrapper. */
  /** @type {Map<HTMLElement, RenderedBlock[]>} */
  #detachedDocuments = new Map()

  /** Results returned directly by renderBlock(). */
  /** @type {Map<HTMLElement, RenderedBlock>} */
  #detachedBlocks = new Map()

  /** @type {Map<string, number>} */
  #rendererRevisions = new Map()

  /** Exact renderer owners of created results, including staged results.
   * Count by renderer rather than scanning every live block on each render.
   * @type {Map<import('./runtimeTypes.js').BlockRendererDefinition, number>}
   */
  #liveRenderers = new Map()

  /** @type {InlineParserFactory} */
  #createInlineParser
  #validateEnvelopes
  /** @type {WeakMap<Document, ReturnType<InlineParserFactory>>} */
  #inlineParsers = new WeakMap()

  /** Source block objects whose validation issue is being reported on this stack. */
  /** @type {WeakSet<object>} */
  #reportingValidation = new WeakSet()

  /** Automatic stylesheet owners are isolated per owning document. */
  /** @type {Map<Document, { owner: { destroy(): void }, key: string }>} */
  #styleOwners = new Map()
  /** @type {Map<Document, boolean>} Whether a staged document owes a style refresh. */
  #stagedStyleDocuments = new Map()
  /** @type {Readonly<{id:string}> | null} */
  #contentStyleScope = null

  /**
   * @param {import('./runtimeTypes.js').RendererConfig} config
   * @param {(prefix: string, locale: Record<string, import('@shelamkoff/rector-model/shared/localeTypes.js').LocaleValue>) => Map<string, import('./runtimeTypes.js').BlockRendererDefinition>} createRenderers
   * @param {InlineParserFactory} [createParser]
   * @param {{validateEnvelopes?: boolean}} [options]
   */
  constructor(config, createRenderers, createParser = (_, ownerDocument) => (text, _ownsElement, projectWidgets) => {
    const fragment = parseInline(text, ownerDocument)
    projectWidgets?.(fragment)
    return fragment
  }, options = {}) {
    this.#validateEnvelopes = options.validateEnvelopes ?? false
    if (config.injectStyles !== undefined && typeof config.injectStyles !== 'boolean') {
      throw new TypeError('EditorRenderer injectStyles must be a boolean')
    }
    this.#config = {
      injectStyles: config.injectStyles ?? true,
      contentStyles: config.contentStyles ?? EMPTY_CONTENT_STYLES,
      classPrefix: config.classPrefix ?? 'editor',
      throwOnUnknown: config.throwOnUnknown ?? true,
      theme: config.theme ?? 'dark',
      onValidationError: config.onValidationError,
    }
    if (this.#config.contentStyles.length) this.#contentStyleScope = createContentStyleScope()
    const locale = { ...defaultLocale, ...config.locale }
    this.#renderers = createRenderers(this.#config.classPrefix, locale)
    this.#createInlineParser = createParser
    this.#inlineRenderers = new Map()
    if (config.inlineRenderers) {
      for (const inlineRenderer of config.inlineRenderers) {
        this.#inlineRenderers.set(inlineRenderer.type, inlineRenderer)
      }
    }
  }

  /**
   * Register a custom block renderer.
   * @param {import('./runtimeTypes.js').BlockRendererDefinition} renderer
   * @param {string} [resolvedType] Type already observed at the public boundary.
   * @returns {this}
   */
  registerRenderer(renderer, resolvedType = renderer.type) {
    this.#rendererRevisions.set(resolvedType, (this.#rendererRevisions.get(resolvedType) ?? 0) + 1)
    this.#renderers.set(resolvedType, renderer)
    return this
  }

  /**
   * Unregister a block renderer
   * @param {string} type
   * @returns {this}
   */
  unregisterRenderer(type) {
    this.#rendererRevisions.set(type, (this.#rendererRevisions.get(type) ?? 0) + 1)
    this.#renderers.delete(type)
    return this
  }

  /**
   * Check if a block type is supported
   * @param {string} type
   * @returns {boolean}
   */
  hasRenderer(type) {
    return this.#renderers.has(type)
  }

  /**
   * Get list of all registered block types
   * @returns {string[]}
   */
  getRegisteredTypes() {
    return Array.from(this.#renderers.keys())
  }

  /**
   * Render a single block to HTMLElement
   * @param {import('@shelamkoff/rector-model/types').EditorBlockData} block
   * @returns {HTMLElement}
   */
  renderBlock(block) {
    // Keep the single-block API under the same input ownership contract as
    // render()/renderTo(): a stylesheet callback cannot mutate source data
    // between admission and the renderer's owned JSON snapshot.
    const source = block
    if (this.#validateEnvelopes) block = this.#snapshotEnvelope(block)
    else this.#assertBlockVersion(block, source)
    const owned = this.#snapshotBlockPayload(block)
    const ownerDocument = globalThis.document
    return this.#withStagedStyles(ownerDocument, () => {
      const entry = this.#createRenderedBlock(owned, ownerDocument, source, true)
      this.#detachedBlocks.set(entry.element, entry)
      return entry.element
    })
  }

  /** Check the registered version before accessing data and keep the original
   * identity for validation observers, including for a reused producer revision.
   * @param {unknown} block
   */
  #snapshotEnvelope(block) {
    const snapshot = snapshotCurrentBlockEnvelope(block, 'EditorRenderer block', header => {
      this.#assertBlockVersion(header, /** @type {object} */ (block))
    })
    Object.defineProperty(snapshot, validationSourceKey, { value: block })
    return snapshot
  }

  /** @param {import('@shelamkoff/rector-model/types').EditorOutputData} input */
  #readBlocks(input) {
    if (!this.#validateEnvelopes) return input.blocks ?? []
    return snapshotCurrentDocumentEnvelope(input, {
      snapshotBlock: block => this.#snapshotEnvelope(block),
    }).blocks
  }

  /** Version admission never inspects block.data or inline payloads.
   * The revision fast path still skips deep data for a reused block.
   * @param {Pick<import('@shelamkoff/rector-model/types').EditorBlockData, 'id' | 'type' | 'dataVersion'>} block
   * @param {object} validationSource
   */
  #assertBlockVersion(block, validationSource) {
    const renderer = this.#renderers.get(block.type)
    if (!renderer || block.dataVersion === renderer.schema.currentVersion) return
    const error = markDocumentValidationFailure(
      new RangeError(`Unsupported block "${block.type}" data version ${block.dataVersion}; current version is ${renderer.schema.currentVersion}`),
      { reason: 'unsupported-data-version', blockId: block.id, type: block.type },
    )
    this.#rejectBlockSchema(block, validationSource, error)
  }

  /** Report one rejected current-schema block before rejecting the operation.
   * @param {Pick<import('@shelamkoff/rector-model/types').EditorBlockData, 'id' | 'type' | 'dataVersion'>} block
   * @param {object} validationSource
   * @param {unknown} error
   * @returns {never}
   */
  #rejectBlockSchema(block, validationSource, error) {
    const issue = Object.freeze({ blockId: block.id, type: block.type, reason: documentValidationIssue(error)?.reason ?? 'invalid-data' })
    const observer = this.#config.onValidationError
    if (typeof observer === 'function' && !this.#reportingValidation.has(validationSource)) {
      this.#reportingValidation.add(validationSource)
      /** @type {ReturnType<typeof observer>} */
      let result = undefined
      try {
        result = observer(issue)
      } catch (failure) {
        this.#reportingValidation.delete(validationSource)
        warnRendererFailure('Validation observer failed:', failure)
      }
      let then
      try {
        then = result && result.then
      } catch (failure) {
        this.#reportingValidation.delete(validationSource)
        warnRendererFailure('Validation observer failed:', failure)
        then = null
      }
      if (typeof then === 'function') {
        new Promise((resolve, reject) => Reflect.apply(then, result, [resolve, reject]))
          .catch(failure => warnRendererFailure('Validation observer failed:', failure))
          .finally(() => this.#reportingValidation.delete(validationSource))
      } else {
        this.#reportingValidation.delete(validationSource)
      }
    }
    const invalid = new InvalidBlockDataError(block.type, 'Block data does not match its current schema', block.id)
    invalid.cause = error
    throw invalid
  }

  /** Admit all registered versions before deep-owning any unrevisioned block.
   * A callback for an earlier block cannot mutate the later candidate's data
   * after this snapshot; revisioned blocks retain their O(1) reuse contract.
   * @param {import('@shelamkoff/rector-model/types').EditorBlockData[]} blocks
   */
  #prepareDocumentBlocks(blocks) {
    for (const block of blocks) {
      this.#assertBlockVersion(block, /** @type {any} */ (block)[validationSourceKey] ?? block)
    }
    return blocks.map(block => {
      if (hasProducerRevision(block.revision)) return block
      const snapshot = this.#snapshotBlockPayload(block)
      Object.defineProperty(snapshot, validationSourceKey, {
        value: /** @type {any} */ (block)[validationSourceKey] ?? block,
        enumerable: false,
      })
      return snapshot
    })
  }

  /** @param {import('@shelamkoff/rector-model/types').EditorBlockData} block */
  #snapshotBlockPayload(block) {
    const { inline, ...envelope } = block
    /** @type {import('@shelamkoff/rector-model/types').EditorBlockData} */
    const snapshot = cloneEditorData(envelope, MAX_BLOCK_JSON_DEPTH)
    if (inline !== undefined) {
      snapshot.inline = snapshotCurrentInlineMap(inline, type => this.#inlineRenderers.get(type)?.schema)
    }
    return snapshot
  }

  /**
   * Create a block together with the exact renderer that owns its resources.
   * Internal aggregate rendering uses this method so ownership is registered
   * exactly once by the public operation that returns or mounts the result.
   * @param {import('@shelamkoff/rector-model/types').EditorBlockData} block
   * @param {Document} ownerDocument
   * @param {object} [validationSource] Original identity, not a signature clone.
   * @param {boolean} [alreadyOwned] Whether JSON was already cloned by this owner.
   * @returns {RenderedBlock}
   */
  #createRenderedBlock(block, ownerDocument, validationSource = /** @type {any} */ (block)[validationSourceKey] ?? block, alreadyOwned = false) {
    // Reject a registered version mismatch before traversing opaque data.
    // Only admitted content crosses the deep JSON ownership boundary.
    this.#assertBlockVersion(block, validationSource)
    if (!alreadyOwned) block = this.#snapshotBlockPayload(block)
    const renderer = this.#renderers.get(block.type)

    if (!renderer && this.#config.throwOnUnknown) {
      throw new UnknownBlockTypeError(block.type, block.id)
    }

    let renderableBlock = block
    if (renderer) {
      try {
        const decoded = renderer.schema.decode({
          dataVersion: block.dataVersion,
          data: block.data,
        })
        renderableBlock = { ...block, dataVersion: decoded.dataVersion, data: decoded.data }
      } catch (error) {
        this.#rejectBlockSchema(block, validationSource, error)
      }
    }

    // Validate each known widget even when a renderer does not display its
    // placeholder. Reuse the decoded values in later presentation refreshes.
    const inline = block.inline && this.#inlineRenderers.size
      ? decodeSnapshottedInlineMap(block.inline, type => this.#inlineRenderers.get(type)?.schema)
      : null

    if (!renderer) {
      // Return empty div for unknown blocks when not throwing
      const placeholder = ownerDocument.createElement('div')
      placeholder.className = this.#withStableClass(`${this.#config.classPrefix}-unknown`)
      placeholder.dataset.blockType = block.type
      liveRenderedElements.set(placeholder, this)
      return { element: placeholder, type: block.type }
    }

    // Sanitize document HTML first, then mount schema-decoded widget DOM.
    // Package-owned widget attributes must not cross the external HTML sanitizer.
    /** @type {{element:HTMLElement|null, document:Document}} */
    const inlineOwner = { element: null, document: ownerDocument }
    const parser = this.#inlineParserFor(ownerDocument)
    // Parser reuse is document-scoped; deferred painting belongs to this
    // exact output lease, including staged failures and reused renderer objects.
    const ownsInline = ownsInlineElement.bind(null, inlineOwner)
    /** @type {ProjectWidgets | undefined} */
    const projectWidgets = inline
      ? fragment => renderInlineWidgets(fragment, inline, this.#inlineRenderers, ownerDocument, liveRenderedElements)
      : undefined
    /** @type {import('./runtimeTypes.js').InlineParser} */
    const parse = html => parser(html, ownsInline, projectWidgets)
    /** @type {{first:ChildNode,last:ChildNode}[]} */
    const parsedFields = []
    let stagingFields = this.#contentStyleScope ? parsedFields : null
    /** @type {typeof parse} */
    const inlineParser = stagingFields ? html => {
      const fragment = parse(html)
      if (fragment.firstChild && fragment.lastChild) stagingFields?.push({ first: fragment.firstChild, last: fragment.lastChild })
      return fragment
    } : parse
    let element
    try {
      element = synchronousResult(renderer.render(renderableBlock, inlineParser, {
        ownerDocument, contentStyles: this.#config.contentStyles,
        ...(this.#contentStyleScope ? { contentStyleScopeId: this.#contentStyleScope.id } : {}),
      }))
    } finally {
      // Some renderers reuse the parser for later presentation. Only fields
      // created while staging this output belong to this provisional capture.
      stagingFields = null
    }
    const HTMLElementCtor = element?.ownerDocument?.defaultView?.HTMLElement
      ?? ownerDocument.defaultView?.HTMLElement
      ?? globalThis.HTMLElement
    if (!HTMLElementCtor || !(element instanceof HTMLElementCtor)) {
      throw new TypeError(`Block renderer "${block.type}" render() must return an HTMLElement`)
    }
    // Each live output has exclusive ownership of its element, even across
    // separate renderer instances. A reused node would be moved and destroyed twice.
    if (liveRenderedElements.has(element)) {
      throw new TypeError(`Block renderer "${block.type}" must return a fresh HTMLElement`)
    }
    // A connected OR already-parented node belongs to another DOM owner.
    // Detached application subtrees must never be stolen or destroyed either.
    if (element.isConnected || element.parentNode) {
      throw new TypeError(`Block renderer "${block.type}" must return a detached HTMLElement`)
    }
    liveRenderedElements.set(element, this)
    this.#liveRenderers.set(renderer, (this.#liveRenderers.get(renderer) ?? 0) + 1)
    try {
      if (element.ownerDocument && element.ownerDocument !== ownerDocument) {
        throw new TypeError(`Block renderer "${block.type}" must return an HTMLElement in the owning document`)
      }
      this.#addBundledStyleAliases(element, renderer)
      const textAlign = normalizeTextAlign(block.tunes?.textAlign)
      if (textAlign) element.style.textAlign = textAlign
      if (block.id) element.dataset.blockId = block.id
      element.dataset.blockType = block.type
      if (this.#contentStyleScope) {
        const roots = parsedFields.flatMap(({ first, last }) => {
          let field = first === element ? element : first.parentElement
          while (field && !field.contains(last)) field = field.parentElement
          return field && (field === element || element.contains(field)) ? [{ field, first, last }] : []
        })
        if (roots.length) element.setAttribute(CONTENT_STYLE_OWNER, this.#contentStyleScope.id)
        for (const { field, first, last } of roots) {
          if (!element.contains(field) || !field.contains(first) || !field.contains(last) || field.ownerDocument !== ownerDocument) {
            throw new TypeError('Rendered content field left its creating output')
          }
          field.setAttribute(CONTENT_STYLE_FIELD, this.#contentStyleScope.id)
          if (!element.contains(field) || !field.contains(first) || !field.contains(last) || field.ownerDocument !== ownerDocument) {
            throw new TypeError('Rendered content field left its creating output')
          }
        }
      }
      // HTMLElement attributes may invoke a custom element's synchronous
      // attributeChangedCallback. Another DOM owner can adopt the element
      // after our initial detached check but before these writes finish.
      // Revalidate immediately before returning a node for publication.
      assertRenderedElementOwnership({ element, type: block.type }, ownerDocument)
      inlineOwner.element = element
      return { element, type: block.type, renderer, styleOwnerDocument: ownerDocument,
        releaseInline() { inlineOwner.element = null } }
    } catch (error) {
      // The renderer allocated this element, but decorating it failed.
      // Retire the provisional lease and release its resources exactly once.
      this.#disposeRenderedElement({ element, type: block.type, renderer, styleOwnerDocument: ownerDocument })
      throw error
    }
  }


  /**
   * Render all blocks into a wrapper element with CSS variable scope.
   * @param {import('@shelamkoff/rector-model/types').EditorOutputData} data
   * @returns {HTMLElement}
   */
  render(data) {
    // Acquire the complete unrevisioned payload before stylesheet insertion.
    // A link/custom-element callback must not mutate the author's input
    // between API validation and this render's owning snapshot.
    const blocks = this.#prepareDocumentBlocks(this.#readBlocks(data))
    const ownerDocument = globalThis.document
    /** @type {RenderedBlock[]} */
    const created = []
    /** @type {HTMLElement | null} */
    let wrapper = null
    return this.#withStagedStyles(ownerDocument, () => {
      try {
        wrapper = ownerDocument.createElement('div')
        liveRenderedElements.set(wrapper, this)
        const theme = this.#config.theme
        wrapper.className = this.#contentClassName(theme)
        if (blocks.length) {
          for (const block of blocks) {
            const entry = this.#createRenderedBlock(block, ownerDocument, undefined, !hasProducerRevision(block.revision))
            created.push(entry)
            assertDetachedWrapper(wrapper, ownerDocument)
            wrapper.appendChild(entry.element)
          }
        }
        assertDetachedWrapper(wrapper, ownerDocument)
        for (const entry of created) assertRenderedElementOwnership(entry, ownerDocument, wrapper)
        this.#detachedDocuments.set(wrapper, created)
        return wrapper
      } catch (error) {
        for (const entry of created) this.#disposeRenderedElement(entry)
        if (wrapper && liveRenderedElements.get(wrapper) === this) liveRenderedElements.delete(wrapper)
        throw error
      }
    })
  }

  /**
   * Release resources owned by one rendered block.
   * @param {RenderedBlock} entry
   */
  #disposeRenderedElement(entry) {
    entry.releaseInline?.()
    try {
      if (this.#contentStyleScope && entry.element.ownerDocument === entry.styleOwnerDocument
        && entry.element.getAttribute(CONTENT_STYLE_OWNER) === this.#contentStyleScope.id) {
        entry.element.removeAttribute(CONTENT_STYLE_OWNER)
      }
    } catch (error) { warnRendererFailure('Failed to retire content style scope:', error) }
    try {
      // Cleanup follows the same synchronous extension contract as render().
      // Observe returned thenables so a late rejection never escapes ownership.
      synchronousResult(entry.renderer?.destroy?.(entry.element))
    } catch (err) {
      warnRendererFailure('Failed to destroy renderer "' + entry.type + '":', err)
    } finally {
      if (liveRenderedElements.get(entry.element) === this) liveRenderedElements.delete(entry.element)
      if (entry.renderer) {
        const count = this.#liveRenderers.get(entry.renderer) ?? 0
        if (count > 1) this.#liveRenderers.set(entry.renderer, count - 1)
        else this.#liveRenderers.delete(entry.renderer)
      }
    }
  }

  /**
   * Prefer a producer-owned O(1) content revision. Plain JSON documents keep
   * the deep signature fallback and therefore retain in-place mutation
   * detection without requiring a new contract.
   * @param {import('@shelamkoff/rector-model/types').EditorBlockData} block
   * @param {number} rendererRevision
   */
  #blockSignature(block, rendererRevision) {
    if (hasProducerRevision(block.revision)) {
      return JSON.stringify([rendererRevision, block.type, block.dataVersion, block.revision])
    }
    return stableJsonSignature([
      rendererRevision,
      block.type,
      block.dataVersion ?? null,
      block.data,
      block.tunes ?? null,
      block.inline ?? null,
    ])
  }

  /**
   * Incrementally render blocks to a container. Stable block ids reuse their
   * DOM and renderer resources; changed blocks alone are replaced.
   * @param {import('@shelamkoff/rector-model/types').EditorOutputData} data
   * @param {HTMLElement} container
   * @returns {void}
   */
  renderTo(data, container) {
    if (this.#renderingContainers.has(container) || this.#destroyingTargets.has(container)) {
      throw new Error('Cannot reenter renderTo() for the same container')
    }
    this.#renderingContainers.add(container)
    this.#activeRenderToCount++
    /** @type {HTMLElement | null} */
    let provisionalWrapper = null
    try {
      // Snapshot before acquisition may invoke DOM/extension callbacks.
      const blocks = this.#prepareDocumentBlocks(this.#readBlocks(data))
      const ownerDocument = container.ownerDocument ?? globalThis.document
      this.#ensureStyles(ownerDocument)
      const mounted = this.#mountedContainers.get(container)
      // Adopting a container changes its DOM document, but the old block
      // controllers still own the realm they were created for.
      const sameDocument = mounted?.ownerDocument === ownerDocument
      const wrapper = mounted?.wrapper ?? ownerDocument.createElement('div')
      if (!mounted) {
        liveRenderedElements.set(wrapper, this)
        provisionalWrapper = wrapper
        const theme = this.#config.theme
        wrapper.className = this.#contentClassName(theme)
      }

      const previous = mounted?.blocks ?? new Map()
      /** @type {Map<string, MountedBlock>} */
      const next = new Map()
      /** @type {HTMLElement[]} */
      const ordered = []
      /** @type {RenderedBlock[]} */
      const created = []
      /** @type {Map<string, number>} */
      const occurrences = new Map()

      try {
        for (let index = 0; index < blocks.length; index++) {
          const block = blocks[index]
          // All unrevisioned blocks were captured before any renderer callback.
          // Producer revisions still avoid deep reads when unchanged.
          const baseKey = block.id ? 'id:' + block.id : 'index:' + index
          const occurrence = occurrences.get(baseKey) ?? 0
          occurrences.set(baseKey, occurrence + 1)
          const key = baseKey + '#' + occurrence
          const revision = this.#rendererRevisions.get(block.type) ?? 0
          const signature = this.#blockSignature(block, revision)
          let entry = previous.get(key)
          if (!sameDocument || !entry || entry.type !== block.type || entry.signature !== signature) {
            const rendered = this.#createRenderedBlock(block, ownerDocument, undefined, !hasProducerRevision(block.revision))
            entry = { ...rendered, signature }
            created.push(entry)
          }

          next.set(key, entry)
          ordered.push(entry.element)
        }
      } catch (error) {
        for (const entry of created) this.#disposeRenderedElement(entry)
        this.#releaseAutomaticStylesIfIdle()
        throw error
      }

      // Stage all required styles while both old and new renderer owners
      // are still live, before any mounted DOM is changed.
      const createdByElement = new Map(created.map(entry => [entry.element, entry]))
      const oldWrapperChildren = Array.from(wrapper.childNodes)
      const oldContainerChildren = Array.from(container.childNodes)
      try {
        this.#ensureStyles(ownerDocument)
        // A later renderer or the final stylesheet acquisition can adopt an
        // earlier staged result. Reject the batch before moving accepted DOM.
        for (const entry of created) assertRenderedElementOwnership(entry, ownerDocument)

        // Keep unchanged nodes connected. Replacing the same nodes would
        // reset iframe contexts, focus and custom-element lifecycle state.
        const retained = new Set(ordered)
        for (const child of Array.from(wrapper.childNodes)) {
          if (!retained.has(/** @type {HTMLElement} */ (child))) /** @type {ChildNode} */ (child).remove()
        }
        reconcileMountedChildren(wrapper, ordered, element => {
          // Inserting an earlier custom element may synchronously adopt a
          // still-pending result. Never reclaim it from that newer DOM owner.
          const createdEntry = createdByElement.get(element)
          if (createdEntry) assertRenderedElementOwnership(createdEntry, ownerDocument)
        })
        if (wrapper.parentNode !== container || container.childNodes.length !== 1) {
          container.replaceChildren(wrapper)
        }
        if (provisionalWrapper && (wrapper.parentNode !== container
          || (wrapper.ownerDocument && wrapper.ownerDocument !== ownerDocument))) {
          throw new TypeError('Rendered document wrapper must remain in its owning container and document')
        }
        // The final connected callback can also move an already-inserted
        // provisional result. Keep prior ownership until this check succeeds.
        for (const entry of created) assertRenderedElementOwnership(entry, ownerDocument, wrapper)
      } catch (error) {
        const recoveryErrors = []
        // A host DOM operation may throw after changing the tree. Keep the
        // published previous owners alive until both node lists are restored.
        // A new wrapper may itself have been adopted by its first connected
        // callback. Release our provisional resources without editing that
        // newer parent's subtree or moving it back across a document boundary.
        const canRestoreWrapper = !provisionalWrapper
          || ((!wrapper.parentNode || wrapper.parentNode === container)
            && (!wrapper.ownerDocument || wrapper.ownerDocument === ownerDocument))
        if (canRestoreWrapper) {
          try { restoreChildOrder(wrapper, oldWrapperChildren) }
          catch (failure) { recoveryErrors.push(failure) }
        }
        try { restoreChildOrder(container, oldContainerChildren) }
        catch (failure) { recoveryErrors.push(failure) }
        for (const entry of created) this.#disposeRenderedElement(entry)
        try { this.#releaseAutomaticStylesIfIdle() }
        catch (failure) { recoveryErrors.push(failure) }
        if (recoveryErrors.length) {
          throw new AggregateError([error, ...recoveryErrors], 'Renderer DOM commit failed and recovery was incomplete')
        }
        throw error
      }

      // Publish ownership before calling third-party destroy hooks. On any
      // failed DOM commit the previous entries remain owned and undestroyed.
      this.#mountedContainers.set(container, { ownerDocument, wrapper, blocks: next })
      provisionalWrapper = null
      for (const [key, entry] of previous) {
        if (next.get(key)?.element !== entry.element) this.#disposeRenderedElement(entry)
      }
      // Removing retired styles is post-commit maintenance. A stylesheet host
      // failure cannot roll back an otherwise successful DOM transaction.
      try {
        if (mounted && !sameDocument) this.#releaseAutomaticStylesIfIdle()
        else this.#ensureStyles(ownerDocument)
      }
      catch (error) { warnRendererFailure('Failed to refresh styles after render:', error) }
    } catch (error) {
      if (provisionalWrapper && liveRenderedElements.get(provisionalWrapper) === this) {
        liveRenderedElements.delete(provisionalWrapper)
      }
      // A failed initial renderTo() may have acquired styles before its
      // wrapper existed or before block staging acquired any live results.
      // Preserve styles used by existing mounts or reentrant independent
      // outputs, but release every now-unowned provisional document lease.
      try { this.#releaseAutomaticStylesIfIdle() }
      catch (failure) {
        throw new AggregateError([error, failure], 'Renderer failed and style release was incomplete')
      }
      throw error
    } finally {
      this.#renderingContainers.delete(container)
      this.#activeRenderToCount--
    }
  }

  /**
   * Dispose one result returned by renderBlock()/render(), one renderTo()
   * container, or every resource owned by this renderer instance.
   * @param {HTMLElement} [target]
   */
  destroy(target) {
    if (target ? this.#renderingContainers.has(target) : this.#activeRenderToCount > 0) {
      throw new Error('Cannot destroy renderer output during an active renderTo()')
    }
    // Capture exact owners before calling any disposer. A callback can retire
    // a sibling and publish a successor under the same container/element key;
    // that later output does not belong to this destruction invocation.
    const containers = target
      ? [/** @type {const} */ ([target, this.#mountedContainers.get(target)])]
      : [...this.#mountedContainers]
    const documents = target
      ? [/** @type {const} */ ([target, this.#detachedDocuments.get(target)])]
      : [...this.#detachedDocuments]
    const blocks = target
      ? [/** @type {const} */ ([target, this.#detachedBlocks.get(target)])]
      : [...this.#detachedBlocks]
    for (const [container, mounted] of containers) {
      if (!mounted || this.#mountedContainers.get(container) !== mounted) continue
      // Relinquish ownership before invoking extension code. A disposer may
      // call destroy() again (including on siblings) without double release.
      this.#mountedContainers.delete(container)
      this.#destroyingTargets.add(container)
      try {
        for (const entry of mounted.blocks.values()) this.#disposeRenderedElement(entry)
        // The application or another renderer may have replaced the mount.
        // Retire only the original owned wrapper, never unrelated DOM nodes.
        mounted.wrapper.remove()
      } finally {
        if (liveRenderedElements.get(mounted.wrapper) === this) liveRenderedElements.delete(mounted.wrapper)
        this.#destroyingTargets.delete(container)
      }
    }

    for (const [wrapper, entries] of documents) {
      if (!entries || this.#detachedDocuments.get(wrapper) !== entries) continue
      this.#detachedDocuments.delete(wrapper)
      this.#destroyingTargets.add(wrapper)
      try {
        for (const entry of entries) this.#disposeRenderedElement(entry)
        wrapper.replaceChildren()
      } finally {
        if (liveRenderedElements.get(wrapper) === this) liveRenderedElements.delete(wrapper)
        this.#destroyingTargets.delete(wrapper)
      }
    }

    for (const [element, entry] of blocks) {
      if (!entry || this.#detachedBlocks.get(element) !== entry) continue
      this.#detachedBlocks.delete(element)
      this.#destroyingTargets.add(element)
      try {
        this.#disposeRenderedElement(entry)
        element.replaceChildren()
      } finally {
        this.#destroyingTargets.delete(element)
      }
    }

    // A disposer may create independent output. Never release its styles just
    // because this invocation originally requested destruction of all output.
    this.#releaseAutomaticStylesIfIdle()
  }

  /**
   * Get the class prefix used by this renderer
   * @returns {string}
   */
  getClassPrefix() {
    return this.#config.classPrefix
  }

  /** Keep bundled CSS addressable even when consumers choose a namespace.
   * @param {string} className
   */
  #withStableClass(className) {
    if (this.#config.classPrefix === 'editor') return className
    const sourcePrefix = this.#config.classPrefix + '-'
    if (!className.startsWith(sourcePrefix)) return className
    return className + ' editor-' + className.slice(sourcePrefix.length)
  }

  /** @param {NonNullable<import('./runtimeTypes.js').RendererConfig['theme']>} theme */
  #contentClassName(theme) {
    const prefix = this.#config.classPrefix
    const classes = [`${prefix}-content`]
    if (prefix !== 'editor') classes.push('editor-content')
    if (theme !== 'dark') {
      classes.push(`${prefix}-content--${theme}`)
      if (prefix !== 'editor') classes.push(`editor-content--${theme}`)
    }
    return classes.join(' ')
  }

  /**
   * Bundled renderer styles are authored against the stable `editor-` namespace.
   * Preserve the consumer namespace while adding stable aliases to bundled DOM.
   * Custom renderers without Rector-owned styles are left untouched.
   * @param {HTMLElement} root
   * @param {import('./runtimeTypes.js').BlockRenderer} renderer
   */
  #addBundledStyleAliases(root, renderer) {
    const prefix = this.#config.classPrefix
    if (prefix === 'editor' || !usesBundledRendererStyles(renderer.styles)) return

    const sourcePrefix = prefix + '-'
    /** @type {Element[]} */
    const stack = [root]
    while (stack.length) {
      const element = stack.pop()
      if (!element) continue
      if (typeof element.className === 'string' && element.className) {
        const classes = element.className.split(/\s+/).filter(Boolean)
        const aliases = classes
          .filter(name => name.startsWith(sourcePrefix))
          .map(name => 'editor-' + name.slice(sourcePrefix.length))
        if (aliases.length) element.className = [...new Set([...classes, ...aliases])].join(' ')
      }
      for (const child of element.children ?? []) stack.push(child)
    }
  }

  /**
   * Collect CSS from registered renderers and every still-owned result
   * @returns {string[]}
   */
  getStyleUrls() {
    /** @type {Set<string>} */
    const urls = new Set([baseCssUrl])
    if (this.#config.theme === 'graphite') urls.add(graphiteCssUrl)

    for (const renderer of new Set([...this.#renderers.values(), ...this.#liveRenderers.keys()])) {
      if (renderer.styles) {
        for (const url of renderer.styles) urls.add(url)
      }
    }
    for (const inlineRenderer of this.#inlineRenderers.values()) {
      if (inlineRenderer.styles) for (const url of inlineRenderer.styles) urls.add(url)
    }

    return [...urls]
  }

  /** @param {Document} ownerDocument */
  #inlineParserFor(ownerDocument) {
    let parser = this.#inlineParsers.get(ownerDocument)
    if (!parser) {
      parser = this.#createInlineParser(this.#config.classPrefix, ownerDocument)
      this.#inlineParsers.set(ownerDocument, parser)
    }
    return parser
  }

  /** Keep stylesheet ownership while the output is still provisional. A
   * synchronous renderer can retire the last previously published result.
   * @template T
   * @param {Document} ownerDocument
   * @param {() => T} project
   * @returns {T}
   */
  #withStagedStyles(ownerDocument, project) {
    const outermost = !this.#stagedStyleDocuments.has(ownerDocument)
    if (outermost) this.#stagedStyleDocuments.set(ownerDocument, false)
    try {
      this.#ensureStyles(ownerDocument)
      return project()
    } catch (error) {
      this.#stagedStyleDocuments.set(ownerDocument, true)
      throw error
    } finally {
      if (outermost) {
        const refresh = this.#stagedStyleDocuments.get(ownerDocument)
        this.#stagedStyleDocuments.delete(ownerDocument)
        if (refresh) {
          try { this.#releaseAutomaticStylesIfIdle() }
          catch (error) { warnRendererFailure('Failed to refresh styles after render:', error) }
        }
      }
    }
  }

  /** @param {Document} ownerDocument */
  #ensureStyles(ownerDocument) {
    if (!this.#config.injectStyles && !this.#contentStyleScope) return
    const urls = this.#config.injectStyles ? this.getStyleUrls() : []
    const key = urls.join('\n')
    const current = this.#styleOwners.get(ownerDocument)
    if (current?.key === key) return
    const nextOwner = this.#acquireStyles(urls, ownerDocument)
    this.#styleOwners.set(ownerDocument, { owner: nextOwner, key })
    current?.owner.destroy()
  }

  /** @param {readonly string[]} urls @param {Document} ownerDocument */
  #acquireStyles(urls, ownerDocument) {
    const ui = acquireStyleUrls(urls, ownerDocument)
    let content
    try { content = this.#contentStyleScope ? acquireContentStyles(this.#config.contentStyles, ownerDocument, this.#contentStyleScope) : null }
    catch (error) { ui.destroy(); throw error }
    return { destroy() { try { ui.destroy() } finally { content?.destroy() } } }
  }

  /** @param {Document} ownerDocument */
  #hasLiveResultInDocument(ownerDocument) {
    for (const [container, mounted] of this.#mountedContainers) {
      if (container.ownerDocument === ownerDocument || mounted.wrapper.ownerDocument === ownerDocument) return true
    }
    for (const wrapper of this.#detachedDocuments.keys()) {
      if (wrapper.ownerDocument === ownerDocument) return true
    }
    for (const element of this.#detachedBlocks.keys()) {
      if (element.ownerDocument === ownerDocument) return true
    }
    return false
  }

  /** Release automatic styles after the last rendered result in each document, or unconditionally. */
  #releaseAutomaticStylesIfIdle(force = false) {
    for (const [ownerDocument, entry] of this.#styleOwners) {
      if (this.#stagedStyleDocuments.has(ownerDocument)) {
        this.#stagedStyleDocuments.set(ownerDocument, true)
        continue
      }
      if (!force && this.#hasLiveResultInDocument(ownerDocument)) {
        // A retired renderer may have changed the collected style set.
        this.#ensureStyles(ownerDocument)
        continue
      }
      entry.owner.destroy()
      this.#styleOwners.delete(ownerDocument)
    }
  }

  /**
   * Inject <link> tags for all collected CSS URLs.
   * @param {Document} [ownerDocument]
   * @returns {{ destroy(): void }}
   */
  injectStyles(ownerDocument = globalThis.document) {
    return this.#acquireStyles(this.getStyleUrls(), ownerDocument)
  }
}
