/**
 * Create the default set of inline tools.
 * @param {{ i18n?: import('./types.js').InlineToolsI18n, types?: string[] }} [options]
 * @returns {import('./types.js').InlineTool[]}
 */
export function createDefaultInlineTools(options?: {
    i18n?: import("@shelamkoff/rector-model/inline-tools/types.js").InlineToolsI18n;
    types?: string[];
}): import("@shelamkoff/rector-model/inline-tools/types.js").InlineTool[];
