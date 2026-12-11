import type { CarouselOptions, CarouselSlide } from '../shared/blockDataTypes.js'
import type { CarouselOptions as CarouselLibraryOptions, CarouselPlugin } from '@shelamkoff/carousel'

export interface CarouselRuntimePresetContext {
    /** Detached root of the result being prepared. */
    readonly root: HTMLElement
    readonly ownerDocument: Document
    /** Detached snapshots of the persisted settings and slide records. */
    readonly options: Readonly<CarouselOptions>
    readonly slides: readonly Readonly<CarouselSlide>[]
    /** Built-in plugins selected by the saved settings for this instance. */
    readonly plugins: readonly CarouselPlugin[]
}

export type CarouselRuntimePreset = (context: CarouselRuntimePresetContext) => Partial<CarouselLibraryOptions>

export interface CarouselRendererConfig {
    /** Trusted application factories selected by a saved runtimePreset id. */
    readonly runtimePresets?: Readonly<Record<string, CarouselRuntimePreset>>
}
