export class EditorRenderer extends PublicRenderer {
    /** @param {import('./runtimeTypes.js').RendererConfig} [config] */
    constructor(config?: import("@shelamkoff/rector-model/renderer/runtimeTypes.js").RendererConfig);
}
export { createParagraphRenderer };
import { PublicRenderer } from './PublicRenderer.js';
import { createParagraphRenderer } from '@shelamkoff/rector-renderer-paragraph';
