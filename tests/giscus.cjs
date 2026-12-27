// Real official client and provider error plus controlled iframe events (no OAuth or posting).
const { playwright, siteServer, prefix } = require('./browser-helpers.cjs')
const { chromium, devices } = playwright
const assert = require('node:assert/strict')
const server = siteServer()
;(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = 'http://127.0.0.1:' + server.address().port + prefix,
    url = base + '2021/04/24/Blog/文本样式测试/'
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}),
  })
  try {
    for (const mode of ['live', 'ready', 'blocked']) {
      const context = await browser.newContext(
        mode === 'ready' ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } }
      )
      const p = await context.newPage()
      const errors = [],
        requests = []
      p.on('pageerror', (e) => errors.push(e.message))
      p.on('request', (r) => {
        if (r.url().startsWith('https://giscus.app/')) requests.push(r.url())
      })
      await p.route('**/*', async (r) => {
        const u = r.request().url()
        if (u.startsWith(base)) return r.continue()
        if (!u.startsWith('https://giscus.app/')) return r.abort()
        if (mode === 'blocked') return r.abort()
        if (mode === 'ready' && u.includes('/widget?'))
          return r.fulfill({
            contentType: 'text/html',
            body: '<!doctype html><html><body><textarea aria-label="评论编辑器"></textarea><script>addEventListener("message",e=>{if(e.data?.giscus?.setConfig)document.body.dataset.theme=e.data.giscus.setConfig.theme});parent.postMessage({giscus:{resizeHeight:300}},"*");parent.postMessage({giscus:{error:"Discussion not found"}},"*")</script></body></html>',
          })
        return r.continue()
      })
      await p.goto(url, { waitUntil: 'domcontentloaded' })
      assert.equal(requests.length, 0)
      const section = p.locator('#halo-comments')
      const key = await section.getAttribute('data-key')
      await section.scrollIntoViewIfNeeded()
      const status = p.locator('.halo-giscus-status'),
        retry = p.locator('.halo-giscus-retry')
      if (mode === 'blocked') {
        await retry.waitFor({ state: 'visible', timeout: 20000 })
        assert.match(await status.innerText(), /暂时无法连接|超时/)
      } else {
        const frame = p.locator('iframe.giscus-frame')
        await frame.waitFor({ timeout: 20000 })
        const src = new URL(await frame.getAttribute('src'))
        assert.equal(src.hostname, 'giscus.app')
        assert.equal(src.searchParams.get('repo'), 'weepwood/HexoPage')
        assert.equal(src.searchParams.get('term'), key)
        assert.equal(src.searchParams.get('strict'), '1')
        assert.equal(src.searchParams.get('reactionsEnabled'), '0')
        assert.equal(src.searchParams.get('categoryId'), 'DIC_kwDOHUr8ms4DL8Gq')
        assert.equal(src.searchParams.get('lang'), null)
        assert.match(src.pathname, /zh-CN\/widget/)
        if (mode === 'ready') {
          await status.waitFor({ state: 'hidden', timeout: 15000 })
          await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
          await p
            .frameLocator('iframe.giscus-frame')
            .locator('body[data-theme="dark"]')
            .waitFor({ timeout: 5000 })
          assert.equal(await p.frameLocator('iframe.giscus-frame').locator('textarea').count(), 1)
          assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 412)
        } else {
          await p.waitForFunction(
            () =>
              document.querySelector('.halo-giscus-status').hidden ||
              !document.querySelector('.halo-giscus-retry').hidden,
            undefined,
            { timeout: 22000 }
          )
          console.log('LIVE STATUS', await status.textContent())
          if (await status.isVisible()) {
            assert.match(await status.innerText(), /授权|暂时|超时/)
          } else {
            const widget = await p.frameLocator('iframe.giscus-frame').locator('body').innerText()
            assert.match(widget, /GitHub|评论/)
          }
        }
      }
      assert.equal(await p.locator('.halo-legacy-comments').count(), 0)
      assert.equal(errors.length, 0)
      console.log(
        JSON.stringify({ mode, status: await status.textContent(), requests: requests.length, errors })
      )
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
