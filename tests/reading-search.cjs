// End-to-end checks for real Chinese Pagefind results and the offline fallback.
'use strict'

const assert = require('node:assert/strict')
const {
  playwright: { chromium, devices },
  siteServer,
  prefix,
} = require('./browser-helpers.cjs')
const root = process.argv[3] || prefix
const server = siteServer(process.argv[2], root)
const article = '2021/04/24/Blog/文本样式测试/'

async function exercise(browser, base, fallback) {
  const context = await browser.newContext(
    fallback
      ? { ...devices['Pixel 7'], reducedMotion: 'reduce' }
      : { viewport: { width: 1440, height: 900 } }
  )
  try {
    const page = await context.newPage()
    const failures = []
    const requested = []
    page.on('pageerror', (e) => failures.push(e.message))
    page.on('response', (r) => {
      if (r.url().startsWith(base) && r.status() >= 400) failures.push(r.url())
    })
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (!url.startsWith(base)) return route.abort()
      const name = url.slice(base.length)
      requested.push(name)
      if (fallback && name.startsWith('pagefind/')) return route.abort()
      return route.continue()
    })

    await page.goto(base, { waitUntil: 'load' })
    const isIndex = (file) => /^(pagefind\/|search[\-.])/.test(file)
    assert.equal(requested.some(isIndex), false, 'Homepage eagerly requested a search index')
    const trigger = page.locator('#search-button .search')
    await trigger.focus()
    await page.keyboard.press('Control+k')
    const input = page.locator('#local-search-input input')
    await input.fill('Docker')
    await input.fill('文本样式测试')
    await page.locator('.halo-search-status').filter({ hasText: '全文结果' }).waitFor({ timeout: 12000 })
    const titles = page.locator('#local-search-results a.search-result-title')
    const result = titles.filter({ hasText: '文本样式测试' }).first()
    await result.waitFor({ timeout: 4000 })
    const href = new URL(await result.getAttribute('href'), base)
    assert.equal(decodeURI(href.pathname), root + article)
    assert.equal(requested.includes('search-full.json'), fallback)
    assert.equal(requested.includes('search.xml'), false)
    assert.equal(
      requested.some((name) => name.startsWith('pagefind/')),
      true
    )
    await input.press('ArrowDown')
    assert.ok(await titles.first().evaluate((e) => e === document.activeElement))
    await page.keyboard.press('Escape')
    assert.equal(await input.isVisible(), false)
    assert.ok(await trigger.evaluate((e) => e === document.activeElement))

    if (!fallback) {
      // Check every fragment. A valid page count alone cannot catch a
      // selector that silently excludes H1 and loses all result titles.
      const errors = await page.evaluate(async (root) => {
        const engine = await import(root + 'pagefind/pagefind.js')
        const meta = await (await fetch(root + 'search-meta.json')).json()
        const articles = new Map(meta.map((row) => [decodeURI(row.url), row.title]))
        const { results } = await engine.search(null)
        const errors = []
        for (let i = 0; i < results.length; i += 8) {
          const rows = await Promise.all(results.slice(i, i + 8).map((r) => r.data()))
          for (const row of rows) {
            const key = decodeURI(row.url)
            if (!row.meta.title || row.meta.title !== articles.get(key)) errors.push(key)
            articles.delete(key)
          }
        }
        return [...errors, ...articles.keys()]
      }, root)
      assert.deepEqual(errors, [])
    }

    await page.goto(href.href, { waitUntil: 'load' })
    await page.locator('#card-toc[data-halo-toc]').waitFor({ state: 'attached' })
    assert.equal(
      await page.locator('#halo-comments').getAttribute('data-key'),
      'halo-comment-db72e7441aaa8020410e'
    )
    const current = page.locator('.toc-link[aria-current="location"]')
    const navigate = async (id) => {
      if (fallback) {
        await page.evaluate(() => scrollBy(0, 450))
        await page.locator('#mobile-toc-button').click({ timeout: 6000 })
      }
      const link = page.locator('.toc-link').filter({ hasText: id }).first()
      await link.click({ timeout: 6000 })
      await page.waitForFunction(
        (id) => {
          const heading = document.getElementById(id)
          return (
            decodeURIComponent(location.hash.slice(1)) === id &&
            Math.abs(
              heading.getBoundingClientRect().top -
                Math.max(72, document.querySelector('#nav').offsetHeight + 18)
            ) < 3
          )
        },
        id,
        { timeout: 6000 }
      )
      assert.ok((await current.textContent()).includes(id))
      if (fallback)
        assert.equal(await page.locator('#mobile-toc-button').getAttribute('aria-expanded'), 'false')
    }
    await navigate('折叠框')
    await navigate('复选列表')
    await page.goBack()
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#折叠框')
    await page.goForward()
    await page.waitForFunction(() => decodeURIComponent(location.hash) === '#复选列表')
    assert.deepEqual(failures, [])
    console.log(
      JSON.stringify({
        root,
        engine: fallback ? 'JSON' : 'Pagefind',
        result: decodeURI(href.pathname),
        indexRequests: requested.filter(isIndex).length,
        toc: 'ok',
        failures,
      })
    )
  } finally {
    await context.close()
  }
}

async function main() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_EXECUTABLE,
  })
  try {
    const base = 'http://127.0.0.1:' + server.address().port + root
    for (const fallback of [false, true]) await exercise(browser, base, fallback)
  } finally {
    await browser.close()
  }
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => server.close())
