/* Small article-only enhancements; retain Butterfly's existing media and code tools. */
;(() => {
  'use strict'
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
          else
            heading.scrollIntoView({
              behavior: matchMedia('(prefers-reduced-motion: reduce)').matches
                ? 'instant'
                : 'smooth',
            })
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
