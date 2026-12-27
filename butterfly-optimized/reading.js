/* Small article-only enhancements; retain Butterfly's existing media and code tools. */
;(() => {
  'use strict'
  function initSections(article) {
    const level = (el) => (/^H[1-6]$/.test(el.tagName) ? Number(el.tagName[1]) : 0)
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const running = new Map()
    const stack = []
    let serial = 0
    // Group a section once, so toggling it never rebuilds tabs, code blocks or media.
    for (const node of [...article.childNodes]) {
      const depth = node.nodeType === Node.ELEMENT_NODE ? level(node) : 0
      if (depth) {
        while (stack.length && stack.at(-1).depth >= depth) stack.pop()
      }
      const parent = stack.at(-1)?.panel
      if (parent) {
        if (parent.moveBefore) parent.moveBefore(node, null)
        else parent.append(node)
      }
      if (!depth) continue
      const panel = document.createElement('div')
      panel.className = 'halo-section'
      node.after(panel)
      stack.push({ depth, panel })
    }
    for (const panel of article.querySelectorAll('.halo-section')) {
      if (!panel.firstElementChild && !panel.textContent.trim()) {
        panel.remove()
        continue
      }
      const heading = panel.previousElementSibling
      do {
        serial++
      } while (document.getElementById('halo-section-' + serial))
      panel.id = 'halo-section-' + serial
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'halo-fold'
      button.title = '收起本节'
      button.setAttribute('aria-controls', panel.id)
      button.setAttribute('aria-expanded', 'true')
      button.setAttribute('aria-label', '展开或折叠章节 ' + heading.textContent.trim())
      button.innerHTML = '<i class="fas fa-chevron-right" aria-hidden="true"></i>'
      heading.prepend(button)
      button.addEventListener('click', () => toggle(panel, panel.inert))
    }
    function notify() {
      article.dispatchEvent(new CustomEvent('halo:fold', { detail: { moving: running.size > 0 } }))
    }
    function settle(panel) {
      running.get(panel)?.cancel()
      running.delete(panel)
      panel.hidden = panel.inert
    }
    function finishAll() {
      if (!running.size) return
      for (const panel of running.keys()) settle(panel)
      notify()
    }
    reduced.addEventListener('change', finishAll)
    window.addEventListener('resize', finishAll)
    article.addEventListener('focusin', (event) => {
      for (const panel of running.keys()) {
        if (panel.contains(event.target)) return finishAll()
      }
    })
    function setExpanded(panel, open) {
      const button = panel.previousElementSibling.querySelector('.halo-fold')
      button.setAttribute('aria-expanded', String(open))
      button.title = open ? '收起本节' : '展开本节'
      panel.inert = !open
    }
    function toggle(panel, open) {
      // Sample before cancelling so a second click reverses from the visible edge.
      const animate = !reduced.matches && panel.animate
      const start = animate ? panel.getBoundingClientRect().height : 0
      settle(panel)
      setExpanded(panel, open)
      if (animate) {
        panel.hidden = false
        const rect = panel.getBoundingClientRect()
        // A long section can span dozens of screens. Clip only the visible travel.
        const limit = Math.max(80, innerHeight - rect.top + 32)
        const from = Math.min(start, limit)
        const to = open ? Math.min(rect.height, limit) : 0
        const distance = Math.abs(to - from)
        if (distance > 1) {
          const motion = panel.animate(
            { height: [from + 'px', to + 'px'], overflow: ['clip', 'clip'] },
            {
              duration: Math.min(260, 160 + distance / 5),
              easing: 'cubic-bezier(.25,.7,.3,1)',
              fill: 'both',
            }
          )
          running.set(panel, motion)
          motion.onfinish = () => {
            if (running.get(panel) !== motion) return
            settle(panel)
            notify()
          }
        }
      }
      if (!running.has(panel)) settle(panel)
      notify()
    }
    function reveal(target) {
      if (!target || !article.contains(target) || target === article) return
      // Anchor destinations must be measurable synchronously, even mid-transition.
      finishAll()
      let changed = false
      const own = target.nextElementSibling
      let panel = own?.matches('.halo-section') ? own : target.closest('.halo-section')
      while (panel) {
        if (panel.inert) {
          setExpanded(panel, true)
          panel.hidden = false
          changed = true
        }
        panel = panel.parentElement.closest('.halo-section')
      }
      if (changed) notify()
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
