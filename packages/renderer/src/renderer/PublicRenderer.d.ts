/** @param {unknown} value @param {string} label */
export function assertOptionalRecord(value: unknown, label: string): void;
/** @template T @template U
 * @param {readonly T[]} value @param {string} label @param {(entry: T) => U} read
 * @returns {U[]} */
export function snapshotDenseArray<T, U>(value: readonly T[], label: string, read: (entry: T) => U): U[];
/** @typedef {{
 *   prepareConfig?: (config: import('./runtimeTypes.js').RendererConfig) => void,
 *   createRenderers: (classPrefix: string, locale: Record<string, import('@shelamkoff/rector-model/shared/localeTypes.js').LocaleValue>, config: import('./runtimeTypes.js').RendererConfig) => Map<string, import('./runtimeTypes.js').BlockRendererDefinition>,
 *   createInlineParser?: import('./RendererRuntime.js').InlineParserFactory,
 * }} RendererPreset */
export class PublicRenderer extends RendererRuntime {
    /** @param {import('./runtimeTypes.js').RendererConfig | undefined} input
     * @param {RendererPreset} preset */
    constructor(input: import("@shelamkoff/rector-model/renderer/runtimeTypes.js").RendererConfig | undefined, preset: RendererPreset);
    /** @param {import('./runtimeTypes.js').BlockRendererDefinition} renderer @returns {this} */
    registerRenderer(renderer: import("@shelamkoff/rector-model/renderer/runtimeTypes.js").BlockRendererDefinition): this;
}
export type RendererPreset = {
    prepareConfig?: (config: import("@shelamkoff/rector-model/renderer/runtimeTypes.js").RendererConfig) => void;
    createRenderers: (classPrefix: string, locale: Record<string, import("@shelamkoff/rector-model/shared/localeTypes.js").LocaleValue>, config: import("@shelamkoff/rector-model/renderer/runtimeTypes.js").RendererConfig) => Map<string, import("@shelamkoff/rector-model/renderer/runtimeTypes.js").BlockRendererDefinition>;
    createInlineParser?: import("./RendererRuntime.js").InlineParserFactory;
};
import { RendererRuntime } from './RendererRuntime.js';
