// Tabler Icons. Kept in one module so the block view never invents glyphs.
import { createSvgIcon } from '../../shared/editorIcons.js'

export {
  MEDIA_ICON_BACK as ICON_BACK,
  MEDIA_ICON_CHEVRON_RIGHT as ICON_CHEVRON,
  MEDIA_ICON_SETTINGS as ICON_SETTINGS,
  MEDIA_ICON_TRASH as ICON_TRASH,
  MEDIA_ICON_UPLOAD as ICON_UPLOAD,
  MEDIA_ICON_URL as ICON_URL,
} from '../shared/mediaActionIcons.js'

export const ICON = createSvgIcon('<path d="M15 6l.01 0"/><path d="M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3l0 -8"/><path d="M3 13l4 -4a3 5 0 0 1 3 0l4 4"/><path d="M13 12l2 -2a3 5 0 0 1 3 0l3 3"/><path d="M8 21l.01 0"/><path d="M12 21l.01 0"/><path d="M16 21l.01 0"/>')
export const ICON_SELECT = ICON.replace('width="16" height="16"', 'width="40" height="40"')
export const ICON_REPLACE = createSvgIcon('<path d="M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4"/><path d="M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4"/>', 14)
export const ICON_CODE = createSvgIcon('<path d="M7 8l-4 4l4 4"/><path d="M17 8l4 4l-4 4"/><path d="M14 4l-4 16"/>', 14)
export const ICON_PREVIOUS = createSvgIcon('<path d="M15 6l-6 6l6 6"/>', 18)
export const ICON_NEXT = createSvgIcon('<path d="M9 6l6 6l-6 6"/>', 18)
