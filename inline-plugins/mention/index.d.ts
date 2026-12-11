import type { InlineWidgetRenderer } from '../../renderer/runtimeTypes.js'
import type { MentionWidgetData } from './pluginTypes.js'
export type * from './pluginTypes.js'
export { createMentionPlugin } from './pluginTypes.js'

export function createMentionRenderer(
  trigger?: string,
): InlineWidgetRenderer<MentionWidgetData>
