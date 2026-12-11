---
title: "Carousel block plugin"
outline: deep
editLink: false
---

# Carousel block plugin

Mixed image, video, and sanitized HTML slides with ordering controls and responsive Carousel 2 presentation settings.

## Install and register

```bash
npm install @shelamkoff/rector
```

```js
import { createEditor } from '@shelamkoff/rector'
import { createCarouselPlugin } from '@shelamkoff/rector/plugins/carousel'

const editor = createEditor({
  holder: document.querySelector('#editor'),
  plugins: [createCarouselPlugin()],
})
```

The registered block type is `carousel`. Its factory is also exported by the complete `@shelamkoff/rector/plugins` preset and can be loaded through `@shelamkoff/rector/plugins/async`.

## Data

```json
{
  "slides": [
    { "id": "cover", "type": "image", "src": "https://cdn.example/cover.jpg", "alt": "Cover", "caption": "Opening slide", "thumb": "https://cdn.example/cover-thumb.jpg", "lazy": false, "meta": { "category": "intro" } },
    { "id": "clip", "type": "video", "src": "https://cdn.example/clip.mp4", "poster": "https://cdn.example/poster.jpg", "caption": "Video" },
    { "id": "note", "type": "html", "html": "<strong>Sanitized HTML</strong>" }
  ],
  "options": {
    "loop": true,
    "autoplay": false,
    "autoplayDelay": 5000,
    "navigation": true,
    "pagination": true,
    "thumbnails": false,
    "aspectRatio": "16 / 9",
    "slidesPerView": 1.15,
    "slidesPerScroll": "auto",
    "gap": 12,
    "transition": "slide",
    "breakpoints": { "720": { "slidesPerView": 2.25, "gap": 16 } }
  }
}
```

This example shows the `data` of a `carousel` block with `dataVersion: 1`.
Documents with the original options continue to load. New settings are optional.

### Field reference

| Field | Required | Meaning and constraints |
| --- | --- | --- |
| `slides` | yes | Array, empty by default. Every slide needs a non-empty unique `id` and a `type` of `image`, `video`, or `html`. |
| `slides[].src` | image/video | Canonical media URL. Image and video slides cannot omit it. |
| `slides[].html` | HTML | HTML source string. An empty string is valid. Display sanitizes the HTML, and source actions also validate their input. |
| `slides[].poster` | no | Optional media-policy poster URL for a video. |
| `slides[].alt`, `slides[].caption` | no | `alt` describes media for accessibility. `caption` is visible slide text. |
| `slides[].thumb` | no | Media URL for a thumbnail. Images use their source and videos use their poster when `thumb` is omitted. |
| `slides[].lazy` | no | Boolean. `true` lets the renderer defer this slide's content until it is needed. `false` keeps this slide eager when lazy loading is enabled for the carousel. |
| `slides[].meta` | no | Application metadata stored as a JSON object. |
| `options.loop`, `options.autoplay`, `options.navigation`, `options.pagination`, `options.thumbnails` | yes | Boolean behavior controls. Defaults are respectively `false`, `false`, `true`, `true`, and `false`. |
| `options.autoplayDelay` | yes | Delay in milliseconds. Defaults to `3000` for omitted or invalid values. Positive finite input is rounded down to an integer within `1` to `2147483647`. |
| `options.aspectRatio` | no | `auto` or a positive numeric ratio written as `width / height`, for example `16 / 9`. |
| `options.slidesPerView`, `options.slidesPerScroll` | no | Visible slides is a positive finite number and can be fractional. The scroll step is a positive integer or `auto`. Both default to `1`. |
| `options.orientation`, `options.viewportHeight` | no | `horizontal` by default, or `vertical`. In vertical mode, a positive height sets the viewport in CSS pixels. If omitted, the stylesheet sets the height. |
| `options.layout` | no | `standard` by default, or `expand` to enlarge the active card. The expanding layout requires `slidesPerView: 1`. |
| `options.expandVisible`, `options.expandRatio`, `options.expandPeek` | no | Expanding layout preview count and active card scale are at least `1` and default to `2.5`. The leading inset is nonnegative, defaults to `32` pixels and is limited to a quarter of the viewport. |
| `options.gap`, `options.transitionDuration` | no | Nonnegative slide gap in pixels and transition duration in milliseconds. Default to `0` and `400`, respectively. |
| `options.transition` | no | Transition name or one of the surface transition objects below. Defaults to `slide`. |
| `options.startIndex`, `options.ariaLabel` | no | Initial zero-based slide index and nonempty accessible region name. The default initial index is `0`. The renderer localizes the name when omitted. |
| `options.breakpoints` | no | Object keyed by minimum window width in CSS pixels. Matching widths apply in ascending order. Each cumulative setting must be valid. Overrides can set layout, navigation geometry settings and the transition. Keep `plugins` and `startIndex` in the base options and use one level of breakpoints. |
| `options.runtimePreset` | no | Identifier of a registered application preset for preview and document output. [Renderer setup](/reference/editor/renderers/carousel#application-presets) |

A short looping track can create up to `128` decorative copies. The renderer
uses `slidesPerView`, or `expandVisible` in the expanding layout, to determine
how many copies are needed at each width. Tracks with enough original slides
and non-looping tracks can show larger collections without copies.

### Transitions

Built-in names are `slide`, `fade`, `stairs`, `stairs-horizontal`, `pixel`,
`curtain`, `diamond-wipe`, `directional-wipe`, `clock-wipe`, `aperture-wipe`,
`polka-dots`, `grid-flip`, `doorway`, and `water-drop`. `fade` requires the
standard layout. It crossfades a single visible slide and uses track movement
when more than one slide is visible.

Use `{ "kind": "surface-crossfade" }` or `{ "kind": "surface-page-turn" }` for a
transition between visual snapshots. Either object can include a nonempty
`name` and `commitAt` from `0` to `1`. The default commit point is `1`, the end
of the transition. Page turn also accepts a positive `perspective` in pixels,
defaulting to `1200`. Snapshots are decorative and the original slide content
keeps its existing resources.

### Optional plugins

Put these settings in `options.plugins`. An empty object enables a plugin
with defaults unless the row specifies a separate switch. Saved options and
control labels are JSON values.

| Plugin key | Settings | Availability and defaults |
| --- | --- | --- |
| `arrows` | `hideOnEdge`, `hideOnIdle` | Uses `navigation`. Hides unavailable arrows at the ends by default. Hiding idle arrows is optional, with touch and keyboard access retained. |
| `dots` | `clickable` | Uses `pagination`. Page indicators are clickable by default. |
| `thumbnails` | `width`, `height`, `position` | Uses `thumbnails`. Positive pixel dimensions default to `60` by `40`. Position is `bottom`, `left`, or `right`. |
| `keyboard` | `scope` or `false` for the plugin | Enabled with `container` scope by default. `document` enables document-wide keys. |
| `swipe` | `threshold`, `mouse`, `resistance`, or `false` for the plugin | Touch and mouse are enabled by default. The nonnegative threshold defaults to `50` pixels. Edge resistance ranges from `0` to `1` and defaults to `0.3`. |
| `autoplay` | `pauseOnHover`, `pauseOnFocus`, `pauseOnInteraction` | Uses `autoplay` and the delay in `autoplayDelay`. All three pause options default to `true`. |
| `autoScroll` | `speed`, `direction`, `autoStart`, `pauseOnHover`, `pauseOnFocus`, `pauseOnInteraction`, `respectReducedMotion` | Continuous movement instead of interval autoplay. Speed defaults to `40` pixels per second and must be positive. Direction is `forward` or `backward`. Automatic start, hover and focus pauses, and reduced motion are enabled by default. Set `pauseOnInteraction` to `true` to stop until explicitly restarted after manual navigation. |
| `controls` | `playPause`, `progress`, `counter`, `position`, `labels` | Defaults show play/pause, a circular time indicator and the slide counter below the viewport. Use `progress: 'bar'` or `false` and `position: 'overlay'` to change these defaults. Play/pause and time progress require interval autoplay. The counter also works on its own. |
| `lazyLoad` | `rootMargin`, `threshold`, `preload` | Defers content in active browser windows with `IntersectionObserver`. The root margin uses one to four pixel or percentage values and defaults to `200px`. The threshold is `0` to `1` and defaults to `0`. Preload is a nonnegative integer and defaults to `1`. Set a slide's `lazy` to `false` to keep it eager. An individual `lazy: true` also enables lazy loading when plugin options are omitted. |
| `parallax` | `factor` | Finite amount of parallax. Defaults to `0.2` and takes effect within the range from `0` to `1`. |
| `focusEffect` | `scale`, `opacity`, `offset`, `selector`, `name` | Inactive scale and opacity range from `0` to `1`, with defaults of `0.9` and `0.6`. `offset` is finite cross-axis displacement in pixels and defaults to `0`. A CSS selector can target content within each slide. By default the effect targets direct children. |

`controls.labels` accepts nonempty plain text for `play`, `pause`, `progress`,
`counter`, and `controls`. Omitted labels use the editor or renderer locale.
The counter counts original slides and pagination tracks navigation pages.
Choose either `autoplay: true` or `plugins.autoScroll` for a carousel.
Continuous scrolling stops at the end in a finite layout and wraps when the
carousel loops.

Every slide requires a stable `id` and a `type` of `image`, `video`, or `html`. Media sources pass the shared URL policy; HTML is sanitized. Without `uploadFile`, images become data URLs and videos use temporary object URLs, so persistent video documents require an uploader. The document renderer requires `@shelamkoff/carousel`.

## Configuration

Every built-in block plugin accepts two style ownership options: `injectStyles?: boolean` defaults to `true`; set it to `false` when the host bundles that plugin's CSS. `css?: string` adds one host-provided stylesheet URL after the plugin default, or acts as the replacement URL when default injection is disabled.

When automatic styles are disabled, include
`@shelamkoff/rector/styles/plugins/carousel.css` for authoring and
`@shelamkoff/rector/styles/renderers/carousel.css` for playback preview and
publication. The renderer stylesheet includes the Carousel dependency styles.

For automatic styles in Vite development, add `@shelamkoff/carousel` to
`optimizeDeps.exclude` so its stylesheet URL is resolved from the package.
The explicit stylesheet imports also work in development.

HTML slides in editor and output use scriptless content documents. Supply their theme and classes through the editor and renderer's application-owned `contentStyles` CSS-text array. Page stylesheets are not copied. Explicit content styles remain available with `injectStyles:false`, and viewport lengths refer to the containing page window.

`uploadFile?: (file: File, context: { signal: AbortSignal }) => Promise<{ url: string; poster?: string }>` persists image or video files. `actions?: Array<{ icon?; label; handler({ signal }): Promise<CarouselSlide[] | null> }>` adds application-provided slide sources. Both callbacks must respect the supplied abort signal.

Supply `runtimePresets` to `createCarouselPlugin({ runtimePresets })` to use
registered application presets in the settings preview. Register the same
factories with the renderer to apply them to published output. Each preset may
provide functions, custom effects, or plugins in application code. See the
factory arguments and merge rules in the [renderer setup](/reference/editor/renderers/carousel#application-presets).

## Application file sources

Use `uploadFile` for image or video `File` objects and `actions` for existing slides selected from a media library, cloud drive, or another application-owned catalog. One action may return mixed image, video, and HTML slides.

```js
const carousel = createCarouselPlugin({
  actions: [{
    label: 'Media library',
    async handler({ signal }) {
      const assets = await openMediaLibrary({
        accept: ['image/*', 'video/*', 'text/html'],
        multiple: true,
        signal,
      })
      return assets?.map(asset => asset.type === 'html'
        ? {
            id: asset.id,
            type: 'html',
            html: asset.html,
            caption: asset.caption,
          }
        : {
            id: asset.id,
            type: asset.type,
            src: asset.url,
            alt: asset.alt,
            poster: asset.poster,
            caption: asset.caption,
          }) ?? null
    },
  }],
})
```

Media slides use `type: 'image' | 'video'` and `src`. HTML slides use `type: 'html'` and `html`. Supply stable `id` values that are unique among the returned and existing slides. The plugin preserves these identifiers and rejects the selection if a duplicate remains after validation. For JavaScript inputs with a missing identifier, it generates one. Unusable entries are ignored. Return `null` when selection is cancelled. The complete selection becomes one undo/redo step. See [File sources and media libraries](https://shelamkoff.github.io/editor/guide/file-sources) for upload, cancellation, validation, and reusable adapter guidance.

**Delete** removes the active slide. Deleting the last slide also cancels source requests already in progress. A new request in the current block can still add slides. Removing the block discards its pending results.

## Capabilities

Use **insert by URL** or **insert HTML** in the empty Carousel dropzone. On a populated Carousel,
open **Add** to upload files or insert a slide by URL, sanitized HTML, or a
configured media library.

**Settings** opens the drawer on the right, including on an empty Carousel.
Select a slide to edit its source and metadata or change its **Slide position**.
You can make several basic changes in the open drawer. Autoplay in the editor
pauses while the drawer is open or a caption, source field or media control is
focused. Closing Settings resumes playback when no such control is focused.
Without looping, it stops at the last slide. Use the block menu for moving, duplicating,
converting or deleting the block.

Open **Advanced settings** in the drawer to configure responsive
layout, transitions, playback, navigation and effects. Choose **Preview** to
inspect the current draft and **Apply** to save it as one history step. The
preview shows formatted captions and displays inline widget references as
document tokens. Previewing and navigating add no history entry. Close settings
to resume editing the selected slide and its caption.

## Undo, lifecycle, and styles

Each mounted block receives a scoped context. Use `context.updateData(producer)` for data changes, `context.commitDomMutation(operation)` for protected rich-text edits, and `context.beginTask()` for asynchronous results. Each completed action creates one history step. The block instance and its per-editor runtime release their resources through `destroy()`; Rector releases owned styles when their final owner is removed.

Do not remove the editor holder without first calling `editor.destroy()`.

## Document output

Use the matching renderer from `@shelamkoff/rector/renderer/renderers/carousel`. The VitePress guide documents configuration, commands and history, extension contracts, the current document format, styling, security, and lifecycle in a sequential form.
