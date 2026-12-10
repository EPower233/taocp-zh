import Teek from 'vitepress-theme-teek'
import 'vitepress-theme-teek/theme-chalk/index.css'
import 'katex/dist/katex.min.css'
import './custom.css'
import { tokenizeZh } from '../search-tokenizer'

export default {
  extends: Teek,
  enhanceApp({ siteData }: { siteData?: { value?: any } }) {
    // Re-attach the CJK tokenizer in browser runtime (VitePress strips functions when JSON-serializing siteData).
    const search = siteData?.value?.themeConfig?.search
    if (search?.provider === 'local') {
      search.options = search.options || {}
      search.options.miniSearch = search.options.miniSearch || {}
      search.options.miniSearch.options = {
        ...(search.options.miniSearch.options || {}),
        tokenize: tokenizeZh,
      }
    }
    if (typeof window === 'undefined') return
    const { pathname, search: query, hash } = window.location
    // VitePress uses the article pathname to produce the SSR class name.
    const canonicalPath = pathname.replace(/%2b/gi, '+')
    if (canonicalPath !== pathname) {
      window.history.replaceState(window.history.state, '', canonicalPath + query + hash)
    }
  },
}
