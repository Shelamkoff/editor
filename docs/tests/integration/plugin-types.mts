import { colorWidgetSchema } from '@shelamkoff/rector-renderer-color/schema'
import type {} from '@shelamkoff/rector-plugin-gallery'
import type {} from '@shelamkoff/rector-plugin-poll'
import type { I18nMessages } from '@shelamkoff/rector-model/core/types.js'

const labels: Array<keyof I18nMessages> = [
  'plugin.gallery.settingsTitle',
  'plugin.gallery.closeSettings',
  'plugin.poll.removeOption',
]

const value: string = colorWidgetSchema.createDefault().value
colorWidgetSchema.encode({ value })
// @ts-expect-error CSS colors must be strings
colorWidgetSchema.encode({ value: 42 })
