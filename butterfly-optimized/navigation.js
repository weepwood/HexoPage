/* Keep Butterfly routes/search/sidebar; add accessible desktop dropdown and current route. */
;(() => {
  'use strict'
  function init() {
    const nav = document.getElementById('nav')
    if (!nav || nav.dataset.haloNav) return
    nav.dataset.haloNav = '1'
    nav.setAttribute('aria-label', '主导航')
    const root = new URL(GLOBAL_CONFIG.root, location.origin).pathname,
      normalize = (p) => p.replace(/index\.html$/, '').replace(/\/$/, '')
    for (const link of document.querySelectorAll(':is(#nav,#sidebar-menus) .menus_items a[href]')) {
      if (link.protocol !== location.protocol || link.origin !== location.origin) continue
      const a = normalize(link.pathname),
        b = normalize(location.pathname)
      if (
        a === b ||
        (a === normalize(root) &&
          b.startsWith(normalize(root) + '/page/') &&
          /\/page\/\d+$/.test(b))
      )
        link.setAttribute('aria-current', 'page')
    }
    for (const item of nav.querySelectorAll('.menus_items>.menus_item')) {
      const list = item.querySelector('.menus_item_child'),
        trigger = item.querySelector(':scope>a.site-page')
      if (!list || !trigger) continue
      let timer,
        hoverOnly = false
      const state = (open, hover = false) => {
        clearTimeout(timer)
        hoverOnly = hover
        item.classList.toggle('halo-menu-open', open)
        trigger.setAttribute('aria-expanded', String(open))
        list.style.removeProperty('display')
      }
      trigger.setAttribute('role', 'button')
      trigger.setAttribute('aria-expanded', 'false')
      trigger.setAttribute('aria-controls', 'halo-nav-links')
      list.id = 'halo-nav-links'
      item.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse') state(true, true)
      })
      item.addEventListener('pointerleave', (e) => {
        if (e.pointerType === 'mouse')
          timer = setTimeout(() => {
            if (!item.querySelector(':focus-visible')) state(false)
          }, 140)
      })
      trigger.addEventListener('click', (e) => {
        e.preventDefault()
        state((hoverOnly && e.detail > 0) || !item.classList.contains('halo-menu-open'))
      })
      trigger.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          state(true)
          const links = list.querySelectorAll('a')
          links[e.key === 'ArrowUp' ? links.length - 1 : 0]?.focus()
        }
      })
      list.addEventListener('keydown', (e) => {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
        e.preventDefault()
        const links = [...list.querySelectorAll('a')]
        const next = links.indexOf(document.activeElement) + (e.key === 'ArrowUp' ? -1 : 1)
        if (e.key === 'Home') links[0]?.focus()
        else if (e.key === 'End') links.at(-1)?.focus()
        else links[(next + links.length) % links.length]?.focus()
      })
      item.addEventListener('focusout', (e) => {
        if (!item.contains(e.relatedTarget)) state(false)
      })
      document.addEventListener('pointerdown', (e) => {
        if (!item.contains(e.target)) state(false)
      })
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && item.classList.contains('halo-menu-open')) {
          const focused = item.contains(document.activeElement)
          state(false)
          if (focused) trigger.focus()
        }
      })
      window.addEventListener(
        'touchmove',
        () => {
          if (item.classList.contains('halo-menu-open')) state(false)
        },
        { passive: true }
      )
    }
    const drawer = document.getElementById('sidebar-menus'),
      toggle = nav.querySelector('#toggle-menu a')
    if (drawer && toggle) {
      toggle.setAttribute('aria-controls', drawer.id)
      const sync = () => {
        const open = drawer.classList.contains('open')
        drawer.inert = !open
        toggle.setAttribute('aria-expanded', String(open))
        if (open && toggle.matches(':focus-visible')) drawer.querySelector('.site-page')?.focus()
      }
      new MutationObserver(sync).observe(drawer, { attributes: true, attributeFilter: ['class'] })
      sync()
      drawer.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          document.getElementById('menu-mask')?.click()
          toggle.focus()
        } else if (e.key === 'Tab') {
          const links = [...drawer.querySelectorAll('a[href]')].filter((link) => link.offsetWidth)
          const first = links[0],
            last = links.at(-1)
          if (document.activeElement === (e.shiftKey ? first : last)) {
            e.preventDefault()
            ;(e.shiftKey ? last : first)?.focus()
          }
        }
      })
      // Let Butterfly toggle the submenu once, even when tapping the text or row padding.
      for (const icon of drawer.querySelectorAll('.expand')) {
        const row = icon.parentElement
        row.setAttribute('role', 'button')
        row.setAttribute('aria-expanded', String(!icon.classList.contains('hide')))
        row.addEventListener('click', (e) => {
          e.preventDefault()
          if (e.target !== icon) icon.click()
          row.setAttribute('aria-expanded', String(!icon.classList.contains('hide')))
        })
        row.addEventListener('keydown', (e) => {
          if (e.key === ' ') {
            e.preventDefault()
            row.click()
          }
        })
      }
    }
    for (const [selector, label] of [
      ['#search-button a', '搜索'],
      ['#toggle-menu a', '打开导航菜单'],
    ]) {
      const el = nav.querySelector(selector)
      if (!el) continue
      el.tabIndex = 0
      el.setAttribute('role', 'button')
      el.setAttribute('aria-label', label)
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          el.click()
        }
      })
    }
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', init, { once: true })
  else init()
})()
