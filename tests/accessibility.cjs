// Sample common layouts with axe-core. An automated scan cannot certify accessibility.
'use strict'

const {
  playwright: { chromium },
  output,
  siteServer,
  prefix,
  setTheme,
} = require('./browser-helpers.cjs')
const fs = require('node:fs')
const path = require('node:path')
const target = process.argv[2] || 'public'
const server = /^https?:\/\//.test(target) ? null : siteServer(target)
const routes = [
  '',
  'archives/',
  'page/categories/',
  'page/tags/',
  '404.html',
  '2021/04/24/Blog/文本样式测试/',
  '2021/07/12/ComputerComposition/C_存储系统/',
]

async function main() {
  if (server) await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = server ? 'http://127.0.0.1:' + server.address().port + prefix : target
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_EXECUTABLE,
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    })
    if (server) {
      await page.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()))
    }
    const all = []
    for (const route of routes) {
      const response = await page.goto(new URL(route, base).href, { waitUntil: 'load' })
      if (!response.ok()) throw Error('Missing page ' + route)
      await page.addScriptTag({
        path: path.resolve(__dirname, '../butterfly-optimized/node_modules/axe-core/axe.min.js'),
      })
      for (const theme of ['light', 'dark']) {
        await setTheme(page, theme)
        await page.evaluate(() => document.fonts.ready)
        const report = await page.evaluate(async () => {
          const r = await axe.run({
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
          })
          return {
            passes: r.passes.length,
            violations: r.violations.map((v) => ({
              id: v.id,
              impact: v.impact,
              count: v.nodes.length,
              examples: v.nodes.slice(0, 3).map((n) => ({ target: n.target, reason: n.failureSummary })),
            })),
            incomplete: r.incomplete.map((v) => v.id),
          }
        })
        all.push({ route, theme, ...report })
        console.log(JSON.stringify(all.at(-1)))
      }
    }
    fs.writeFileSync(
      process.env.RESULT_FILE || output('halo-axe-results.json'),
      JSON.stringify(all, null, 2)
    )
    if (all.some((row) => row.violations.length)) process.exitCode = 1
  } finally {
    await browser.close()
  }
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => server?.close())
