// Usage: PLAYWRIGHT_MODULE=/path/to/playwright node tests/browser-quality.cjs PUBLIC_DIR
// Requires installed Chromium and WebKit. Uses local static server; external resources blocked.
const { playwright, output, siteServer, prefix, setTheme } = require('./browser-helpers.cjs')
const { chromium, webkit, devices } = playwright
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict')
const server = siteServer()
;(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = 'http://127.0.0.1:' + server.address().port + prefix
  const out = []
  for (const [label, type, options] of [
    ['desktop-chromium', chromium, { viewport: { width: 1440, height: 900 } }],
    ['android-emulated-chromium', chromium, devices['Pixel 7']],
    ['ios-emulated-webkit', webkit, devices['iPhone 13']],
  ]) {
    let browser
    try {
      browser = await type.launch({
        headless: true,
        ...(type === chromium && process.env.CHROMIUM_EXECUTABLE
          ? { executablePath: process.env.CHROMIUM_EXECUTABLE }
          : {}),
      })
    } catch (e) {
      out.push({ label, blocked: e.message.split('\n')[0] })
      console.log(JSON.stringify(out.at(-1)))
      continue
    }
    try {
      const context = await browser.newContext(options),
        page = await context.newPage()
      const errors = [],
        failed = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('response', (r) => {
        if (r.url().startsWith(base) && r.status() >= 400) failed.push(r.url())
      })
      await page.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()))
      await page.goto(base, { waitUntil: 'load' })
      assert.equal(await page.locator('.recent-post-item').count(), 10)
      let width = await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth])
      assert.equal(width[0], width[1])
      // Force both themes through the DOM (not a real OS change).
      const themes = []
      for (const t of ['light', 'dark']) {
        await setTheme(page, t)
        themes.push(
          await page
            .locator('.recent-post-item .article-title')
            .first()
            .evaluate((e) => getComputedStyle(e).color)
        )
        if (process.env.SCREENSHOT_DIR)
          await page.screenshot({
            path: path.join(process.env.SCREENSHOT_DIR, label + '-' + t + '.png'),
          })
      }
      assert.notEqual(themes[0], themes[1])
      const math = '2021/07/12/ComputerComposition/C_存储系统/'
      await page.goto(base + math, { waitUntil: 'load' })
      await page.waitForFunction(() => !!window.MathJax?.startup?.document, undefined, {
        timeout: 12000,
      })
      await page.evaluate(() => MathJax.startup.promise)
      const formulas = await page.locator('mjx-container').count()
      assert.equal(formulas, 4)
      const mathErrors = await page.locator('mjx-merror').count()
      const style = '2021/04/24/Blog/文本样式测试/'
      await page.goto(base + style, { waitUntil: 'load' })
      const counts = {
        code: await page.locator('#article-container figure.highlight').count(),
        tabs: await page.locator('#article-container .tabs').count(),
        notes: await page.locator('#article-container .note').count(),
      }
      assert.deepEqual(counts, { code: 16, tabs: 17, notes: 36 })
      const buttons = page.locator('#article-container .tabs .nav-tabs .tab button')
      if ((await buttons.count()) > 1) {
        await buttons.nth(1).click()
      }
      const ld = await page.locator('script[type="application/ld+json"]').first().textContent()
      assert.equal(JSON.parse(ld)['@type'], 'BlogPosting')
      assert.equal(await page.locator('.halo-skip-link').count(), 1)
      await page.goto(base + 'archives/', { waitUntil: 'load' })
      await page.waitForFunction(
        () => document.querySelector('#springBanner')?.dataset.parallaxReady === '1'
      )
      assert.equal(await page.locator('#springBanner .layer').count(), 15)
      // Offscreen layers may legitimately remain lazy. Check visible loading first,
      // then decode every source independently to catch broken offscreen artwork.
      await page.waitForFunction(() =>
        [...document.querySelectorAll('#springBanner .layer img')].every((img) => {
          const rect = img.getBoundingClientRect()
          return rect.right <= 0 || rect.left >= innerWidth || (img.complete && img.naturalWidth > 0)
        })
      )
      const decoded = await page.locator('#springBanner .layer img').evaluateAll(async (images) =>
        Promise.all(
          images.map(async (img) => {
            const probe = new Image()
            probe.src = img.src
            await probe.decode()
            return probe.naturalWidth
          })
        )
      )
      assert.equal(decoded.length, 15)
      assert.ok(decoded.every((width) => width > 0))
      const banner = page.locator('#springBanner')
      const frames = []
      if (label === 'desktop-chromium') {
        for (const w of [1024, 1440, 1920]) {
          await page.setViewportSize({ width: w, height: 900 })
          const r = await banner.boundingBox()
          const sample = page.evaluate(
            () =>
              new Promise((resolve) => {
                const gaps = []
                let last
                function f(t) {
                  if (last) gaps.push(t - last)
                  last = t
                  if (gaps.length < 40) requestAnimationFrame(f)
                  else resolve(gaps)
                }
                requestAnimationFrame(f)
              })
          )
          for (let i = 0; i < 8; i++)
            await page.mouse.move(r.x + r.width * (0.12 + 0.1 * i), r.y + r.height * 0.5)
          const data = await sample
          frames.push({
            width: w,
            medianMs: data.sort((a, b) => a - b)[Math.floor(data.length / 2)],
            maxMs: Math.max(...data),
          })
          await page.mouse.move(1, r.y + r.height + 50)
          await page.waitForTimeout(650)
          const transform = await banner
            .locator('.layer')
            .last()
            .evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).m41)
          assert.ok(Math.abs(transform) < 0.2)
        }
      } else {
        assert.equal(await banner.evaluate((e) => e.classList.contains('is-tracking')), false)
      }
      await page.goto(base + '404.html', { waitUntil: 'load' })
      assert.equal(await page.getByRole('heading', { name: '404' }).count(), 1)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth))
      const recovery = page.getByRole('navigation', { name: '查找页面' })
      assert.equal(await recovery.getByRole('link', { name: '返回首页' }).getAttribute('href'), prefix)
      await recovery.getByRole('link', { name: '浏览归档' }).click()
      assert.equal(page.url(), base + 'archives/')
      out.push({ label, width, themes, formulas, mathErrors, counts, frames, errors, failed })
      console.log(JSON.stringify(out.at(-1)))
      await context.close()
    } finally {
      await browser.close()
    }
  }
  fs.writeFileSync(
    process.env.RESULT_FILE || output('halo-browser-quality.json'),
    JSON.stringify(out, null, 2)
  )
  server.close()
  if (out.some((r) => r.blocked || r.errors?.length || r.failed?.length || r.mathErrors))
    process.exitCode = 1
})().catch((e) => {
  console.error(e)
  server.close()
  process.exitCode = 1
})
