import type { RendererConfig as RuntimeRendererConfig } from './runtimeTypes.js'
import type { BlockType } from '../shared/blockDataTypes.js'
import type { PollRendererConfig } from './pollTypes.js'
import type { CarouselRendererConfig } from './carouselTypes.js'

export type { PollDataSource, PollRendererConfig } from './pollTypes.js'
export type { CarouselRuntimePreset, CarouselRuntimePresetContext, CarouselRendererConfig } from './carouselTypes.js'
export type { BlockRenderer, BlockRendererDefinition, InlineParser, InlineWidgetRenderer, LocaleValue, PluralForms, RendererContext } from './runtimeTypes.js'

export interface RendererConfig extends RuntimeRendererConfig {
    /** Default renderers to construct. Omit to keep the complete public preset. */
    blockTypes?: BlockType[]
    /** Per-built-in-renderer runtime configuration. */
    blockConfigs?: {
        poll?: PollRendererConfig
        carousel?: CarouselRendererConfig
        [type: string]: unknown
    }
}
