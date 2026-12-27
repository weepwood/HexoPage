// Verify the final colors and the geometry during transitions, including on a busy CI runner.
'use strict'

const assert = require('node:assert/strict')
const {
  playwright: { chromium },
  output,
  siteServer,
  prefix,
} = require('./browser-helpers.cjs')
const server = siteServer()

function style(element) {
  const css = getComputedStyle(element)
  return { radius: css.borderRadius, padding: css.padding, bg: css.backgroundColor, color: css.color }
}

async function afterTransitions(locator) {
  await locator.evaluate(async (element) => {
    // getAnimations forces a style flush before reporting pending transitions.
    await Promise.allSettled(
      element
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map((animation) => animation.finished)
    )
  })
  return locator.evaluate(style)
}

async function main() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + server.address().port + prefix
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_EXECUTABLE,
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (r) => (r.request().url().startsWith(base) ? r.continue() : r.abort()))
    await page.goto(base, { waitUntil: 'load' })
    const nav = page.locator('#nav')
    assert.equal((await nav.evaluate(style)).bg, 'rgba(0, 0, 0, 0)')
    const link = nav.locator('.menus_item a.site-page').first()
    await link.hover()
    await afterTransitions(link)
    assert.equal(await link.evaluate((e) => getComputedStyle(e, '::after').content), 'none')

    const row = page.locator('.card-archives .card-archive-list-item a').first()
    const before = await row.evaluate(style)
    await row.hover()
    const during = await row.evaluate(style)
    const after = await afterTransitions(row)
    for (const state of [during, after]) {
      assert.equal(before.radius, state.radius)
      assert.equal(before.padding, state.padding)
    }
    assert.notEqual(before.bg, after.bg)

    const pagination = page.locator('#pagination a.page-number').first()
    await pagination.hover()
    assert.equal((await afterTransitions(pagination)).bg, 'rgb(237, 242, 250)')
    await pagination.click()
    await page.waitForLoadState('domcontentloaded')
    assert.match(page.url(), /\/page\/\d+/)
    const focus = await page.locator('#content-inner').evaluate((element) => {
      element.focus()
      return {
        outline: getComputedStyle(element).outlineStyle,
        shadow: getComputedStyle(element).boxShadow,
      }
    })
    assert.deepEqual(focus, { outline: 'none', shadow: 'none' })
    await pagination.focus()
    await page.keyboard.press('Tab')
    const keyboard = await page.evaluate(() => ({
      visible: document.activeElement.matches(':focus-visible'),
      outline: getComputedStyle(document.activeElement).outlineStyle,
    }))
    assert.deepEqual(keyboard, { visible: true, outline: 'solid' })

    await page.goto(base + 'archives/', { waitUntil: 'load' })
    assert.equal(await nav.evaluate((e) => getComputedStyle(e).backgroundImage), 'none')
    assert.equal((await afterTransitions(nav.locator('#search-button a'))).color, 'rgb(23, 36, 55)')
    await page.screenshot({ path: output('halo-v27-header.png') })
    await page.goto(base, { waitUntil: 'load' })
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark'
    })
    await afterTransitions(pagination)
    await pagination.hover()
    assert.equal((await afterTransitions(pagination)).bg, 'rgb(40, 51, 70)')
    assert.deepEqual(errors, [])
    console.log('Archive geometry, keyboard focus, header and light/dark pagination passed')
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
