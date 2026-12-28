export type GuideEntry = [number, string, string]

const numbered = /^(习题|答案)\s*(\d+[a-z]?(?:[,，、]\s*\d+[a-z]?)*)$/i

export function guideEntries(entries: GuideEntry[]) {
  const headings: GuideEntry[] = []
  const questions = entries.flatMap(entry => {
    const [, id, title] = entry
    const match = title.match(numbered)
    if (!match) {
      headings.push(entry)
      return []
    }
    const group = match[2].split(/[,，、]\s*/)
    return group.map(number => ({ id, label: match[1], number, group }))
  })
  return { headings, questions }
}

export function sectionOf(path: string) {
  const stem = path.match(/\/(?:answers\/|sec-)([\d-]+|mpr|intro)\.md$/)?.[1]
  return stem?.replaceAll('-', '.') ?? (path.endsWith('/frontmatter.md') ? 'intro' : '')
}

// Match the entire citation so a different section never falls back to its last digits.
export function readNumber(raw: string, section: string, label: string) {
  const text = raw.normalize('NFKC').trim().toLowerCase()
    .replace(/^§\s*/, '').replace(/^#?(ex|ans)-/, (_, kind) => kind === 'ex' ? '习题' : '答案')
    .replace(/\s*[.。‐‑–—−-]\s*/g, '.')
  if (!text) return { error: '请输入题号' }
  const match = text.match(/^(习题|答案)?\s*(?:(\d+(?:\.\d+)*|intro|mpr)(?:\.|\s+|(?=习题|答案|第|题|#)))?(习题|答案)?\s*[第题#]?\s*(\d+[a-z]?)\s*题?$/)
  if (!match) return { error: '请输入题号或本节完整编号' }
  const [, prefix, chapter, kind, number] = match
  if (chapter && chapter !== section) return { error: '该编号不属于本节' }
  if ((prefix && prefix !== label) || (kind && kind !== label)) return { error: '这里只能查找本节' + label }
  return { number: number.replace(/^0+(?=\d)/, '') }
}
