---
layout: page
calyth: true
footer: false
---

<script setup>
import HomePage from './.vitepress/theme/components/HomePage.vue'

const texts = {
  heroTitle: 'Rector',
  heroSub: 'A block editor for the browser. Combine text, tables and media, save documents as JSON and render them on your site.',
  btnGetStarted: 'Get started',
  btnDemo: 'Open demo',
  featuresTitle: 'Editor features',
  features: [
    { title: 'Block Architecture', description: 'Independent editable blocks with explicit serialization, validation, lifecycle, and document renderer contracts.' },
    { title: 'Block Plugins', description: 'Paragraph, media, carousels, tables, layouts, polls, people, attachments, previews, and more — each individually importable.' },
    { title: 'Inline Tools', description: 'Twelve default tools for formatting, links, code, color, font size, alignment, scripts, case, and cleanup.' },
    { title: 'Drag & Drop', description: 'Reorder blocks with keyboard-accessible controls, drag handles, selection, and configurable animation.' },
    { title: 'Undo / Redo', description: 'One completed action is one ordered history step across formatting, widgets, paste, split/merge, and block commands.' },
    { title: 'Versioned JSON', description: 'A strict current document contract with explicit schema versions and plugin-owned data.' },
    { title: 'i18n', description: 'Built-in English and Russian dictionaries with scoped localization contracts for extensions.' },
    { title: 'Themes', description: 'Light and dark editor themes built on CSS custom properties and runtime-selectable appearance.' },
    { title: 'Framework Agnostic', description: 'Browser-native ESM that integrates with any application stack without coupling the editor to a UI framework.' },
  ],
  pluginsTitle: '22 ready-to-use blocks',
  ctaTitle: 'Support the project',
  ctaSub: 'If Rector has been useful to you, star the repository to help other developers find it.',
  ctaBtn: 'GitHub repository',
  footerText: 'Framework-agnostic ESM. MIT licensed.',
}
</script>

<HomePage lang="en" :texts="texts" />
