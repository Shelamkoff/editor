<script setup lang="ts">
import { defineAsyncComponent, type Component } from 'vue'
import { withBase } from 'vitepress'
import PackageInstaller from './PackageInstaller.vue'
import {
  IconLayoutRows,
  IconPuzzle,
  IconTextSize,
  IconGripVertical,
  IconArrowBackUp,
  IconBraces,
  IconLanguage,
  IconPalette,
  IconFeather,
  IconStar,
  IconBrandGithub,
  IconArrowRight,
  IconLetterT,
  IconH1,
  IconList,
  IconBlockquote,
  IconCode,
  IconPhoto,
  IconLayoutGrid,
  IconPlayerPlay,
  IconTable,
  IconPaperclip,
  IconListCheck,
  IconChevronDown,
  IconColumns3,
  IconEyeOff,
  IconAlertTriangle,
  IconMinus,
  IconChartBar,
  IconUser,
  IconLink,
  IconHtml,
  IconSlideshow,
} from '@tabler/icons-vue'

interface Feature {
  title: string
  description: string
}

interface Plugin {
  name: string
  type: string
}

interface Texts {
  heroTitle: string
  heroSub: string
  btnGetStarted: string
  btnGitHub: string
  featuresTitle: string
  features: Feature[]
  pluginsTitle: string
  plugins: Plugin[]
  demoTitle?: string
  demoSub?: string
  ctaTitle: string
  ctaSub: string
  ctaBtn: string
  footerText: string
}

const props = defineProps<{
  lang: string
  texts: Texts
}>()

const LiveDemo = defineAsyncComponent(() => import('./LiveDemo.vue'))

const featureIcons = [
  IconLayoutRows,
  IconPuzzle,
  IconTextSize,
  IconGripVertical,
  IconArrowBackUp,
  IconBraces,
  IconLanguage,
  IconPalette,
  IconFeather,
]

const pluginIcons: Record<string, Component> = {
  'Paragraph': IconLetterT,
  'Heading': IconH1,
  'List': IconList,
  'Quote': IconBlockquote,
  'Code': IconCode,
  'Image': IconPhoto,
  'Gallery': IconLayoutGrid,
  'Embed': IconPlayerPlay,
  'Table': IconTable,
  'Attaches': IconPaperclip,
  'Checklist': IconListCheck,
  'Toggle': IconChevronDown,
  'Columns': IconColumns3,
  'Spoiler': IconEyeOff,
  'Warning': IconAlertTriangle,
  'Delimiter': IconMinus,
  'Poll': IconChartBar,
  'Person': IconUser,
  'Link Preview': IconLink,
  'Raw HTML': IconHtml,
  'Carousel': IconSlideshow,
  // RU names
  'Параграф': IconLetterT,
  'Заголовок': IconH1,
  'Список': IconList,
  'Цитата': IconBlockquote,
  'Код': IconCode,
  'Изображение': IconPhoto,
  'Галерея': IconLayoutGrid,
  'Видео': IconPlayerPlay,
  'Таблица': IconTable,
  'Файлы': IconPaperclip,
  'Чеклист': IconListCheck,
  'Аккордеон': IconChevronDown,
  'Колонки': IconColumns3,
  'Спойлер': IconEyeOff,
  'Предупреждение': IconAlertTriangle,
  'Разделитель': IconMinus,
  'Опрос': IconChartBar,
  'Персона': IconUser,
  'Превью ссылки': IconLink,
  'Предварительный просмотр ссылки': IconLink,
  'Карусель': IconSlideshow,
  'Произвольный HTML': IconHtml,
}

const githubUrl = 'https://github.com/Shelamkoff/editor'
const getStartedLink = withBase(props.lang === 'ru' ? '/ru/guide/getting-started' : '/guide/getting-started')
const heroLogoUrl = withBase('/logo.svg')
</script>

<template>
  <div class="home-page">
    <section class="hero" aria-labelledby="home-title">
      <div class="hero__container sec__container">
        <h1 id="home-title" class="hero__title">
          <img class="hero__logo" :src="heroLogoUrl" :alt="texts.heroTitle" width="872" height="221">
        </h1>
        <p class="hero__sub">{{ texts.heroSub }}</p>
        <div class="hero__actions">
          <a :href="getStartedLink" class="btn--fill locus-button locus-button--primary locus-button--lg">
            <span class="locus-button__content">
              {{ texts.btnGetStarted }}
              <span class="locus-button__icon" aria-hidden="true"><IconArrowRight :size="16" /></span>
            </span>
          </a>
          <a :href="githubUrl" class="locus-button locus-button--outline locus-button--lg" target="_blank" rel="noopener noreferrer">
            <span class="locus-button__content">
              <span class="locus-button__icon" aria-hidden="true"><IconBrandGithub :size="16" /></span>
              {{ texts.btnGitHub }}
            </span>
          </a>
        </div>
      </div>
    </section>

    <section class="sec" aria-labelledby="home-features-title">
      <div class="sec__container">
        <h2 id="home-features-title" class="sec__title">{{ texts.featuresTitle }}</h2>
        <div class="feat-grid">
          <article v-for="(feature, index) in texts.features" :key="feature.title" class="feat locus-card">
            <component :is="featureIcons[index]" v-if="featureIcons[index]" class="feat__ico" :size="20" :stroke-width="1.5" aria-hidden="true" />
            <div class="feat__content">
              <h3 class="locus-card__heading">{{ feature.title }}</h3>
              <p class="locus-card__description">{{ feature.description }}</p>
            </div>
          </article>
        </div>
      </div>
    </section>

    <section class="sec" aria-labelledby="home-plugins-title">
      <div class="sec__container">
        <h2 id="home-plugins-title" class="sec__title">{{ texts.pluginsTitle }}</h2>
        <ul class="plug-grid" role="list">
          <li v-for="plugin in texts.plugins" :key="plugin.name" class="plug locus-badge locus-badge--neutral">
            <component :is="pluginIcons[plugin.name]" v-if="pluginIcons[plugin.name]" class="plug__ico" :size="14" :stroke-width="1.5" aria-hidden="true" />
            <span class="plug__name">{{ plugin.name }}</span>
          </li>
        </ul>
      </div>
    </section>

    <section id="demo" class="sec home-demo" aria-labelledby="home-demo-title">
      <div class="sec__container">
        <header class="sec__intro">
          <h2 id="home-demo-title" class="sec__title">{{ texts.demoTitle || 'Try it' }}</h2>
          <p v-if="texts.demoSub" class="sec__sub">{{ texts.demoSub }}</p>
        </header>
        <ClientOnly>
          <LiveDemo :key="lang" :lang="lang" />
        </ClientOnly>
        <PackageInstaller :key="lang" :lang="lang" />
      </div>
    </section>

    <section class="sec cta" aria-labelledby="home-support-title">
      <div class="sec__container">
        <div class="locus-card cta__inner">
          <div class="cta__copy">
            <h2 id="home-support-title" class="locus-card__heading">{{ texts.ctaTitle }}</h2>
            <p class="locus-card__description">{{ texts.ctaSub }}</p>
          </div>
          <a :href="githubUrl" class="cta__btn locus-link" data-variant="accent" data-underline="always" target="_blank" rel="noopener noreferrer">
            <span class="locus-link__icon locus-link__icon--leading" aria-hidden="true"><IconStar /></span>
            <span class="locus-link__label">{{ texts.ctaBtn }}</span>
          </a>
        </div>
      </div>
    </section>

    <footer class="home-footer">
      <div class="sec__container home-footer__content">
        <small>{{ texts.footerText }}</small>
        <small>© 2026 Shelamkoff</small>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.home-page {
  color: var(--cy-color-text-primary);
  font-family: var(--cy-font-family-sans);
}

.sec__container {
  box-sizing: border-box;
  width: min(100%, 1080px);
  margin-inline: auto;
  padding-inline: clamp(var(--cy-space-4), 4vw, var(--cy-space-8));
}

.hero {
  box-sizing: border-box;
  display: grid;
  place-items: center;
  min-height: calc(100svh - var(--vp-nav-height, 64px));
  padding-block: var(--cy-space-8);
  text-align: center;
}

.hero__container {
  display: grid;
  justify-items: center;
  gap: var(--cy-space-6);
}

.hero__title {
  display: grid;
  justify-items: center;
  width: 100%;
  margin: 0;
}

.hero__logo {
  width: min(100%, 26rem);
  height: auto;
  filter: invert(1);
}

:global(.dark .home-page .hero__logo) { filter: none; }

.hero__sub,
.sec__sub {
  max-width: 62ch;
  margin: 0;
  color: var(--cy-color-text-secondary);
  line-height: var(--cy-font-leading-body);
}

.hero__sub { font-size: var(--cy-font-size-lg); }

.hero__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--cy-space-3);
}

.sec { padding-block: var(--cy-space-12); }

.sec__title {
  margin: 0 0 var(--cy-space-5);
  font-size: var(--cy-font-size-2xl);
  font-weight: var(--cy-font-weight-semibold);
  letter-spacing: var(--cy-font-tracking-heading);
  line-height: var(--cy-font-leading-heading);
}

.sec__intro { margin-block-end: var(--cy-space-5); }
.sec__intro .sec__title { margin-block-end: var(--cy-space-2); }

.feat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
  gap: var(--cy-space-3);
}

.feat {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--cy-space-3);
  align-content: start;
}

.feat__ico { color: var(--cy-color-text-secondary); }
.feat__content { grid-column: -2 / -1; }

.plug-grid {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--cy-space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.plug { max-width: 100%; white-space: normal; }
.plug__ico { flex: none; }
.plug__name { overflow-wrap: anywhere; }

.home-demo { scroll-margin-block-start: calc(var(--vp-nav-height, 64px) + var(--cy-space-6)); }
.home-demo:focus,
.home-demo:focus-visible,
.home-demo:target {
  outline: none;
  border: 0;
  box-shadow: none;
}

.cta__inner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--cy-space-4);
}

.cta__copy { flex: 1 1 25rem; }

.home-footer {
  border-block-start: 1px solid var(--cy-color-border-subtle);
  padding-block: var(--cy-space-5);
  color: var(--cy-color-text-secondary);
  font-size: var(--cy-font-size-md);
}

.home-footer__content {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--cy-space-2) var(--cy-space-6);
}
</style>
