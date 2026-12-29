<script lang="ts" setup>
import Teek from 'vitepress-theme-teek'
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef } from 'vue'
import { onContentUpdated, useData, withBase } from 'vitepress'
import BookSearch from '../search/BookSearch.vue'
import BookGuide from './BookGuide.vue'
import ReadingOptions from './ReadingOptions.vue'
import PlateViewer from './PlateViewer.vue'
import MathViewer from './MathViewer.vue'
import { mountReader } from './stream'
import { markId, shelfTools, useReadingMarks, type ReadingMark } from './reading-marks'

type Entry = [number,string,string]
const Layout = Teek.Layout
const { page } = useData()
const inBook = computed(() => !page.value.isNotFound && /^volume[1-4]/.test(page.value.relativePath))
const entries = shallowRef<Entry[]>([])
const current = ref('')
const panel = ref<HTMLDialogElement>()
const guide = ref<InstanceType<typeof BookGuide>>()
const textPanel = ref<HTMLDialogElement>()
const marksPanel = ref<HTMLDialogElement>()
const { last, marks, temporary, visit, clear, attach, snapshot, toggle } = useReadingMarks(() => marksPanel.value?.close())
const paragraph = shallowRef<ReadingMark>()
const section = shallowRef<ReadingMark>()
const marked = (mark: ReadingMark) => marks.value.some(m => markId(m) === markId(mark))
function closeReadingPanels() {
  panel.value?.close()
  textPanel.value?.close()
  marksPanel.value?.close()
}
function openPanel(bookmarks = false, event?: Event) {
  if (!textPanel.value?.open) {
    paragraph.value = snapshot(false)
    section.value = snapshot(true)
  }
  if (bookmarks) textPanel.value?.close()
  const active = bookmarks ? marksPanel.value : textPanel.value
  if (!active) return
  // mousedown.prevent preserves a text selection until snapshot() reads it.
  // Then give the native dialog an actual trigger to restore on dismissal.
  if (event?.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true })
  active.showModal()
  active.scrollTop = 0
  active.querySelector<HTMLElement>('.panel-body')?.scrollTo(0, 0)
}
provide(shelfTools, { last, marks, visit, clear, open: (event?: Event) => openPanel(true, event) })
const localNav = shallowRef<HTMLElement | null>(null)
const narrow = ref(false)
const offline = ref(false)
const remaining = ref(0)
const loading = ref(false)
const failed = ref(false)
const printLink = computed(() => inBook.value && import.meta.env.PROD
  ? withBase('/print/' + page.value.relativePath.replace(/\.md$/, '.html')) : '')
function readAll() {
  window.dispatchEvent(new Event('book:all'))
}
function windowSize() {
  narrow.value = window.matchMedia('(max-width: 959px)').matches
  track()
}
function reload() {
  window.location.reload()
}
function network() {
  const retry = offline.value && navigator.onLine && page.value.isNotFound
  offline.value = !navigator.onLine
  if (retry) reload()
}
let root: HTMLElement | null = null
let headings: HTMLElement[] = []
let cleanup: (() => void) | undefined
let frame = 0

function refreshHeadings() {
  headings = Array.from(root?.querySelectorAll<HTMLElement>('h2[id],h3[id]') || [])
  track()
}
function track() {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    // The last heading above the reading line. No per-equation scroll handlers.
    const items = headings
    if (!root || !items.length || !root.isConnected) return
    // The last answer may be shorter than the viewport. A link to it can
    // reach the end of the page before its heading reaches the reading line.
    if ((window.scrollY > 0 || location.hash) &&
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 3) {
      let anchor: HTMLElement | null = null
      try { anchor = document.getElementById(decodeURIComponent(location.hash.slice(1))) } catch {}
      const heading = anchor?.matches('h2,h3') ? anchor : anchor?.closest('.book-anchor')?.nextElementSibling
      if (heading?.matches('h2[id],h3[id]') && heading.getBoundingClientRect().top > 60) {
        current.value = heading.id
      } else {
        current.value = items[items.length - 1].id
      }
      return
    }
    let left = 0, right = items.length
    while (left < right) {
      const mid = (left + right) >> 1
      const el = items[mid]
      if (el.getBoundingClientRect().top < 152) left = mid + 1
      else right = mid
    }
    current.value = items[Math.max(0, left - 1)].id
  })
}
async function mount() {
  await nextTick()
  localNav.value = document.querySelector<HTMLElement>('.VPLocalNav .container')
  const article = document.querySelector<HTMLElement>('.vp-doc .reading-text')
  if (article === root) return
  closeReadingPanels()
  cleanup?.()
  root = article
  entries.value = JSON.parse(root?.dataset.outline || '[]')
  current.value = ''
  headings = []
  remaining.value = 0
  loading.value = failed.value = false
  if (!root) return
  const stream = mountReader(root, refreshHeadings, (count, busy, error) => {
    remaining.value = count
    loading.value = busy
    failed.value = error
  })
  cleanup = attach(root, stream, page.value.title, entries.value)
  refreshHeadings()
}
function openGuide(event: Event) {
  guide.value?.prepare()
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true })
  panel.value?.showModal()
  nextTick(() => {
    if (panel.value) panel.value.scrollTop = 0
    const selected = panel.value?.querySelector<HTMLElement>('[aria-current="location"]')
    selected?.scrollIntoView({ block: 'nearest' })
  })
}
onContentUpdated(mount)
onMounted(() => {
  windowSize()
  network()
  mount()
  window.addEventListener('scroll', track, { passive: true })
  window.addEventListener('resize', windowSize)
  window.addEventListener('offline', network)
  window.addEventListener('online', network)
  window.addEventListener('hashchange', track)
})
onBeforeUnmount(() => {
  cleanup?.()
  cancelAnimationFrame(frame)
  window.removeEventListener('scroll', track)
  window.removeEventListener('resize', windowSize)
  window.removeEventListener('offline', network)
  window.removeEventListener('online', network)
  window.removeEventListener('hashchange', track)
})
</script>

<template>
  <Layout>
    <template #teek-footer-info></template>
    <template #not-found>
      <main class="book-unavailable">
        <h1>{{ offline ? '网络已断开' : '暂时无法打开这一页' }}</h1>
        <p>{{ offline ? '网络恢复后会重新载入当前页面。' : '请检查链接，或从全书目录重新进入。' }}</p>
        <button type="button" @click="reload">重新载入</button>
        <a :href="withBase('/')">全书目录</a>
      </main>
    </template>
    <template #nav-bar-content-before><BookSearch @opening="closeReadingPanels" /></template>
    <template #nav-bar-content-after>
      <Teleport v-if="inBook" :to="localNav || 'body'" :disabled="!narrow || !localNav">
        <button type="button" class="book-mark-toggle" title="书签" aria-label="书签" aria-haspopup="dialog"
          @mousedown.prevent @click="openPanel(true, $event)">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">
            <path d="M6 3.8a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1V21l-6-4.5L6 21z" />
          </svg>
        </button>
        <button type="button" class="book-type-toggle" title="阅读设置" aria-label="阅读设置" aria-haspopup="dialog"
          @mousedown.prevent @click="openPanel(false, $event)">Aa</button>
      </Teleport>
    </template>
    <template #aside-top>
      <BookGuide v-if="entries.length" :entries="entries" :current="current" />
    </template>
    <template #layout-bottom>
      <PlateViewer />
      <MathViewer />
      <Teleport v-if="localNav && entries.length" :to="localNav">
        <button class="local-guide-toggle" aria-haspopup="dialog" @click="openGuide">
          本节目录
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="m3 6 5 5 5-5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
      </Teleport>
      <dialog ref="panel" class="reading-panel" aria-label="本节目录" @click.self="panel?.close()">
        <div class="panel-top">
          <strong>本节目录</strong>
          <button aria-label="关闭" @click="panel?.close()" autofocus>×</button>
        </div>
        <div class="panel-body">
          <BookGuide v-if="entries.length" ref="guide" :entries="entries" :current="current" mobile @choose="panel?.close()" />
        </div>
      </dialog>
      <dialog ref="marksPanel" class="reading-panel book-marks" aria-label="书签" @click.self="marksPanel?.close()">
        <div class="panel-top">
          <strong>书签</strong>
          <button aria-label="关闭" @click="marksPanel?.close()" autofocus>×</button>
        </div>
        <div class="panel-body reader-marks">
          <template v-if="inBook">
            <div v-if="paragraph && section" class="mark-choices">
              <p>{{ paragraph.label }}</p>
              <button :aria-pressed="marked(paragraph)" @click="toggle(paragraph)">
                {{ marked(paragraph) ? '移除段落书签' : '标记此段' }}
              </button>
              <button :aria-pressed="marked(section)" :title="section.label" @click="toggle(section)">
                {{ marked(section) ? '移除小节书签' : '标记小节' }}
              </button>
            </div>
            <p v-else>本段还未载入，请稍后重试。</p>
          </template>
          <ul v-if="marks.length">
            <li v-for="mark in marks" :key="markId(mark)">
              <button class="mark-target" @click="visit(mark)">
                <strong>{{ mark.title }}</strong>
                <span>{{ mark.label }}</span>
              </button>
              <button class="remove-mark" :aria-label="'移除书签 ' + mark.label" @click="toggle(mark)">×</button>
            </li>
          </ul>
          <p v-else>暂无书签。可以先选中文字，再打开书签。没有选中文字时，会标记屏幕上方的段落。</p>
          <div class="mark-privacy">
            <span role="status">{{ temporary ? '浏览器无法保存更改，仅本次有效。' : '进度和书签仅保存在此浏览器。' }}</span>
            <button v-if="last" @click="clear">清除进度</button>
          </div>
        </div>
      </dialog>
      <dialog ref="textPanel" class="reading-panel book-type" aria-label="阅读设置" @click.self="textPanel?.close()">
        <div class="panel-top">
          <strong>阅读设置</strong>
          <button aria-label="关闭" @click="textPanel?.close()" autofocus>×</button>
        </div>
        <div class="panel-body">
          <ReadingOptions>
            <template #shortcuts>
              <button @click="openPanel(true)">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round">
                  <path d="M6 3.8a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1V21l-6-4.5L6 21z" />
                </svg>我的书签
              </button>
              <button v-if="paragraph" :aria-pressed="marked(paragraph)" @click="toggle(paragraph)">
                {{ marked(paragraph) ? '移除段落书签' : '标记当前段落' }}
              </button>
            </template>
            <button v-if="printLink && remaining" :disabled="loading" @click="readAll">
              {{ loading ? '正在载入…' : failed ? '重试载入全文' : '载入本节全文' }}
            </button>
            <a v-if="printLink" :href="printLink" target="_blank" rel="noopener">单页与打印版 ↗</a>
          </ReadingOptions>
        </div>
      </dialog>
    </template>
  </Layout>
</template>

<style>
.book-unavailable { padding: max(15vh,120px) 20px; text-align: center }
.book-unavailable h1 { font-size: 24px; font-weight: 600; line-height: 1.5 }
.book-unavailable p { color: var(--vp-c-text-2); margin: 1em auto }
.book-unavailable :is(button,a) { display: inline-block; margin: 0 .5em; color: var(--vp-c-brand-1) }
.book-type-toggle, .book-mark-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font: 600 19px/1.2 Georgia, serif;
  color: var(--vp-c-text-2);
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 6px;
}
:is(.book-type-toggle,.book-mark-toggle):hover { background: var(--vp-c-bg-soft); color: var(--vp-c-brand-1) }
:is(.book-type-toggle,.book-mark-toggle):focus-visible { outline: 2px solid var(--vp-c-brand-1); outline-offset: -2px }
@media (min-width:768px) {
  .VPNav .VPNavBar :is(.VPNavBarExtra,.VPNavBarSocialLinks) { margin-right: 0 }
}
.local-guide-toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  order: 1;
  gap: 4px;
  height: 46px;
  padding: 0 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--vp-c-text-2);
}
.VPLocalNav .VPLocalNavOutlineDropdown { order: 3 }
@media (min-width:960px) {
  /* The title knows about the sidebar on the server. The navbar gets
     has-sidebar only on mount, when its 32px wrapper padding goes away. */
  .VPNavBar:not(.has-sidebar) .container > .title:has(> .VPNavBarTitle.has-sidebar) {
    flex: 0 0 calc(var(--vp-sidebar-width) - 32px);
  }
}
@media (min-width:960px) and (max-width:1279px) {
  /* Reserve the outline row before its client-side button is teleported.
     Sections without headings keep their single-row header. */
  .Layout:has(.reading-text[data-outline^="[["]) .VPLocalNav.empty { display: block }
  .Layout .VPLocalNav.empty:not(:has(.local-guide-toggle)) { visibility: hidden }
  .Layout .VPLocalNav .local-guide-toggle { padding-left: 40px }
  html:has(.reading-text[data-outline^="[["]) { --book-offset: calc(var(--vp-nav-height) + 66px) }
}
@media (max-width:959px) {
  /* Until hydration the two buttons are still in the top bar. Don't let
     them occupy the future target of a volume link or the hamburger. */
  .Layout:has(.VPLocalNav .container) .VPNavBar :is(.book-type-toggle,.book-mark-toggle) { display: none }
  .book-type-toggle,.book-mark-toggle { order: 2; height: 44px; width: 38px }
  .VPLocalNav .local-guide-toggle { padding-inline: 6px }
}
html:has(.reading-panel[open]) { overflow: hidden }
.reading-panel {
  color: var(--vp-c-text-1);
  background: var(--vp-c-bg);
  padding: 0;
  border: 1px solid var(--vp-c-divider);
  width: min(390px, calc(100vw - 28px));
  max-height: min(84dvh, 760px);
  position: fixed;
  inset: 0;
  margin: auto;
  border-radius: 14px;
  box-shadow: var(--vp-shadow-4);
  overscroll-behavior-y: contain;
}
.reading-panel::backdrop { background: rgba(8,11,23,.48) }
.reading-panel .panel-top {
  position: sticky;
  inset-block-start: 0;
  background: var(--vp-c-bg);
  border-bottom: 1px solid var(--vp-c-divider);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px 8px 20px;
  font-size: 16px;
  z-index: 1;
}
.reading-panel .panel-top button { font-size: 25px; width: 38px; height: 38px }
.reading-panel:is(.book-marks,.book-type) {
  width: min(440px, calc(100vw - 28px));
  max-height: min(92dvh, 880px);
}
.reading-panel:is(.book-marks,.book-type)::backdrop { background: rgba(8,11,23,.42); backdrop-filter: blur(3px) }
.reading-panel:is(.book-marks,.book-type) .panel-top { font-size: 15px; padding: 12px 14px 12px 20px }
@media (max-width:359px) {
  .VPLocalNav :is(.book-type-toggle,.book-mark-toggle) { width: 34px }
  .VPLocalNav .container .local-guide-toggle { padding-inline: 3px }
}
.reading-panel .panel-top button { color: var(--vp-c-text-2); border-radius: 6px }
.reading-panel .panel-top button:hover { color: var(--vp-c-text-1); background: var(--vp-c-bg-soft) }
.reading-panel :is(a,button):focus-visible { outline: 2px solid var(--vp-c-brand-1); outline-offset: 1px }
.reader-marks { font-size: 14px; color: var(--vp-c-text-2); line-height: 1.65; overflow-wrap: anywhere }
.reader-marks button { min-height: 40px; color: var(--vp-c-brand-1) }
.reader-marks button:hover { text-decoration: underline; text-underline-offset: .2em }
.reader-marks .mark-choices { margin-bottom: 12px }
.reader-marks .mark-choices p { margin-bottom: 8px; color: var(--vp-c-text-1) }
.reader-marks .mark-choices button { padding-inline: 9px; border-radius: 6px; border: 1px solid var(--vp-c-divider) }
.reader-marks .mark-choices button + button { margin-left: 8px }
.reader-marks li, .mark-privacy {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  border-top: 1px solid var(--vp-c-divider);
}
.reader-marks .mark-target { text-align: left; padding-block: 10px; min-width: 0 }
.reader-marks .mark-target span { display: block; font-size: 13px; color: var(--vp-c-text-2) }
.reader-marks .remove-mark { flex: none; width: 40px; font-size: 20px; color: var(--vp-c-text-2) }
.reader-marks .mark-privacy { margin-top: 10px; font-size: 12px; padding-top: 10px; flex-wrap: wrap }
.reader-marks .mark-privacy button { font-size: 13px }
.reading-panel .panel-body { padding: 18px 20px 22px }
.book-type .panel-body { padding: 18px 22px 20px; font-size: 14px; line-height: 1.57 }
.book-type :is(.book-actions,.reader-links) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  border-top: 1px solid var(--vp-c-divider);
  margin-top: 14px;
  padding-top: 17px;
  color: var(--vp-c-brand-1);
  gap: 10px;
  line-height: 1.6;
}
.book-type .reader-links button { display: inline-flex; align-items: center; gap: 6px; min-height: 24px }
.book-type .reader-links button:hover { text-decoration: underline; text-underline-offset: .2em }
.book-type .book-actions a:only-child { margin-inline-start: auto }
@media (max-width:420px) {
  .book-type .panel-body { padding-inline: 16px; font-size: 13px }
  .book-type :is(.reader-links,.book-actions) { margin-top: 10px; padding-top: 10px }
}
.book-actions button:disabled { color: var(--vp-c-text-2); cursor: progress }
.book-actions button:hover, .book-actions a:hover { text-decoration: underline; text-underline-offset: .24em }
</style>
