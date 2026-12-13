import type { EditorBlockData } from '../shared/documentTypes.js'
import type { LocaleValue } from '../shared/localeTypes.js'
import type { BlockDataSchema, InlineWidgetSchema } from '../plugin-kit/types.js'
export type { LocaleValue, PluralForms } from '../shared/localeTypes.js'
// ── Renderer Interfaces ─────────────────────────────────────────────────────

export type InlineParser = (text: string) => DocumentFragment

export interface RendererContext {
    /** Document that owns the render target and all DOM created for it. */
    readonly ownerDocument: Document
    /** Configured application-owned CSS text; optional for standalone renderer-factory calls. */
    readonly contentStyles?: readonly string[]
    /** Scope for rich-text fields that a renderer creates after its initial render. */
    readonly contentStyleScopeId?: string
}

export interface BlockRenderer<T extends EditorBlockData = EditorBlockData> {
    type: T['type']
    styles?: string[]
    render(block: T, parseInline: InlineParser, context?: RendererContext): HTMLElement
    /** Release observers, global listeners, and third-party instances. */
    destroy?(element: HTMLElement): void
}

/** Public renderer registration bound to the same canonical schema as editing. */
export interface BlockRendererDefinition<T extends EditorBlockData = EditorBlockData>
    extends BlockRenderer<T> {
    readonly schema: BlockDataSchema<any>
}

export interface RendererConfig {
    /** Automatically load base and registered-renderer styles on first render. Default: true. */
    injectStyles?: boolean
    /** Explicit application-owned CSS text for document content; independent of automatic UI styles. */
    contentStyles?: readonly string[]
    /** Namespace used by generated renderer classes. Default: 'editor'. */
    classPrefix?: string
    /** Throw for an unregistered block instead of rendering a placeholder. Default: true. */
    throwOnUnknown?: boolean
    /** Theme for the rendered output. Default: 'dark'. */
    theme?: 'dark' | 'light' | 'graphite'
    /** Content-free notification for malformed built-in block data. */
    onValidationError?: (issue: import('../shared/documentTypes.js').DocumentValidationIssue & {
        readonly type: string
    }) => void | Promise<void>
    /** Flat locale dictionary for renderer strings. Keys use `renderer.*` prefix. */
    locale?: Record<string, LocaleValue>
    /** Read-only inline widget renderers used to project canonical inline records. */
    inlineRenderers?: InlineWidgetRenderer[]
}

/** Read-only projection contract for one canonical inline-widget type. */
export interface InlineWidgetRenderer<
    Data extends object = object
> {
    readonly type: string
    readonly styles?: readonly string[]
    readonly schema: InlineWidgetSchema<Data>
    render(id: string, data: Readonly<Data>, context: { readonly ownerDocument: Document; readonly insideLink?: true }): HTMLElement
}
