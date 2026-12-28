import { onBeforeUnmount, onMounted, shallowRef, type InjectionKey, type ShallowRef } from 'vue'
import { useRouter, withBase } from 'vitepress'
import type { mountReader } from './stream'

export type ReadingMark = {
  page: string
  title: string
  heading: string
  label: string
  piece: number
  file?: string
  child: number
  top: number
  section: boolean
}
type Reader = ReturnType<typeof mountReader>
type Outline = [number, string, string][]
type ShelfTools = {
  last: ShallowRef<ReadingMark | undefined>
  marks: ShallowRef<ReadingMark[]>
  open: () => void
  visit: (mark: ReadingMark) => void
  clear: () => void
}
export const shelfTools: InjectionKey<ShelfTools> = Symbol('shelfTools')

const progressKey = 'taocp:progress:v1'
const marksKey = 'taocp:marks:v1'
const valid = (m: ReadingMark) => m && typeof m.page === 'string' &&
  /^volume(?:1|2|3|4a|4b)\/(?:answers\/)?[\w-]+\.md$/.test(m.page) &&
  [m.title, m.heading, m.label].every(s => typeof s === 'string' && s.length < 1024) &&
  [m.piece, m.child].every(i => Number.isSafeInteger(i) && i >= 0) &&
  (!m.file || /^[0-9a-f]{24}\.txt$/.test(m.file)) && Number.isFinite(m.top) && typeof m.section === 'boolean'

export function markId(m: ReadingMark) {
  return m.page + (m.section ? '#' + m.heading : '/' + m.piece + '/' + m.child)
}

function excerpt(el: Element, heading?: string) {
  // KaTeX emits visual spans as well as a second, spoken copy. A flattened
  // concatenation of both is a poor label for a bookmark.
  const kind = el.matches('.katex-block, .katex-display, .book-equation') ? '公式'
    : el.matches('pre, .book-code') ? '代码' : el.matches('table, .book-table') ? '表格' : ''
  if (kind) return heading ? heading + ' · ' + kind : kind
  const copy = el.cloneNode(true) as Element
  copy.querySelectorAll('.katex-mathml, .header-anchor, .taocp-ans-link, svg').forEach(n => n.remove())
  const text = copy.textContent?.replace(/[\u200b\s]+/g, ' ').trim() || el.querySelector('img')?.alt || ''
  return text.length > 44 ? text.slice(0, 44) + '…' : text
}

// A reading block is a complete paragraph, figure, list or typeset display.
// Find it by geometry even when the settings dialog obscures the text.
function atLine(parent: Element, y: number) {
  const nodes = parent.children
  let lo = 0, hi = nodes.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (nodes[mid].getBoundingClientRect().bottom <= y) lo = mid + 1
    else hi = mid
  }
  return nodes[Math.min(lo, nodes.length - 1)] as HTMLElement | undefined
}

export function useReadingMarks(close: () => void) {
  const router = useRouter()
  const last = shallowRef<ReadingMark>()
  const marks = shallowRef<ReadingMark[]>([])
  const temporary = shallowRef(false)
  let reader: Reader | undefined
  let capture: ((section?: boolean, selection?: boolean) => ReadingMark | undefined) | undefined
  let timer = 0
  let dirty = false

  function sync(event?: StorageEvent) {
    const key = event?.key
    if (!key || key === progressKey) {
      try {
        const spot = JSON.parse(localStorage.getItem(progressKey) || 'null')
        last.value = valid(spot) ? spot : undefined
      } catch { last.value = undefined }
    }
    if (!key || key === marksKey) {
      try {
        const list = JSON.parse(localStorage.getItem(marksKey) || '[]')
        marks.value = Array.isArray(list) ? list.filter(valid) : []
      } catch { marks.value = [] }
    }
  }
  function write(key: string, data?: ReadingMark | ReadingMark[]) {
    try {
      if (data) localStorage.setItem(key, JSON.stringify(data))
      else localStorage.removeItem(key)
    } catch { temporary.value = true }
  }
  function clear() {
    dirty = false
    clearTimeout(timer)
    last.value = undefined
    write(progressKey)
  }
  function toggle(mark: ReadingMark) {
    const rest = marks.value.filter(m => markId(m) !== markId(mark))
    marks.value = rest.length === marks.value.length ? [mark, ...rest] : rest
    write(marksKey, marks.value.length ? marks.value : undefined)
  }
  function save() {
    if (!dirty || reader?.seeking() || document.querySelector('.reading-panel[open]')) return
    const spot = capture?.()
    if (!spot) return
    // On narrow screens readers often scroll to the top just to reach
    // the site title. Keep the paragraph they left, not the navigation.
    if (!scrollY && last.value?.page === spot.page) return
    dirty = false
    last.value = spot
    write(progressKey, spot)
  }
  function later(delay = 350) {
    dirty = true
    clearTimeout(timer)
    timer = window.setTimeout(save, delay)
  }
  function attach(root: HTMLElement, stream: Reader, title: string, outline: Outline) {
    reader = stream
    const page = root.dataset.reading!
    const pathname = location.pathname
    const headings = new Map(outline.map(([, id, name]) => [id, name]))
    const sections = new Map<HTMLElement, string>()
    let previous = ''
    // Include headings in unloaded parts without fetching their content.
    for (const part of root.children as HTMLCollectionOf<HTMLElement>) {
      sections.set(part, previous)
      const ids: string[] = part.dataset.bookPart ? JSON.parse(part.dataset.bookPart)[2]
        : Array.from(part.querySelectorAll('h2[id],h3[id]'), el => el.id)
      for (const id of ids) if (headings.has(id)) previous = id
    }
    capture = (section = false, selection = false) => {
      if (!root.isConnected || pathname !== location.pathname || stream.seeking()) return
      const line = Math.min(innerHeight * .46, 168)
      const range = selection && window.getSelection()
      const anchor = range && range.anchorNode
      const selected = anchor && !range.isCollapsed &&
        (anchor instanceof Element ? anchor : anchor.parentElement)?.closest<HTMLElement>('.book-part > *')
      const block = selected && root.contains(selected) ? selected : undefined
      const part = block?.parentElement || atLine(root, line)
      if (!part || part.classList.contains('book-pending')) return
      let node = block || atLine(part, line)
      while (node?.matches('.book-anchor')) node = node.nextElementSibling as HTMLElement | undefined
      if (!node) return
      const child = Array.prototype.indexOf.call(part.children, node)
      let heading = sections.get(part) || ''
      for (let i = child; i >= 0; i--) {
        const id = part.children[i].id
        if (headings.has(id)) { heading = id; break }
      }
      const label = section ? headings.get(heading) || '本节开头' : excerpt(node, headings.get(heading)) || headings.get(heading) || '正文'
      return {
        page, title, heading, label, piece: Number(part.dataset.piece), child, file: part.dataset.bookFile,
        top: selection ? 148 : node.getBoundingClientRect().top, section
      }
    }
    const events = new AbortController()
    const { signal } = events
    if (!page.endsWith('/index.md')) {
      later(2000)
      window.addEventListener('scroll', () => later(), { passive: true, signal })
      window.addEventListener('pagehide', save, { signal })
      window.addEventListener('pointerdown', save, { capture: true, signal })
      window.addEventListener('keydown', e => { if (e.key === 'Enter') save() }, { capture: true, signal })
      document.addEventListener('visibilitychange', () => { if (document.hidden) save() }, { signal })
    }
    return () => {
      events.abort()
      clearTimeout(timer)
      dirty = false
      reader = capture = undefined
      stream.dispose()
    }
  }
  async function visit(mark: ReadingMark) {
    close()
    const path = withBase('/' + mark.page.replace(/\/index\.md$/, '/').replace(/\.md$/, '.html'))
    if (location.pathname !== path || location.hash) await router.go(path)
    if (location.pathname !== path || location.hash || !reader) return
    await reader.seek(mark)
  }
  onMounted(() => {
    sync()
    window.addEventListener('storage', sync)
  })
  onBeforeUnmount(() => window.removeEventListener('storage', sync))
  return { last, marks, temporary, clear, toggle, attach, visit, snapshot: (section: boolean) => capture?.(section, true) }
}
