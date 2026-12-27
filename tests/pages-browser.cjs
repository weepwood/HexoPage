// Exercise relative fonts, formula extensions and images after assembling all snapshots.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { playwright, siteServer, prefix } = require('./browser-helpers.cjs')
const directory = process.argv[2] || '_pages'
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'versions.json'), 'utf8'))
const server = siteServer(directory)
const article = '2021/07/12/ComputerComposition/C_存储系统/'

async function check(browser, origin, folder) {
  const relative = folder + article
  const html = fs.readFileSync(path.join(directory, relative, 'index.html'), 'utf8')
  if (!html.includes('/vendor/fontawesome/')) return // Original v1 and the separate minimal theme
  const page = await browser.newPage()
  try {
    const failures = []
    const local = (request) => request.url().startsWith(origin + prefix)
    await page.route('**/*', (route) => (local(route.request()) ? route.continue() : route.abort()))
    page.on('response', (response) => {
      if (local(response) && response.status() >= 400) failures.push(response.url())
    })
    const response = await page.goto(origin + prefix + relative, { waitUntil: 'load' })
    assert.equal(response.status(), 200)
    const font = await page.evaluate(async () => {
      const fonts = await document.fonts.load('900 16px "Font Awesome 5 Free"', '\uf015')
      return fonts[0]?.status
    })
    assert.equal(font, 'loaded', relative)
    let formulas = null
    if (html.includes('/vendor/mathjax/')) {
      await page.waitForFunction(() => !!window.MathJax?.startup?.document, undefined, {
        timeout: 12000,
      })
      await page.evaluate(() => MathJax.startup.promise)
      formulas = await page.locator('mjx-container').count()
      assert.equal(formulas, 4, relative)
      assert.equal(await page.locator('mjx-merror').count(), 0, relative)
    }
    let image = null
    const picture = page.locator('img[src*="/images/archive/"]').first()
    if (await picture.count()) {
      image = await picture.evaluate(async (img) => {
        img.loading = 'eager'
        await img.decode()
        return img.naturalWidth
      })
      assert.ok(image > 0, relative)
    }
    assert.deepEqual(failures, [], relative)
    return {
      engine: browser.browserType().name(),
      folder: folder || '/',
      font,
      formulas,
      image,
      failures,
    }
  } finally {
    await page.close()
  }
}

async function main() {
  const results = []
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  try {
    for (const engine of [playwright.chromium, playwright.webkit]) {
      const browser = await engine.launch({
        headless: true,
        ...(engine === playwright.chromium && process.env.CHROMIUM_EXECUTABLE
          ? { executablePath: process.env.CHROMIUM_EXECUTABLE }
          : {}),
      })
      try {
        for (const folder of [
          '',
          ...Object.keys(manifest.versions).map((tag) => 'versions/' + tag + '/'),
        ]) {
          const result = await check(browser, origin, folder)
          if (result) {
            results.push(result)
            console.log(JSON.stringify(result))
          }
        }
      } finally {
        await browser.close()
      }
    }
    assert.ok(
      results.some((row) => row.formulas === 4 && row.image),
      'No optimized snapshot tested'
    )
    if (process.env.RESULT_FILE)
      fs.writeFileSync(process.env.RESULT_FILE, JSON.stringify(results, null, 2))
  } finally {
    server.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
