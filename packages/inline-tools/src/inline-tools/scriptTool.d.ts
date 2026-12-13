/**
 * Create combined superscript/subscript tool with a dropdown panel.
 * @param {{ sup: string, sub: string, none: string }} labels
 * @returns {import('./types.js').InlineTool}
 */
export function createScriptTool(labels: {
    sup: string;
    sub: string;
    none: string;
}): import("@shelamkoff/rector-model/inline-tools/types.js").InlineTool;
