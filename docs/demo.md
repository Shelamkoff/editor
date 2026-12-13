---
layout: page
title: Rector demo
description: Edit a Rector document and inspect its preview and serialized JSON.
calyth: true
demo: true
footer: false
---

<script setup lang="ts">
import LiveDemo from './.vitepress/theme/components/LiveDemo.vue'
import coreMessages from '@shelamkoff/rector-core/locale/en'
import pluginMessages from './.vitepress/theme/demo/plugin-messages.en.json'

const messages = { ...coreMessages, ...pluginMessages }
</script>

<LiveDemo lang="en" :messages="messages" />
