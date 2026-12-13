/**
 * Create the model-first alignment control. Alignment belongs to block tunes,
 * never to plugin DOM or data fields.
 *
 * @param {{ left: string, center: string, right: string, justify: string }} labels
 * @returns {import('./types.js').InlineTool}
 */
export function createAlignTool(labels: {
    left: string;
    center: string;
    right: string;
    justify: string;
}): import("@shelamkoff/rector-model/inline-tools/types.js").InlineTool;
