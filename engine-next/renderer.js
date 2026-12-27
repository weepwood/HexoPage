// Loaded as a Hexo plugin in the isolated build. Only public Markdown-it APIs.
'use strict'

const MarkdownIt = require('markdown-it')
const { slugize } = require('hexo-util')
const { render, plugins, anchors } = hexo.config.markdown
const md = new MarkdownIt(render)
for (const plugin of plugins) md.use(require(plugin))

// Keep the original #标题 and #标题-v2 deep links, scoped to one render.
md.core.ruler.push('halo-anchors', (state) => {
  const seen = new Map()
  state.tokens.forEach((token, i) => {
    if (token.type !== 'heading_open' || Number(token.tag.slice(1)) < anchors.level) return
    const children = state.tokens[i + 1].children
    const title = children.map((child) => child.content).join('')
    const slug = slugize(title)
    const number = (seen.get(slug) || 0) + 1
    seen.set(slug, number)
    const id = number === 1 ? slug : slug + '-' + anchors.collisionSuffix + number
    token.attrSet('id', id)
    if (anchors.permalink) {
      const link = new state.Token('link_open', 'a', 1)
      link.attrSet('class', anchors.permalinkClass)
      link.attrSet('href', '#' + id)
      const label = new state.Token('text', '', 0)
      label.content = anchors.permalinkSymbol
      children.unshift(link, label, new state.Token('link_close', 'a', -1))
    }
  })
})

function markdown(data, options) {
  return options?.inline ? md.renderInline(data.text) : md.render(data.text)
}
for (const ext of ['md', 'markdown', 'mkd', 'mkdn', 'mdwn', 'mdtxt', 'mdtext']) {
  hexo.extend.renderer.register(ext, 'html', markdown, true)
}

// Hexo 8 closes a block on the first matching end tag. Butterfly already
// provides subtabs/subsubtabs for nested demos. Run after Hexo protects fences.
hexo.extend.filter.register(
  'before_post_render',
  (data) => {
    if (data.disableNunjucks) return
    let depth = 0
    data.content = data.content
      .replace(/^([ \t]*\{%\s*)(end)?tabs(?=\s[^\n]*%\}[ \t]*$)/gm, (match, start, end) => {
        if (end) depth = Math.max(0, depth - 1)
        const name = ['tabs', 'subtabs', 'subsubtabs'][depth]
        if (!end) depth++
        return name ? start + (end || '') + name : match
      })
      // A literal apostrophe in a legacy inline label opens a quote in Hexo 8,
      // swallowing intervening Markdown up to the next apostrophe.
      .replace(/\{%[ \t]+psw[ \t]+.*?%\}/g, (tag) => tag.replaceAll("'", '&#39;'))
      // In old tables the backslash in a code span is visible text. Escape
      // every pipe once for the new table parser, preserving existing slashes.
      .replace(/^[ \t]*\|.*$/gm, (row) =>
        row.replace(/`[^`\n]+`/g, (code) => code.replaceAll('|', '\\|'))
      )
  },
  15
)
