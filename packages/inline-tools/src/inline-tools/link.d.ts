/**
 * Create the link inline tool with a drill-down URL input panel.
 * @param {string} linkPlaceholder — i18n placeholder for the input
 * @param {string} linkLabel — i18n label for the tool
 * @param {{ apply?: string, unlink?: string }} [actionLabels]
 * @returns {import('./types.js').InlineTool}
 */
export function createLinkTool(linkPlaceholder: string, linkLabel: string, actionLabels?: {
    apply?: string;
    unlink?: string;
}): import("@shelamkoff/rector-model/inline-tools/types.js").InlineTool;
