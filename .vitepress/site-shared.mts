import { fileURLToPath } from 'node:url'
import type { DefaultTheme, UserConfig } from 'vitepress'
import footnote from 'markdown-it-footnote'
import { katex } from '@mdit/plugin-katex'
import htmlTableInline from './html-table-inline.mts'
import readableTables from './readable-tables.mts'
import alertTitleInline from './alert-title-inline.mts'
import headingLinks from './heading-links.mts'
import figureLayout from './figure-layout.mts'
import { tokenizeZh } from './search-tokenizer'
import settings from './book-settings.json'

const base = process.env.PAGES_BASE_PATH || '/'
const root = fileURLToPath(new URL('..', import.meta.url))

const mixalGrammar = {
  name: 'mixal',
  scopeName: 'source.mixal',
  aliases: ['mmix', 'mmixal'],
  patterns: [
    { match: '^\\*.*$', name: 'comment.line.asterisk.mixal' },
    {
      match: '^([A-Za-z0-9_@$:]{1,12})?(\\s+)(EQU|ORIG|CON|ALF|END|IS|GREG|LOC|BYTE|WYDE|TETRA|OCTA|PREFIX)\\b(.*)$',
      captures: {
        1: { name: 'entity.name.function.label.mixal' },
        3: { name: 'keyword.control.directive.mixal' },
        4: { name: 'meta.directive.args.mixal' },
      },
    },
    {
      match: '^([A-Za-z0-9_@$:]{1,12})?(\\s+)([A-Z0-9]{2,8})\\b(\\s+[^\\s]+)?(\\s+.*)?$',
      captures: {
        1: { name: 'entity.name.function.label.mixal' },
        3: { name: 'keyword.mnemonic.mixal' },
        4: { name: 'variable.parameter.operand.mixal' },
        5: { name: 'comment.line.trailing.mixal' },
      },
    },
  ],
}

export const common: UserConfig = {
  base,
  lang: 'zh-CN',
  srcExclude: ['README.md'],
  outDir: process.env.BOOK_OUT_DIR,
  title: settings.title,
  description: '《计算机程序设计艺术》（卷 1 基本算法、卷 2 半数值算法、卷 3 排序与查找、卷 4A 组合算法（一）、卷 4B 组合算法（二））在线阅读版',
  markdown: {
    math: false,
    lineNumbers: true,
    languages: [mixalGrammar as any],
    languageAlias: {
      fortran: 'fortran-fixed-form',
    },
    config(md) {
      md.use(katex, {
        output: 'html',
        throwOnError: false,
        logger: () => 'ignore',
        transformer: (content) => content.replace(/^<([a-z]+)/i, '<$1 v-pre'),
        macros: {
          '\\lcm': '\\operatorname{lcm}',
          '\\textasciicircum': '\\text{\\^{}}',
        },
      })
      md.use(footnote)
      md.use(htmlTableInline)
      md.use(readableTables)
      md.use(alertTitleInline)
      md.use(figureLayout)
      if (settings.readerTitleLinks) md.use(headingLinks, root)

      const origCodeInline = md.renderer.rules.code_inline
      md.renderer.rules.code_inline = (tokens, idx, options, env, self) => {
        const content = tokens[idx].content
        if (content.includes('{{') || content.includes('}}')) {
          tokens[idx].attrSet('v-pre', '')
        }
        if (/ {2}/.test(content)) {
          const existing = tokens[idx].attrGet('style')
          tokens[idx].attrSet('style', existing ? `${existing};white-space:pre-wrap` : 'white-space:pre-wrap')
          tokens[idx].attrSet('v-pre', '')
        }
        return origCodeInline
          ? origCodeInline(tokens, idx, options, env, self)
          : self.renderToken(tokens, idx, options)
      }
    },
  },
  postRender({ teleports }) {
    if (teleports?.['#tk-popover-container']) {
      teleports.body = (teleports.body ?? '') + '<div id="tk-popover-container" data-allow-mismatch="children"></div>'
    }
  },
  vite: {
    ssr: { noExternal: ['vitepress-theme-teek'] },
    build: { assetsInlineLimit: 0, rollupOptions: { treeshake: false } },
  },
  themeConfig: {
    teekHome: false,
    themeEnhance: { enabled: true },
    codeBlock: { enabled: true, collapseHeight: 700 },
    anchorScroll: false,
    i18nRouting: false,
    socialLinks: settings.github ? [{ icon: 'github', link: settings.github }] : [],
    search: {
      provider: 'local',
      options: {
        _render(source, env, md) {
          if (env.frontmatter?.search === false) return ''
          // Preserve fenced code blocks (so MMIX $0/$1 registers are not mangled),
          // while stripping TeX math blocks/inline math from prose before indexing.
          const fenced: string[] = []
          const protectedSrc = source.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, (m) => {
            fenced.push(m)
            return `@@FENCE_${fenced.length - 1}@@`
          })
          const stripped = protectedSrc
            .replace(/\$\$[\s\S]*?\$\$/g, ' ')
            .replace(/(?<!\\)\$[^$\n]+?\$/g, ' ')
            .replace(/@@FENCE_(\d+)@@/g, (_m, i) => fenced[Number(i)])
          const html = md.render(stripped, env)
          return html
            .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
            .replace(/<a\b[^>]*class="[^"]*taocp-ans-link[^"]*"[^>]*>[\s\S]*?<\/a>/gi, ' ')
            .replace(/<span\b[^>]*class="[^"]*taocp-rating[^"]*"[^>]*>[\s\S]*?<\/span>/gi, ' ')
            .replace(/<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/g, heading =>
              heading.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/g, (link, attrs, label) =>
                /\bclass="header-anchor"/.test(attrs) ? link : label,
              ),
            )
        },
        translations: {
          button: { buttonText: '搜索全书', buttonAriaLabel: '搜索全书' },
          modal: {
            displayDetails: '显示详细结果',
            resetButtonTitle: '清除搜索',
            backButtonTitle: '关闭搜索',
            noResultsText: '未找到相关内容',
            footer: {
              selectText: '打开',
              navigateText: '切换',
              closeText: '关闭',
            },
          },
        },
        miniSearch: {
          options: {
            tokenize: tokenizeZh,
          },
          searchOptions: {
            combineWith: 'AND',
            prefix: true,
            fuzzy: 0.2,
            boost: { title: 4, text: 2, titles: 1 },
          },
        },
      },
    },
  },
}

export function readingTheme(sidebar: DefaultTheme.Sidebar, zh: boolean) {
  return {
    sidebar,
    outline: { level: [2, 3] as [number, number], label: zh ? '页面导航' : 'On this page' },
    docFooter: zh ? { prev: '上一页', next: '下一页' } : { prev: 'Previous page', next: 'Next page' },
    ...(zh
      ? {
          sidebarMenuLabel: '目录',
          returnToTopLabel: '返回顶部',
          darkModeSwitchLabel: '主题',
          lightModeSwitchTitle: '切换到浅色模式',
          darkModeSwitchTitle: '切换到暗色模式',
        }
      : {}),
  }
}
