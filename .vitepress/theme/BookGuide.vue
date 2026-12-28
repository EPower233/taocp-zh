<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { useData } from 'vitepress'
import { guideEntries, readNumber, sectionOf, type GuideEntry } from './guide'

const props = defineProps<{ entries: GuideEntry[], current: string, mobile?: boolean }>()
const emit = defineEmits<{ choose: [] }>()
const { page: route } = useData()
const section = computed(() => sectionOf(route.value.relativePath))
const outline = computed(() => guideEntries(props.entries))
const headings = computed(() => outline.value.headings)
const questions = computed(() => outline.value.questions)
const range = computed(() => {
  const list = questions.value
  return list.length > 1 ? list[0].number + '–' + list[list.length - 1].number : list[0]?.number
})
const example = computed(() => {
  const first = questions.value[0]?.number
  return /^\d/.test(section.value) ? first + ' 或 ' + section.value + '-' + first : '输入题号'
})

// Shared headings have one real anchor per answer. Look in both the mounted
// article and the pending block index so deep links work before those blocks load.
const aliases = computed(() => {
  const ids = new Map<string, string>()
  if (!questions.value.some(q => q.group.length > 1)) return ids
  const root = document.querySelector('.vp-doc .reading-text')
  const take = (id: string) => {
    const match = id.match(/^ans-(.+)-(\d+[a-z]?)$/i)
    if (match && match[1].replaceAll('-', '.') === section.value) ids.set(match[2], id)
  }
  root?.querySelectorAll('.book-anchor a[id^="ans-"]').forEach(a => take(a.id))
  root?.querySelectorAll<HTMLElement>('[data-book-part]').forEach(el => {
    const [, , pending] = JSON.parse(el.dataset.bookPart!)
    pending.forEach(take)
  })
  return ids
})
function target(q: typeof questions.value[number]) {
  return q.group.length > 1 ? aliases.value.get(q.number) || q.id : q.id
}
const hash = ref('')
function readHash() {
  hash.value = location.hash.slice(1)
}
onMounted(() => {
  readHash()
  window.addEventListener('hashchange', readHash)
})
onBeforeUnmount(() => window.removeEventListener('hashchange', readHash))
const selected = computed(() => {
  const list = questions.value
  const idx = list.findIndex(q => q.id === props.current)
  if (idx < 0 || list[idx].group.length === 1) return idx
  const exact = list.findIndex(q => q.id === props.current && target(q) === hash.value)
  return exact < 0 ? idx : exact
})
const active = computed(() => questions.value[selected.value])
const links = computed(() => {
  if (!active.value) return []
  const heading = document.getElementById(active.value.id)
  if (!heading) return []
  const anchors = heading.querySelectorAll<HTMLAnchorElement>('.taocp-ans-link a[href]')
  // Some exercises (e.g. 4.6.2) place 答 at the end of the body instead.
  if (!anchors.length && active.value.label === '习题') {
    const id = heading.previousElementSibling?.querySelector('a[id^="ex-"]')?.id
    for (let el = heading.nextElementSibling; id && el && !el.matches('h2,h3'); el = el.nextElementSibling) {
      for (const link of el.querySelectorAll<HTMLAnchorElement>('a[href*="#ans-"]')) {
        if (link.textContent?.trim() === '答' && link.hash.replace(/^#ans-/, 'ex-') === id)
          return [{ href: link.href, text: '答案' }]
      }
    }
  }
  return Array.from(anchors, a => ({ href: a.href, text: a.textContent?.trim() }))
})
const switchable = computed(() => props.mobile && !!questions.value.length && headings.value.length > 3)
const showNumbers = ref(false)
const size = 25
const page = ref(0)
const start = computed(() => page.value * size)
const visible = computed(() => questions.value.slice(start.value, start.value + size))
const area = ref<HTMLElement>()
const number = ref('')
const error = ref('')
const grid = ref<HTMLElement>()

function prepare() {
  showNumbers.value = selected.value >= 0
  page.value = Math.max(0, Math.floor(selected.value / size))
  error.value = ''
}
defineExpose({ prepare })

watch(() => props.entries, () => {
  readHash()
  number.value = error.value = ''
  page.value = 0
})
watch([selected, () => props.current], async ([idx]) => {
  if (+idx >= 0) page.value = Math.floor(+idx / size)
  await nextTick()
  const list = area.value
  const selectedLink = list?.querySelector('a[aria-current="location"]') as HTMLElement | null
  if (!list || !selectedLink || props.mobile) return
  const y = selectedLink.getBoundingClientRect().top - list.getBoundingClientRect().top
  if (y < 0 || y + selectedLink.offsetHeight > list.clientHeight) {
    list.scrollTop += y - list.clientHeight * .42
  }
}, { immediate: true })

async function jump() {
  const key = readNumber(number.value, section.value, questions.value[0].label)
  const idx = questions.value.findIndex(q => q.number.toLowerCase() === key.number)
  if (idx < 0) {
    error.value = key.error || '本节没有这个编号（' + range.value + '）'
    return
  }
  page.value = Math.floor(idx / size)
  number.value = error.value = ''
  await nextTick()
  grid.value?.querySelectorAll('a')[idx % size]?.click()
}
</script>

<template>
  <nav class="book-guide" :class="{ 'guide-sheet': mobile }" aria-label="本节目录">
    <div v-if="switchable" class="guide-choice" role="group" aria-label="导航内容">
      <button type="button" :aria-pressed="!showNumbers" @click="showNumbers=false">小节标题</button>
      <button type="button" :aria-pressed="showNumbers" @click="showNumbers=true">{{ questions[0].label }}速查</button>
    </div>
    <template v-if="headings.length">
      <h2 v-if="!mobile">本节目录</h2>
      <div v-show="!switchable || !showNumbers" ref="area" class="guide-list" :class="{ 'has-grid': questions.length }">
        <a v-for="[level,id,label] in headings" :key="id" :href="'#'+encodeURIComponent(id)"
           :aria-current="current === id ? 'location' : undefined"
           :class="{nested:level>2}" @click="emit('choose')">{{ label }}</a>
      </div>
    </template>
    <div v-if="questions.length" v-show="!switchable || showNumbers" class="guide-questions">
      <div class="guide-head">
        <h2>{{ questions[0].label }}速查</h2>
        <span>{{ range }} · {{ questions.length }} 题</span>
      </div>
      <form class="guide-jump" @submit.prevent="jump">
        <input v-model="number" type="text" maxlength="40" :placeholder="example" enterkeyhint="go"
              aria-label="输入题号" :aria-invalid="!!error" autocomplete="off" @input="error = ''">
        <button type="submit">跳转</button>
      </form>
      <div v-if="error" role="status" class="guide-error">{{error}}</div>
      <div v-if="active" class="guide-current">
        <span v-if="active.group.length > 1">第 {{ active.group.join('、') }} 题共用答案</span>
        <span v-else>当前{{ active.label }} {{ active.number }}</span>
        <a v-for="link in links" :key="link.href" :href="link.href" @click="emit('choose')">
          {{ link.text === '答案' ? '查看答案' : link.text }}
        </a>
      </div>
      <div ref="grid" class="guide-grid">
        <a v-for="q in visible" :key="q.id+'-'+q.number" :href="'#'+encodeURIComponent(target(q))"
          :title="q.group.length > 1 ? '第 ' + q.group.join('、') + ' 题共用答案' : undefined"
          :aria-label="q.label+' '+q.number" :aria-current="active === q ? 'location' : undefined"
          @click="emit('choose')">{{q.number}}</a>
      </div>
      <div class="guide-page" v-if="questions.length > size">
        <button :disabled="page === 0" aria-label="前一组" @click="page--">←</button>
        <span aria-live="polite">{{ visible[0]?.number }} – {{ visible[visible.length-1]?.number }}</span>
        <button :disabled="start+size >= questions.length" aria-label="后一组" @click="page++">→</button>
      </div>
    </div>
  </nav>
</template>

<style scoped>
.book-guide {
  margin-right: 5px;
  font: 13px/1.65 var(--vp-font-family-base);
  color: var(--vp-c-text-2);
  font-variant-numeric: tabular-nums;
}
h2 { font-size: 14px; line-height: 1.6; color: var(--vp-c-text-1); font-weight: 620 }
.guide-list {
  overflow-y: auto;
  max-height: calc(100dvh - 215px);
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--vp-c-divider) transparent;
  margin-top: 10px;
  padding-right: 4px;
}
.guide-list.has-grid { max-height: clamp(132px,calc(100dvh - 542px),55dvh) }
.guide-list a {
  display: block;
  border-left: 1px solid var(--vp-c-divider);
  padding: 5px 6px 5px 13px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.guide-list .nested { padding-left: 23px }
.guide-list a:hover, .guide-page button:hover:enabled { color: var(--vp-c-brand-1) }
.guide-list [aria-current] {
  box-shadow: inset 1px 0 var(--vp-c-brand-1);
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
  font-weight: 560;
}
.guide-list + .guide-questions {
  margin-top: 21px;
  border-top: 1px solid var(--vp-c-divider);
  padding-top: 17px;
}
.guide-head, .guide-page, .guide-jump { display: flex; align-items: center; justify-content: space-between; gap: 8px }
.guide-head { margin-bottom: 11px }
.guide-head span, .guide-page span { font-size: 12px }
.guide-jump {
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
  margin-bottom: 12px;
}
.guide-jump:focus-within { border-color: var(--vp-c-brand-1) }
.guide-jump input { min-width: 0; width: 100%; padding: 4px 0 4px 10px; line-height: 24px; color: var(--vp-c-text-1) }
.guide-jump button { padding: 5px 10px; color: var(--vp-c-brand-1); white-space: nowrap }
.guide-current {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 2px 6px;
  margin: -4px 0 8px;
}
.guide-current a { color: var(--vp-c-brand-1); font-weight: 550; padding-block: 2px }
.guide-current a:hover { text-decoration: underline; text-underline-offset: .2em }
.guide-sheet .guide-current a { padding-block: 8px }
.guide-error { color: var(--vp-c-danger-1); margin-bottom: 10px }
.guide-grid { display: grid; grid-template-columns: repeat(5,minmax(0,1fr)); gap: 5px }
.guide-grid a {
  background: var(--vp-c-bg-soft);
  color: var(--vp-c-text-2);
  text-align: center;
  border-radius: 5px;
  line-height: 30px;
  font-size: 13px;
}
.guide-grid a:hover { background: var(--vp-c-brand-soft); color: var(--vp-c-brand-1) }
.guide-grid a[aria-current] { color: var(--vp-c-bg); background: var(--vp-c-brand-1); font-weight: 650 }
.guide-page { margin-top: 6px }
.guide-page button { width: 36px; height: 32px; font-size: 17px }
.guide-page button:disabled { opacity: .3; cursor: default }
.guide-sheet { font-size: 15px; margin: 0 }
.guide-choice {
  display: flex;
  position: sticky;
  top: 55px;
  padding-block: 8px 12px;
  margin-top: -10px;
  background: var(--vp-c-bg);
}
.guide-choice button { flex: 1; padding: .48em; border-radius: 6px; }
.guide-choice button[aria-pressed="true"] {
  color: var(--vp-c-brand-1);
  font-weight: 600;
  background: var(--vp-c-brand-soft);
}
.guide-choice ~ .guide-questions { margin-top: 0; padding-top: 0; border-top: 0 }
.guide-sheet .guide-list { margin: 0; max-height: none; overflow: visible }
.guide-sheet .guide-list a { padding-block: 8px; scroll-margin-block-start: 126px }
.guide-sheet .guide-jump input { font-size: 16px; line-height: 31px }
.guide-sheet .guide-grid a { line-height: 42px; font-size: 15px }
.guide-sheet .guide-page button { height: 40px; width: 48px }
</style>
