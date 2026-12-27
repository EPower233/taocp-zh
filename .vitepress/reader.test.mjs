import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DomUtils, parseDocument } from 'htmlparser2'
import { renderToString } from 'katex'
import { normalizeFloorPaths } from './math-svg.mjs'
import { bookRendering, partsOf } from './reading-build.mjs'
import { paperTables } from './paper-tables.mjs'
import { buildSearch } from './search/build.mjs'
import { search } from './search/engine.mjs'

function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), 'taocp-test-'))
  t.after(() => {
    if (dirname(root) === tmpdir()) rmSync(root, { recursive: true, force: true })
  })
  return root
}

const body = '<p>' + '甲乙丙丁'.repeat(1900) + '</p>\n'

test('tall floor signs have complete paths without empty moveto commands', () => {
  const tex = String.raw`\left\lfloor\frac{\begin{gathered}1\\2\\3\\4\end{gathered}}{5}\right\rfloor`
  const html = normalizeFloorPaths(renderToString(tex, { displayMode: true, output: 'html' }))
  const strokes = [...html.matchAll(/<path d="([^"]+)"/g)]
  assert.equal(strokes.length, 2)
  for (const [, d] of strokes) {
    assert.doesNotMatch(d, /M\s*M/)
    assert.match(d, /^M.+z\s+M.+z$/)
  }
  assert.equal(normalizeFloorPaths(html), html)
  assert.equal(normalizeFloorPaths('<span>MM319</span>'), '<span>MM319</span>')
})

test('the factorial bounds have a fraction on each side of the first product in both rows', () => {
  const source = readFileSync(new URL('../volume1/answers/1-2-5.md', import.meta.url), 'utf8')
  const answer = source.split('id="ans-1-2-5-24"')[1].split('id="ans-1-2-5-25"')[0]
  const math = renderToString(answer.split('$$')[1], { displayMode: true, output: 'mathml' })
  const tree = parseDocument(math, { xmlMode: true })
  const rows = DomUtils.findAll(el => el.name === 'mtr', tree.children)
  // Check the mathematical grouping independently of TeX spacing and line wrapping.
  const term = el => {
    if (el.type === 'text') return el.data
    if (el.name === 'msup') return term(el.children[0]) + '^{' + term(el.children[1]) + '}'
    return el.children.map(term).join('')
  }
  const runs = rows.map(row => DomUtils.findAll(
    el => el.name === 'mfrac' || el.name === 'munderover', row.children
  ).map(el => [el.name, ...el.children.map(term)]))
  const product = ['munderover', '∏', 'k=1', 'n−1']
  assert.deepEqual(runs, [
    [['mfrac', 'n^{n}', 'n!'], product, ['mfrac', '(k+1)^{k}', 'k^{k}'], product],
    [['mfrac', 'n!', 'n^{n+1}'], product, ['mfrac', 'k^{k+1}', '(k+1)^{k+1}'], product],
  ])
})

test('paper tables retain every data cell once and repeat only the row keys', () => {
  const fields = (row, count) =>
    Array.from({ length: count }, (_, i) => `<td>${row}/${i}</td>`).join('')
  const parameters = '<td>row</td><td colspan="2">parameter</td>'
  const rows = Array.from({ length: 30 }, (_, i) => '<tr>' + parameters + fields(i, 15) + '</tr>')
  const bounds = '<tr><td colspan="13">bound</td>' + fields(30, 5) + '</tr>'
  const html = paperTables('<table class="spectral-table">' + rows.join('') + bounds + '</table>')
  assert.equal(html.match(/<table /g).length, 3)
  assert.equal(html.match(/>parameter</g).length, 90)
  assert.equal(html.match(/colspan="3">bound/g).length, 1)
  const data = [...html.matchAll(/<td>(\d+\/\d+)<\/td>/g)]
  assert.equal(data.length, 455)
  assert.equal(new Set(data.map((cell) => cell[1])).size, 455)

  const pair = '<th colspan="2">pair</th>'
  const keys = '<th>name</th><td>OK</td>'
  const header = '<tr><th rowspan="2">name</th><th rowspan="2">OK</th>' + pair.repeat(50) + '</tr>'
  const matrix = Array.from({ length: 50 }, (_, i) => '<tr>' + keys + fields(i, 100) + '</tr>')
  const circuit = paperTables('<table id="sat-stuck-faults">' + header +
    '<tr>' + '<th>0</th><th>1</th>'.repeat(50) + '</tr>' + matrix.join('') + '</table>')
  assert.equal(circuit.match(/id="sat-stuck-faults"/g).length, 1)
  assert.equal(circuit.match(/<table /g).length, 5)
  assert.equal(circuit.match(/>pair</g).length, 50)
  assert.equal(circuit.match(/<td>OK<\/td>/g).length, 250)
  assert.equal(new Set(circuit.match(/<td>\d+\/\d+<\/td>/g)).size, 5000)
})

test('short pages and development previews stay in one piece', () => {
  assert.equal(partsOf(body).slices.length, 1)
  const large = body.repeat(18)
  assert.equal(partsOf(large, false).slices[0].content, large)
  assert.ok(partsOf(large).slices.length > 1)
})

test('splitting preserves markup, Unicode, links, outline, and complete typesetting units', () => {
  const groups = [
    '<a id="ex-1"></a><h2 id="s">标题 &amp; <b>步骤</b><a class="header-anchor">#</a></h2><p>正文😀</p>',
    '<figure id="fig"><img src="f.svg"><figcaption>图题</figcaption></figure>',
    '<p class="figure-caption--before">图题</p><p><img src="g.svg"></p>',
    '<p><img src="h.svg"></p><p class="figure-caption">图题</p>',
    '<p class="book-code-label">(1)</p><pre><code>a &lt; b\nc</code></pre>',
    '<div id="eq"><span class="katex-block">x</span></div><p class="book-number">(1)</p>',
    '<table id="tab"><tbody><tr><td>' + '字'.repeat(64000) + '</td></tr></tbody></table>',
  ]
  // Vary the preceding length to exercise both sides of each size threshold.
  for (let i = 1; i <= 13; i++) {
    const prefix = body.repeat(i)
    const html = '<!-- Intro -->\n' + groups.map((g) => prefix + g).join('\n') + body
    const { slices, toc } = partsOf(html)
    assert.deepEqual(toc, [[2, 's', '标题 & 步骤']])
    assert.deepEqual(
      slices.flatMap((s) => s.ids),
      ['ex-1', 's', 'fig', 'eq', 'tab']
    )
    assert.equal(slices.map((s) => s.content).join(''), html)
    for (const group of groups) assert.ok(slices.some((s) => s.content.includes(group)))
  }
})

test('the reading view and complete chapter use identical paths and content-addressed files', (t) => {
  const root = scratch(t)
  const md = { render: (value) => value }
  const saved = process.env.TAOCP_BUILD_STAGE
  try {
    process.env.TAOCP_BUILD_STAGE = root
    bookRendering(md, root, '/shelf/')
  } finally {
    if (saved === undefined) delete process.env.TAOCP_BUILD_STAGE
    else process.env.TAOCP_BUILD_STAGE = saved
  }
  const page = 'volume4b/sec-index'
  const source =
    '<h1 id="title">卷首</h1>' +
    body.repeat(9) +
    '<p id="end"><a href="/volume1/">见卷一</a><span v-pre>结束</span></p>'
  const render = (text) => md.render(text, { realPath: 'book.md', relativePath: page + '.md' })
  const shell = render(source)
  assert.match(shell, /href="\/shelf\/print\/volume4b\/sec-index\.html"/)
  const full = readFileSync(join(root, 'full', page + '.html'), 'utf8')
  assert.match(full, /href="\/shelf\/volume1\/"/)
  assert.ok(!full.includes(' v-pre'))
  const parts = [...shell.matchAll(/([a-f0-9]{24})\.txt/g)]
  assert.ok(parts.length > 0)
  for (const [file, key] of parts) {
    const html = readFileSync(join(root, 'parts', file), 'utf8')
    assert.equal(createHash('sha256').update(html).digest('hex').slice(0, 24), key)
    assert.ok(full.includes(html))
  }
  assert.throws(() => render(source + '<script>bad()</script>'), /Not a static reading block/)
})

test('search returns the requested answer in a group and excludes math internals', async (t) => {
  const root = scratch(t)
  const folder = join(root, 'volume1', 'answers')
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, '1-2-3.html'),
    '<main><div class="vp-doc"><h1 id="a">解答</h1>' +
      '<a id="ans-1-2-3-9"></a><a id="ans-1-2-3-10"></a><h3 id="pair">答案 9, 10</h3>' +
      '<p>排列方法<span class="katex"><span>隐藏内容</span></span></p></div></main>'
  )
  await buildSearch(root, root)
  const read = (name) => JSON.parse(readFileSync(join(root, 'book-search', name + '.json'), 'utf8'))
  async function results(query, volume) {
    const output = []
    for await (const group of search(read, query, volume)) if (!group.preview) output.push(...group.hits)
    return output.map((item) => item.url)
  }
  assert.deepEqual(await results('1.2.3 答案 10'), ['/volume1/answers/1-2-3.html#ans-1-2-3-10'])
  assert.deepEqual(await results('排列方法'), ['/volume1/answers/1-2-3.html#ans-1-2-3-9'])
  assert.deepEqual(await results('排列方法', '3'), [])
  assert.deepEqual(await results('隐藏内容'), [])
})
