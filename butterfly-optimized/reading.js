/* Small article-only enhancements; retain Butterfly's existing media and code tools. */
;(() => {
  'use strict'
  function initSections(article) {
    const level = (el) => (/^H[1-6]$/.test(el.tagName) ? Number(el.tagName[1]) : 0)
    const buttons = new Map()
    // Keep media, tables and tabs in place. Only bare text needs a hideable element.
    for (const node of [...article.childNodes]) {
      if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) continue
      const span = document.createElement('span')
      node.before(span)
      span.append(node)
    }
    for (const heading of article.children) {
      const depth = level(heading)
      if (!depth) continue
      const next = heading.nextElementSibling
      if (!next || (level(next) || 7) <= depth) continue
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'halo-fold'
      button.setAttribute('aria-expanded', 'true')
      button.setAttribute('aria-label', '展开或折叠章节 ' + heading.textContent.trim())
      button.innerHTML = '<i class="fas fa-chevron-right" aria-hidden="true"></i>'
      heading.prepend(button)
      buttons.set(heading, button)
      button.addEventListener('click', () => {
        button.setAttribute('aria-expanded', String(closed(heading)))
        update()
      })
    }
    function closed(heading) {
      return buttons.get(heading)?.getAttribute('aria-expanded') === 'false'
    }
    function update() {
      // The outermost closed heading wins until the next peer or higher heading.
      let hiddenAt = 0
      for (const el of article.children) {
        const depth = level(el)
        if (depth && depth <= hiddenAt) hiddenAt = 0
        el.classList.toggle('halo-folded', !!hiddenAt)
        if (!hiddenAt && closed(el)) hiddenAt = depth
      }
      article.dispatchEvent(new Event('halo:fold'))
    }
    function reveal(target) {
      if (!target || !article.contains(target) || target === article) return
      while (target.parentElement !== article) target = target.parentElement
      let depth = 7
      let changed = false
      for (let el = target; el; el = el.previousElementSibling) {
        const rank = level(el)
        if (!rank || rank >= depth) continue
        depth = rank
        if (!closed(el)) continue
        buttons.get(el).setAttribute('aria-expanded', 'true')
        changed = true
      }
      if (changed) update()
      return changed
    }
    article.addEventListener('halo:reveal', (event) => reveal(event.target))
    // Clicking the current fragment again doesn't produce a hashchange.
    article.addEventListener('click', (event) => {
      const link = event.target.closest('a[href^="#"]')
      if (link?.hash && link.hash === location.hash) reveal(document.querySelector(':target'))
    })
    window.addEventListener('hashchange', () => {
      const target = document.querySelector(':target')
      if (reveal(target)) target.scrollIntoView({ behavior: 'instant' })
    })
    return reveal
  }

  function init() {
    const article = document.querySelector('#article-container')
    if (!article || article.dataset.haloReading) return
    article.dataset.haloReading = '1'
    requestAnimationFrame(() => {
      for (const el of article.querySelectorAll('.copy-button')) {
        el.setAttribute('role', 'button')
        el.setAttribute('aria-label', '复制代码')
        el.tabIndex = 0
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            el.click()
          }
        })
      }
    })
    if (!article.closest('#post')) return
    const reveal = initSections(article)
    const key = 'halo-reading:' + location.pathname
    let saved
    try {
      saved = JSON.parse(localStorage.getItem(key) || 'null')
    } catch {}
    const bar = document.createElement('div')
    bar.className = 'halo-reading-tools'
    const count = document.createElement('span')
    const words = (article.innerText || '').trim().length
    count.textContent = '约 ' + Math.max(1, Math.ceil(words / 450)) + ' 分钟阅读'
    bar.append(count)
    if (saved?.id && saved.id !== decodeHash() && !location.hash) {
      const heading = document.getElementById(saved.id)
      if (heading) {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = '继续上次阅读'
        button.addEventListener('click', () => {
          const a = [...document.querySelectorAll('.toc-link')].find((a) => {
            try {
              return decodeURIComponent(a.hash.slice(1)) === heading.id
            } catch {
              return false
            }
          })
          if (a) a.click()
          else {
            reveal(heading)
            heading.scrollIntoView({
              behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
                ? 'instant'
                : 'smooth',
            })
          }
          button.remove()
        })
        bar.append(button)
      }
    }
    article.before(bar)
    function decodeHash() {
      try {
        return decodeURIComponent(location.hash.slice(1))
      } catch {
        return ''
      }
    }
    function save() {
      const a = document.querySelector('.toc-link[aria-current="location"]')
      if (!a) return
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ id: decodeURIComponent(a.hash.slice(1)), time: Date.now() })
        )
      } catch {}
    }
    window.addEventListener('pagehide', save)
    let timer
    window.addEventListener(
      'scroll',
      () => {
        clearTimeout(timer)
        timer = setTimeout(save, 900)
      },
      { passive: true }
    )
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', init, { once: true })
  else init()
})()
