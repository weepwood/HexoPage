// Browser verification of the original layout and new visual system; no comment posting.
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
    for (const [label, config] of [
      ['desktop', { viewport: { width: 1440, height: 900 } }],
      ['mobile', devices['Pixel 7']],
    ]) {
      const context = await browser.newContext(config)
      const p = await context.newPage()
      const errors = [],
        failed = [],
        fonts = []
      p.on('pageerror', (e) => errors.push(e.message))
      p.on('response', (r) => {
        if (r.url().startsWith(base) && r.status() >= 400) failed.push(r.url())
        if (r.url().includes('fonts.gstatic.com') && r.ok()) fonts.push(r.url())
      })
      await p.route('**/*', (r) => {
        const u = r.request().url()
        return u.startsWith(base) ||
          u.includes('fonts.googleapis.com') ||
          u.includes('fonts.gstatic.com') ||
          u.startsWith('https://giscus.app/')
          ? r.continue()
          : r.abort()
      })
      await p.goto(base, { waitUntil: 'domcontentloaded' })
      await p.evaluate(() => document.fonts.ready)
      const stats = []
      for (const t of ['light', 'dark']) {
        await setTheme(p, t)
        const state = await p.evaluate(() => ({
          width: innerWidth,
          scroll: document.documentElement.scrollWidth,
          cards: document.querySelectorAll('.recent-post-item').length,
          font: getComputedStyle(document.querySelector('.article-title')).fontFamily,
          title: getComputedStyle(document.querySelector('.article-title')).color,
          surface: getComputedStyle(document.querySelector('.recent-post-item')).backgroundColor,
          tags: getComputedStyle(document.querySelector('.card-tag-cloud a')).borderRadius,
        }))
        assert.equal(state.width, state.scroll)
        assert.equal(state.cards, 10)
        assert.ok(state.font.includes('Inter'))
        stats.push(state)
        await p.screenshot({ path: output('halo-design-' + label + '-' + t + '.png') })
      }
      assert.notEqual(stats[0].title, stats[1].title)
      assert.notEqual(stats[0].surface, stats[1].surface)
      if (label === 'desktop') {
        const card = p.locator('.recent-post-item').first()
        await card.hover()
        await p.waitForTimeout(500)
        assert.notEqual(
          await card.locator('.post_cover img').evaluate((e) => getComputedStyle(e).transform),
          'none'
        )
        await p.emulateMedia({ reducedMotion: 'reduce' })
        await p.waitForTimeout(500)
        assert.equal(
          await card.locator('.post_cover img').evaluate((e) => getComputedStyle(e).transform),
          'none'
        )
      }
      await p.goto(base + '2021/04/24/Blog/文本样式测试/', { waitUntil: 'domcontentloaded' })
      const section = p.locator('#halo-comments')
      await section.scrollIntoViewIfNeeded()
      await p.waitForFunction(
        () =>
          document.querySelector('iframe.giscus-frame') ||
          !document.querySelector('.halo-giscus-retry').hidden,
        undefined,
        { timeout: 20000 }
      )
      await p.waitForTimeout(2500)
      const giscus = {
        frame: await p.locator('iframe.giscus-frame').count(),
        status: await p
          .locator('.halo-giscus-status')
          .innerText()
          .catch(() => ''),
        statusHidden: await p.locator('.halo-giscus-status').evaluate((e) => e.hidden),
        iframeText: await p
          .frameLocator('iframe.giscus-frame')
          .locator('body')
          .innerText({ timeout: 5000 })
          .catch(() => ''),
      }
      await p.screenshot({ path: output('halo-design-' + label + '-comments.png') })
      assert.equal(errors.length, 0)
      assert.equal(failed.length, 0)
      console.log(JSON.stringify({ label, stats, fontResponses: fonts.length, giscus, errors, failed }))
      await context.close()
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
