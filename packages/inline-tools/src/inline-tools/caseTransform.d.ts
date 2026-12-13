/**
 * Create inline tool that toggles selected text between UPPERCASE and lowercase.
 *
 * @param {string} label
 * @returns {import('./types.js').InlineTool}
 */
export function createCaseTransformTool(label: string): import("@shelamkoff/rector-model/inline-tools/types.js").InlineTool;
export type CaseTarget = {
    node: Text;
    start: number;
    end: number;
};
