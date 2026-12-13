---
layout: page
title: Демо Rector
description: Отредактируйте документ Rector и проверьте его превью и сохранённый JSON.
calyth: true
demo: true
footer: false
---

<script setup lang="ts">
import LiveDemo from '../.vitepress/theme/components/LiveDemo.vue'
import coreMessages from '@shelamkoff/rector-core/locale/ru'
import pluginMessages from '../.vitepress/theme/demo/plugin-messages.ru.json'

const messages = { ...coreMessages, ...pluginMessages }
</script>

<LiveDemo lang="ru" :messages="messages" />
