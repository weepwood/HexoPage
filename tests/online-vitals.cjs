// Real-network lab sample; no throttling, fresh browser context. Not field CWV/CrUX.
const { chromium, devices } = require('./browser-helpers.cjs').playwright
const fs = require('node:fs'),
  path = require('node:path')
const base = process.argv[2] || 'https://weepwood.github.io/HexoPage/'
;(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}),
  })
  try {
    const rows = []
    for (const [label, options] of [
      ['desktop', { viewport: { width: 1440, height: 900 } }],
      ['mobile-emulated', devices['Pixel 7']],
    ]) {
      const context = await browser.newContext(options)
      const page = await context.newPage()
      await page.addInitScript({
        content:
          fs.readFileSync(
            path.resolve(
              __dirname,
              '../butterfly-optimized/node_modules/web-vitals/dist/web-vitals.iife.js'
            ),
            'utf8'
          ) +
          '\n;window.__haloVitals={};for(const name of ["onLCP","onCLS","onINP"])webVitals[name](m=>window.__haloVitals[m.name]={value:m.value,rating:m.rating},{reportAllChanges:true});',
      })
      const failed = []
      page.on('requestfailed', (r) => failed.push({ url: r.url(), error: r.failure()?.errorText }))
      const start = Date.now()
      await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 25000 })
      await page.waitForTimeout(2200)
      await page
        .locator('#search-button > .search')
        .click()
        .catch(() => page.keyboard.press('Control+k'))
      await page.waitForTimeout(600)
      await page.keyboard.press('Escape')
      await page.waitForTimeout(300)
      const data = await page.evaluate(() => ({
        vitals: window.__haloVitals,
        ttfb: performance.getEntriesByType('navigation')[0]?.responseStart,
        resources: performance.getEntriesByType('resource').length,
        transferBytes: performance.getEntriesByType('resource').reduce((n, r) => n + r.transferSize, 0),
      }))
      const row = { label, url: base, wallMs: Date.now() - start, ...data, failed: failed.slice(0, 20) }
      rows.push(row)
      console.log(JSON.stringify(row))
      await context.close()
    }
    fs.writeFileSync(
      process.env.RESULT_FILE || require('./browser-helpers.cjs').output('halo-online-vitals.json'),
      JSON.stringify({ date: new Date().toISOString(), runs: rows }, null, 2)
    )
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
