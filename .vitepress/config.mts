import { defineConfig } from 'vitepress'
import sidebar from './book-sidebar.json'
import settings from './book-settings.json'
import { common, readingTheme } from './site-shared.mts'

export default defineConfig({
  ...common,
  lang: settings.lang,
  themeConfig: {
    ...common.themeConfig,
    nav: [
      { text: '卷 1 · 基本算法', link: '/volume1/', activeMatch: '^/volume1/' },
      { text: '卷 2 · 半数值', link: '/volume2/', activeMatch: '^/volume2/' },
      { text: '卷 3 · 排序查找', link: '/volume3/', activeMatch: '^/volume3/' },
      { text: '卷 4A · 组合(一)', link: '/volume4a/', activeMatch: '^/volume4a/' },
      { text: '卷 4B · 组合(二)', link: '/volume4b/', activeMatch: '^/volume4b/' },
    ],
    ...readingTheme(sidebar, true),
  },
})
