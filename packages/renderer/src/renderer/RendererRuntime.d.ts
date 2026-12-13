/**
 * Renders Rector document blocks to DOM elements.
 */
export class RendererRuntime {
    /**
     * @param {import('./runtimeTypes.js').RendererConfig} config
     * @param {(prefix: string, locale: Record<string, import('@shelamkoff/rector-model/shared/localeTypes.js').LocaleValue>) => Map<string, import('./runtimeTypes.js').BlockRendererDefinition>} createRenderers
     * @param {InlineParserFactory} [createParser]
     * @param {{validateEnvelopes?: boolean}} [options]
     */
    constructor(config: import("@shelamkoff/rector-model/renderer/runtimeTypes.js").RendererConfig, createRenderers: (prefix: string, locale: Record<string, import("@shelamkoff/rector-model/shared/localeTypes.js").LocaleValue>) => Map<string, import("@shelamkoff/rector-model/renderer/runtimeTypes.js").BlockRendererDefinition>, createParser?: InlineParserFactory, options?: {
        validateEnvelopes?: boolean;
    });
    /**
     * Register a custom block renderer.
     * @param {import('./runtimeTypes.js').BlockRendererDefinition} renderer
     * @param {string} [resolvedType] Type already observed at the public boundary.
     * @returns {this}
     */
    registerRenderer(renderer: import("@shelamkoff/rector-model/renderer/runtimeTypes.js").BlockRendererDefinition, resolvedType?: string): this;
    /**
     * Unregister a block renderer
     * @param {string} type
     * @returns {this}
     */
    unregisterRenderer(type: string): this;
    /**
     * Check if a block type is supported
     * @param {string} type
     * @returns {boolean}
     */
    hasRenderer(type: string): boolean;
    /**
     * Get list of all registered block types
     * @returns {string[]}
     */
    getRegisteredTypes(): string[];
    /**
     * Render a single block to HTMLElement
     * @param {import('@shelamkoff/rector-model/types').EditorBlockData} block
     * @returns {HTMLElement}
     */
    renderBlock(block: import("@shelamkoff/rector-model/shared/documentTypes.js").EditorBlockData): HTMLElement;
    /**
     * Render all blocks into a wrapper element with CSS variable scope.
     * @param {import('@shelamkoff/rector-model/types').EditorOutputData} data
     * @returns {HTMLElement}
     */
    render(data: import("@shelamkoff/rector-model/shared/documentTypes.js").EditorOutputData): HTMLElement;
    /**
     * Incrementally render blocks to a container. Stable block ids reuse their
     * DOM and renderer resources; changed blocks alone are replaced.
     * @param {import('@shelamkoff/rector-model/types').EditorOutputData} data
     * @param {HTMLElement} container
     * @returns {void}
     */
    renderTo(data: import("@shelamkoff/rector-model/shared/documentTypes.js").EditorOutputData, container: HTMLElement): void;
    /**
     * Dispose one result returned by renderBlock()/render(), one renderTo()
     * container, or every resource owned by this renderer instance.
     * @param {HTMLElement} [target]
     */
    destroy(target?: HTMLElement): void;
    /**
     * Get the class prefix used by this renderer
     * @returns {string}
     */
    getClassPrefix(): string;
    /**
     * Collect CSS from registered renderers and every still-owned result
     * @returns {string[]}
     */
    getStyleUrls(): string[];
    /**
     * Inject <link> tags for all collected CSS URLs.
     * @param {Document} [ownerDocument]
     * @returns {{ destroy(): void }}
     */
    injectStyles(ownerDocument?: Document): {
        destroy(): void;
    };
    #private;
}
export type RenderedBlock = {
    element: HTMLElement;
    type: string;
    renderer?: import("@shelamkoff/rector-model/renderer/runtimeTypes.js").BlockRendererDefinition;
    styleOwnerDocument?: Document;
    releaseInline?: () => void;
};
export type MountedBlock = RenderedBlock & {
    signature: string;
};
export type ProjectWidgets = (fragment: DocumentFragment) => void;
export type InlineParserFactory = (classPrefix: string, ownerDocument: Document) => (text: string, ownsElement?: (element: HTMLElement) => boolean, projectWidgets?: ProjectWidgets) => DocumentFragment;
