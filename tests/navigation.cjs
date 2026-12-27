// Browser regression for the transparent navigation and local contrast surfaces.
const { playwright, output, siteServer, prefix, setTheme } = require('./browser-helpers.cjs')
const { chromium, devices } = playwright
const assert = require('node:assert/strict')
const server = siteServer()
;(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = 'http://127.0.0.1:' + server.address().port + prefix
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}),
  })
  try {
    for (const [label, opts] of [
      ['desktop', { viewport: { width: 1440, height: 900 } }],
      ['tablet', { viewport: { width: 820, height: 900 } }],
      ['mobile', devices['Pixel 7']],
    ]) {
      const ctx = await browser.newContext(opts),
        p = await ctx.newPage(),
        errors = []
      p.on('pageerror', (e) => errors.push(e.message))
      await p.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()))
      for (const [route, name] of [
        ['', 'home'],
        ['page/tags/', 'tags'],
        ['archives/', 'archives'],
        ['2021/04/24/Blog/文本样式测试/', 'post'],
      ]) {
        const hasImage = name !== 'home'
        await p.goto(base + route, { waitUntil: 'load' })
        await p.waitForSelector('#nav[data-halo-nav]')
        await p.waitForTimeout(300)
        for (const theme of ['light', 'dark']) {
          await setTheme(p, theme)
          const s = await p.evaluate(() => {
            const nav = document.querySelector('#nav'),
              brand = document.querySelector('#blog_name'),
              menus = document.querySelector('#menus'),
              link = document.querySelector('#search-button a')
            return {
              width: innerWidth,
              scroll: document.documentElement.scrollWidth,
              bg: getComputedStyle(nav).backgroundColor,
              image: getComputedStyle(nav).backgroundImage,
              brand: getComputedStyle(brand).display,
              ink: getComputedStyle(link).color,
              weight: getComputedStyle(link).fontWeight,
              shadow: getComputedStyle(link).textShadow,
              logoShadow: getComputedStyle(nav.querySelector('#site-name')).textShadow,
              glass: getComputedStyle(menus).backgroundColor,
              menuWidth: menus.getBoundingClientRect().width,
              hide: nav.classList.contains('hide-menu'),
              current: nav.querySelector('[aria-current=page]')?.textContent.trim(),
            }
          })
          assert.equal(s.width, s.scroll)
          assert.equal(s.bg, 'rgba(0, 0, 0, 0)')
          assert.equal(s.image, 'none')
          assert.equal(s.brand, 'flex')
          assert.equal(s.weight, hasImage ? '600' : '500')
          assert.equal(s.shadow === 'none', !hasImage)
          assert.equal(s.logoShadow, s.shadow)
          if (name === 'tags') {
            const current = await p.locator('#nav [aria-current=page]').evaluate((el) => {
              const css = getComputedStyle(el)
              return [css.color, css.textDecorationLine, css.backgroundColor]
            })
            assert.notEqual(current[0], s.ink)
            assert.equal(current[1], 'underline')
            assert.equal(current[2], 'rgba(0, 0, 0, 0)')
          }
          if (hasImage) {
            assert.equal(s.glass, 'rgba(0, 0, 0, 0)')
            assert.equal(s.ink, theme === 'light' ? 'rgb(23, 36, 55)' : 'rgb(255, 255, 255)')
            const title = await p
              .locator('#page-header :is(#site-title,.post-title)')
              .first()
              .evaluate((e) => ({
                bg: getComputedStyle(e).backgroundColor,
                shadow: getComputedStyle(e).boxShadow,
                textShadow: getComputedStyle(e).textShadow,
              }))
            assert.equal(title.bg, 'rgba(0, 0, 0, 0)')
            assert.equal(title.shadow, 'none')
            assert.notEqual(title.textShadow, 'none')
            assert.equal(title.textShadow, s.shadow)
            const brand = await p
              .locator('#blog_name')
              .evaluate((e) => ({
                bg: getComputedStyle(e).backgroundColor,
                blur: getComputedStyle(e).backdropFilter,
              }))
            assert.equal(brand.bg, 'rgba(0, 0, 0, 0)')
            assert.equal(brand.blur, 'none')
          }
          console.log(label, route || 'home', theme, JSON.stringify(s))
          if (label === 'desktop' || label === 'mobile')
            await p.screenshot({
              path: output(`halo-v28-${label}-${name}-${theme}.png`),
            })
        }
        if (!route && label === 'desktop') {
          assert.equal(await p.locator('#nav [aria-current=page]').count(), 1)
          const trigger = p
            .locator('#nav .menus_item')
            .filter({ has: p.locator('.menus_item_child') })
            .locator(':scope>a')
          await trigger.hover()
          await p.waitForTimeout(180)
          assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
          await trigger.focus()
          await p.keyboard.press('ArrowDown')
          assert.equal(
            await p.evaluate(() => document.activeElement.closest('.menus_item_child') !== null),
            true
          )
          await p.keyboard.press('Escape')
          assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
          await p.locator('#search-button a').focus()
          await p.keyboard.press('Enter')
          assert.ok(await p.locator('#local-search .search-dialog').isVisible())
          await p.keyboard.press('Escape')
          await p.evaluate(() => scrollTo(0, 1200))
          await p.waitForTimeout(400)
          await p.evaluate(() => scrollTo(0, 850))
          await p.waitForTimeout(450)
          assert.equal(
            await p.locator('#page-header').evaluate((e) => e.classList.contains('nav-visible')),
            true
          )
          assert.notEqual(
            await p.locator('#nav').evaluate((e) => getComputedStyle(e).backgroundColor),
            'rgba(0, 0, 0, 0)'
          )
        }
        if (!route && label === 'mobile') {
          assert.ok(await p.locator('#toggle-menu').isVisible())
          await p.locator('#toggle-menu a').click()
          assert.ok(await p.locator('#sidebar-menus').evaluate((e) => e.classList.contains('open')))
        }
      }
      assert.equal(errors.length, 0)
      await ctx.close()
    }
  } finally {
    await browser.close()
    server.close()
  }
})().catch((e) => {
  console.error(e)
  server.close()
  process.exitCode = 1
})
