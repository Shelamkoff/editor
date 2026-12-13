<script setup lang="ts">
import { onMounted, type Component } from 'vue'
import { withBase } from 'vitepress'
import PackageInstaller from './PackageInstaller.vue'
import { extensions } from '../packages.mjs'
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
  IconArrowRight,
  IconEdit,
  IconLetterT,
  IconH1,
  IconList,
  IconListDetails,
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

interface Texts {
  heroTitle: string
  heroSub: string
  btnGetStarted: string
  btnDemo: string
  featuresTitle: string
  features: Feature[]
  pluginsTitle: string
  ctaTitle: string
  ctaSub: string
  ctaBtn: string
  footerText: string
}

const props = defineProps<{
  lang: 'ru' | 'en'
  texts: Texts
}>()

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
  paragraph: IconLetterT,
  heading: IconH1,
  list: IconList,
  quote: IconBlockquote,
  code: IconCode,
  image: IconPhoto,
  gallery: IconLayoutGrid,
  embed: IconPlayerPlay,
  table: IconTable,
  attaches: IconPaperclip,
  checklist: IconListCheck,
  toggle: IconChevronDown,
  columns: IconColumns3,
  spoiler: IconEyeOff,
  warning: IconAlertTriangle,
  delimiter: IconMinus,
  poll: IconChartBar,
  person: IconUser,
  'link-preview': IconLink,
  raw: IconHtml,
  carousel: IconSlideshow,
  toc: IconListDetails,
}

const blocks = extensions.filter(({ slug }) => slug !== 'color' && slug !== 'mention')

const githubUrl = 'https://github.com/Shelamkoff/editor'
const getStartedLink = withBase(props.lang === 'ru' ? '/ru/guide/getting-started' : '/guide/getting-started')
const demoLink = withBase(props.lang === 'ru' ? '/ru/demo' : '/demo')
const heroLogoUrl = withBase('/logo.svg')

onMounted(() => {
  const { hash } = location
  if (hash === '#demo') location.replace(demoLink)
  else if (hash.startsWith('#rector-demo-' + props.lang + '-')) location.replace(demoLink + hash)
})
</script>

<template>
  <main class="home-page">
    <section class="hero" aria-labelledby="home-title">
      <div class="hero__container sec__container">
        <h1 id="home-title" class="hero__title">
          <img class="hero__logo" :src="heroLogoUrl" :alt="texts.heroTitle" width="872" height="221">
        </h1>
        <p class="hero__sub">{{ texts.heroSub }}</p>
        <div class="hero__actions">
          <a :href="getStartedLink" class="locus-button locus-button--primary locus-button--lg">
            <span class="locus-button__content">
              {{ texts.btnGetStarted }}
              <span class="locus-button__icon" aria-hidden="true"><IconArrowRight :size="16" /></span>
            </span>
          </a>
          <a :href="demoLink" class="locus-button locus-button--outline locus-button--lg">
            <span class="locus-button__content">
              <span class="locus-button__icon" aria-hidden="true"><IconEdit :size="18" /></span>
              {{ texts.btnDemo }}
            </span>
          </a>
        </div>
      </div>
    </section>

    <section class="sec" aria-labelledby="home-features-title">
      <div class="sec__container">
        <h2 id="home-features-title" class="sec__title">{{ texts.featuresTitle }}</h2>
        <div class="feat-grid">
          <article v-for="(feature, index) in texts.features" :key="feature.title" class="feat">
            <component :is="featureIcons[index]" v-if="featureIcons[index]" class="feat__ico" :size="20" :stroke-width="1.5" aria-hidden="true" />
            <div class="feat__content">
              <h3 class="feat__title">{{ feature.title }}</h3>
              <p class="feat__description">{{ feature.description }}</p>
            </div>
          </article>
        </div>
      </div>
    </section>

    <section class="sec" aria-labelledby="home-plugins-title">
      <div class="sec__container">
        <h2 id="home-plugins-title" class="sec__title">{{ texts.pluginsTitle }}</h2>
        <ul class="plug-grid" role="list">
          <li v-for="block in blocks" :key="block.slug" class="plug">
            <component :is="pluginIcons[block.slug]" v-if="pluginIcons[block.slug]" class="plug__ico" :size="16" :stroke-width="1.5" aria-hidden="true" />
            <span class="plug__name">{{ block[lang] }}</span>
          </li>
        </ul>
      </div>
    </section>

    <div class="sec sec__container">
      <PackageInstaller :key="lang" :lang="lang" />
    </div>

    <section class="sec project-support" aria-labelledby="home-support-title">
      <div class="sec__container">
        <div class="project-support__row">
          <div class="project-support__copy">
            <h2 id="home-support-title" class="sec__title">{{ texts.ctaTitle }}</h2>
            <p class="sec__sub">{{ texts.ctaSub }}</p>
          </div>
          <a :href="githubUrl" class="project-support__link locus-button locus-button--secondary" target="_blank" rel="noopener noreferrer">
            <span class="locus-button__content">
              <IconStar :size="18" aria-hidden="true" />
              {{ texts.ctaBtn }}
            </span>
          </a>
        </div>
      </div>
    </section>
  </main>

  <footer class="home-footer">
    <div class="sec__container home-footer__content">
      <small>{{ texts.footerText }}</small>
      <small>© 2026 Shelamkoff</small>
    </div>
  </footer>
</template>

<style scoped>
.home-page,
.home-footer {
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
  min-block-size: calc(100vh - var(--vp-nav-height, 64px));
  min-block-size: calc(100dvh - var(--vp-nav-height, 64px));
  padding-block: clamp(var(--cy-space-5), 7svh, var(--cy-space-16));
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
  margin: 0;
  color: var(--cy-color-text-secondary);
  line-height: var(--cy-font-leading-body);
}

.hero__sub {
  max-inline-size: 55ch;
  font-size: var(--cy-font-size-lg);
  text-wrap: balance;
}

.hero__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--cy-space-3);
}

.sec__sub { max-inline-size: 62ch; }
.home-page .locus-button--secondary { --cy-button-secondary-border: transparent; }

@media (max-height: 28rem) and (orientation: landscape) {
  .hero__container { gap: var(--cy-space-3); }
  .hero__logo { width: min(100%, 16rem); }
  .hero__sub { font-size: var(--cy-font-size-base); }
}

@media (max-width: 24rem) {
  .hero__actions { inline-size: 100%; }
  .hero__actions .locus-button { flex: 1 1 auto; }
}

.sec { padding-block: clamp(var(--cy-space-6), 4vw, var(--cy-space-10)); }

.sec__title {
  margin: 0 0 var(--cy-space-5);
  font-size: var(--cy-font-size-2xl);
  font-weight: var(--cy-font-weight-semibold);
  letter-spacing: var(--cy-font-tracking-heading);
  line-height: var(--cy-font-leading-heading);
}

.feat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
  gap: var(--cy-space-4);
}

.feat {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--cy-space-3);
  align-content: start;
  padding: clamp(var(--cy-space-4), 2vw, var(--cy-space-6));
  background: var(--cy-color-bg-surface-inset);
  border-radius: var(--cy-radius-lg);
}

.feat__ico {
  color: var(--cy-color-text-secondary);
  margin-block-start: calc((1lh - 20px) / 2);
}

.feat__content { grid-column: -2 / -1; }

.feat__title {
  margin: 0 0 var(--cy-space-1);
  font-size: var(--cy-font-size-base);
  font-weight: var(--cy-font-weight-semibold);
}

.feat__description {
  margin: 0;
  color: var(--cy-color-text-secondary);
  font-size: var(--cy-font-size-md);
  line-height: var(--cy-font-leading-body);
}

.plug-grid {
  display: flex;
  flex-wrap: wrap;
  gap: var(--cy-space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.plug {
  display: inline-flex;
  align-items: center;
  gap: var(--cy-space-2);
  max-inline-size: 100%;
  padding: var(--cy-space-1) var(--cy-space-3);
  border-radius: var(--cy-radius-full);
  background: var(--cy-color-bg-surface-inset);
  color: var(--cy-color-text-secondary);
  font-size: var(--cy-font-size-md);
  line-height: var(--cy-font-leading-body);
}

.plug__ico { flex: none; }
.plug__name { overflow-wrap: anywhere; }

.project-support { padding-block-start: 0; }

.project-support__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--cy-space-4) var(--cy-space-6);
  padding-block-start: var(--cy-space-8);
  border-block-start: 1px solid var(--cy-color-border-subtle);
}

.project-support__copy { flex: 1 1 32rem; }
.project-support__copy .sec__title { margin-block-end: var(--cy-space-2); }
.project-support__link { flex: none; }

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
