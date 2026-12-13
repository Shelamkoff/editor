/**
 * Bind one tool to its mount-scoped selection authority. A fresh mount gets
 * different bookmark provenance; no raw selection/highlight controller leaks.
 *
 * @returns {{
 *   port: import('./types.js').InlineSelectionPort & { isValid(bookmark: import('./types.js').InlineSelectionBookmark): boolean },
 *   bind: (port: import('./types.js').InlineSelectionPort | null) => void,
 * }}
 */
export function createSelectionPortBinding(): {
    port: import("@shelamkoff/rector-model/inline-tools/types.js").InlineSelectionPort & {
        isValid(bookmark: import("@shelamkoff/rector-model/inline-tools/types.js").InlineSelectionBookmark): boolean;
    };
    bind: (port: import("@shelamkoff/rector-model/inline-tools/types.js").InlineSelectionPort | null) => void;
};
/** Split ordinary wrappers to isolate an authored leaf without cloning
 * protected descendants, native controls, or inline-widget DOM ownership.
 * @param {Node} text
 * @param {HTMLElement} ancestor
 * @returns {void}
 */
export function isolateAncestor(text: Node, ancestor: HTMLElement): void;
/**
 * Wrap or unwrap a selection with an inline tag.
 * @param {string} tagName
 * @param {Range} range
 * @param {(element: HTMLElement) => boolean} [matches]
 * @returns {void}
 */
export function toggleTag(tagName: string, range: Range, matches?: (element: HTMLElement) => boolean): void;
/**
 * Find the closest .oe-editor root from a DOM node.
 * Avoids global querySelector — works with multiple editor instances.
 * @param {Node | null | undefined} [node]
 * @returns {HTMLElement | null}
 */
export function getEditorRoot(node?: Node | null | undefined): HTMLElement | null;
/**
 * Find the text node and offset at a given character position.
 * @param {Node} container
 * @param {number} charOffset
 * @param {'start' | 'end'} [bias='start'] - when the offset lands exactly at a
 *   node boundary, 'start' prefers the beginning of the next node (for range
 *   start points), 'end' prefers the end of the current node (for range end
 *   points). This avoids creating ranges that inadvertently cross into adjacent
 *   inline wrappers.
 * @returns {{ node: Node, offset: number } | null}
 */
export function findNodeAtOffset(container: Node, charOffset: number, bias?: "start" | "end"): {
    node: Node;
    offset: number;
} | null;
/**
 * Create a simple tag-based inline tool.
 * @param {string} type
 * @param {string} title
 * @param {string} icon
 * @param {string} tag
 * @param {string} [shortcut]
 * @returns {import('./types.js').InlineTool}
 */
export function createSimpleInlineTool(type: string, title: string, icon: string, tag: string, shortcut?: string): import("@shelamkoff/rector-model/inline-tools/types.js").InlineTool;
/**
 * Find the contentEditable block element from the current selection.
 * @param {Document} [ownerDocument]
 * @returns {HTMLElement | null}
 */
export function getBlockElement(ownerDocument?: Document): HTMLElement | null;
/**
 * Find the plugin-owned root of the block containing the current selection.
 * Unlike {@link getBlockElement}, this returns the block content root rather
 * than one nested editable field, so block-level settings survive plugins
 * with several text fields.
 * @param {Document} [ownerDocument]
 * @returns {HTMLElement | null}
 */
export function getBlockContentElement(ownerDocument?: Document): HTMLElement | null;
/**
 * Find the contentEditable ancestor of a range's start.
 * Returns null for cross-block ranges (start and end in different contenteditables).
 * @param {Range} range
 * @returns {HTMLElement | null}
 */
export function getContentEditable(range: Range): HTMLElement | null;
/**
 * Resolve the DOM root to walk for range operations.
 * Uses contenteditable for single-block ranges, commonAncestorContainer for cross-block.
 * @param {Range} range
 * @returns {HTMLElement | null}
 */
export function getWalkRoot(range: Range): HTMLElement | null;
/**
 * Collect text nodes within a range, clipped to range boundaries.
 * @param {HTMLElement} walkRoot
 * @param {Range} range
 * @returns {{ node: Text, startOffset: number, endOffset: number }[]}
 */
export function collectTextTargets(walkRoot: HTMLElement, range: Range): {
    node: Text;
    startOffset: number;
    endOffset: number;
}[];
/**
 * Normalize contenteditables after DOM manipulation.
 * @param {HTMLElement | null} singleCe - single contenteditable (null for cross-block)
 * @param {HTMLElement} walkRoot
 * @returns {void}
 */
export function normalizeAfterEdit(singleCe: HTMLElement | null, walkRoot: HTMLElement): void;
/**
 * Create a standard back button for inline toolbar drill-down panels.
 * @param {Pick<import('./types.js').InlineToolActionContext, 'close' | 'range' | 'backLabel'> & Partial<Pick<import('./types.js').InlineToolActionContext, 'showTooltip' | 'hideTooltip'>>} ctx
 * @returns {HTMLElement}
 */
export function createBackButton(ctx: Pick<import("@shelamkoff/rector-model/inline-tools/types.js").InlineToolActionContext, "close" | "range" | "backLabel"> & Partial<Pick<import("@shelamkoff/rector-model/inline-tools/types.js").InlineToolActionContext, "showTooltip" | "hideTooltip">>): HTMLElement;
export { removeEmptyInlineTags } from "./inlineContent.js";
/** SVG markup for the bold formatting control. */
export const ICON_BOLD: string;
/** SVG markup for the italic formatting control. */
export const ICON_ITALIC: string;
/** SVG markup for the link formatting control. */
export const ICON_LINK: string;
/** SVG markup for the inline-code formatting control. */
export const ICON_CODE: string;
/** SVG markup for the text-highlight formatting control. */
export const ICON_HIGHLIGHT: string;
/** SVG markup for the strikethrough formatting control. */
export const ICON_STRIKETHROUGH: string;
/** SVG markup for the left-alignment control. */
export const ICON_ALIGN_LEFT: string;
/** SVG markup for the center-alignment control. */
export const ICON_ALIGN_CENTER: string;
/** SVG markup for the right-alignment control. */
export const ICON_ALIGN_RIGHT: string;
/** SVG markup for the justified-alignment control. */
export const ICON_ALIGN_JUSTIFY: string;
/** SVG markup for the remove-link control. */
export const ICON_UNLINK: string;
/** SVG markup for confirmation controls. */
export const ICON_CHECK: string;
/** SVG markup for the clear-formatting control. */
export const ICON_CLEAR: string;
import { ICON_BACK } from '@shelamkoff/rector-model/shared/editorIcons.js';
import { getTextOffset } from '@shelamkoff/rector-model/shared/textOffset.js';
export { ICON_BACK, getTextOffset };
