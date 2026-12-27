// Regression checks for conflicts between the historical Butterfly styles and our overrides.
const assert = require('node:assert/strict')
const { playwright, siteServer, prefix, setTheme } = require('./browser-helpers.cjs')
const server = siteServer()
const failures = []

async function checkLinksMenu(page, expect) {
  const trigger = page.locator('#nav [aria-controls="halo-nav-links"]')
  if (!(await trigger.isVisible())) {
    const toggle = page.locator('#toggle-menu a')
    const group = page.locator('#sidebar-menus .menus_item:has(.expand)')
    await toggle.click()
    await group.locator(':scope > a span').click()
    expect(await group.locator('.child').first().isVisible(), 'drawer label does not open links')
    await group.locator('.expand').click()
    expect(
      !(await group.locator('.child').first().isVisible()),
      'drawer arrow does not close links'
    )
    await group.locator(':scope > a').focus()
    await page.keyboard.press('Escape')
    await page.waitForSelector('#sidebar-menus[inert]', { state: 'attached' })
    expect(
      await toggle.evaluate((el) => el === document.activeElement),
      'drawer did not return focus'
    )
    return
  }
  const menu = page.locator('#halo-nav-links')
  const first = menu.locator('a').first()
  await trigger.focus()
  await page.keyboard.press('ArrowDown')
  expect(
    await first.evaluate((el) => el === document.activeElement),
    'first item did not receive focus'
  )
  await page.keyboard.press('ArrowDown')
  expect(
    await menu
      .locator('a')
      .nth(1)
      .evaluate((el) => el === document.activeElement),
    'second item did not receive focus'
  )
  await page.keyboard.press('Escape')
  expect(
    await trigger.evaluate((el) => el === document.activeElement),
    'dropdown did not return focus'
  )
  for (const theme of ['light', 'dark']) {
    await page.mouse.move(0, 0)
    await setTheme(page, theme)
    await trigger.hover()
    await first.locator('span').hover({ timeout: 3000 })
    await setTheme(page, theme)
    const checks = await first.evaluate((a) => {
      const style = getComputedStyle(a)
      const panel = a.closest('ul')
      const rect = panel.getBoundingClientRect()
      const anchor = panel.previousElementSibling.getBoundingClientRect()
      const label = a.querySelector('span')
      const row = a.getBoundingClientRect()
      const text = label.getBoundingClientRect()
      const color = (token) => {
        const el = document.createElement('span')
        el.style.color = 'var(--halo-' + token + ')'
        document.body.append(el)
        const value = getComputedStyle(el).color
        el.remove()
        return value
      }
      return {
        centered: Math.abs(anchor.left + anchor.right - rect.left - rect.right) < 2,
        aligned: Math.abs(row.top + row.bottom - text.top - text.bottom) < 3,
        theme:
          style.backgroundColor === color('hover') &&
          style.color === color('link') &&
          getComputedStyle(label).color === style.color &&
          getComputedStyle(a.querySelector('i')).color === style.color,
      }
    })
    for (const [key, ok] of Object.entries(checks)) expect(ok, theme + ' dropdown ' + key)
    await page.keyboard.press('Escape')
    expect(!(await menu.isVisible()), 'Escape should dismiss while the pointer remains inside')
  }
  await setTheme(page, 'light')
}

async function checkOutline(page, expect, width) {
  const card = page.locator('#card-toc[data-halo-toc]')
  const progress = card.locator('.halo-toc-progress')
  await progress.filter({ hasText: '0%' }).waitFor({ state: 'attached' })
  await page.evaluate(() => {
    const article = document.querySelector('#article-container')
    scrollTo(0, article.getBoundingClientRect().top + article.offsetHeight / 2)
  })
  if (width <= 900) await page.locator('#mobile-toc-button').click({ timeout: 6000 })
  await card.locator('.toc-link.active').waitFor({ timeout: 6000 })
  const state = await card.evaluate((el) => {
    const active = getComputedStyle(el.querySelector('.toc-link.active'))
    const panel = el.getBoundingClientRect()
    const button = document.querySelector('#mobile-toc-button')?.getBoundingClientRect()
    return {
      clear: !button?.width || panel.right <= button.left,
      plain:
        active.boxShadow === 'none' &&
        active.borderLeftWidth === '0px' &&
        [...el.querySelectorAll('.toc-child')].every(
          (child) => getComputedStyle(child).borderLeftWidth === '0px'
        ),
      percentage: el.querySelector('.halo-toc-progress').textContent,
      track: !!el.querySelector('.halo-toc-track'),
    }
  })
  expect(state.clear, 'floating toolbar overlaps outline')
  expect(state.plain && !state.track, 'unexpected outline connector or progress bar')
  expect(
    /^[1-9]\d?%$/.test(state.percentage) && (await progress.isVisible()),
    'missing or stale percentage'
  )
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  await progress.filter({ hasText: '100%' }).waitFor({ state: 'attached', timeout: 5000 })
}

async function check(page, base, engine, width, height) {
  const tag = engine + ' ' + width + '×' + height
  const expect = (ok, message) => {
    if (!ok) failures.push(tag + ' ' + message)
  }
  const goto = async (route) => {
    await page.goto(base + route, { waitUntil: 'load' })
    await page.evaluate(() => document.fonts.ready)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
      ),
      route + ' page overflow'
    )
  }
  await goto('archives/')
  const archive = await page.evaluate(() => {
    const rect = (s) => document.querySelector(s).getBoundingClientRect()
    const title = rect('#site-title')
    return {
      titleBelowNav:
        title.top >= rect('#nav').bottom - 1 && title.bottom <= rect('#page-header').bottom,
      titleWidth: rect('.article-sort-item-title').width,
      dates: [...document.querySelectorAll('.article-sort-item-time')].every(
        (e) =>
          e.offsetHeight < parseFloat(getComputedStyle(e).lineHeight) * 1.5 &&
          e.scrollWidth <= e.clientWidth + 1
      ),
    }
  })
  expect(archive.titleBelowNav, 'collection title intersects navigation')
  expect(archive.titleWidth >= 130 && archive.dates, 'archive title/date too narrow')
  await checkLinksMenu(page, expect)
  await goto('page/link/')
  expect(
    (await page.locator('.halo-reading-tools').count()) === 0,
    'reading estimate on a non-article page'
  )
  const friends = await page.locator('.flink-list-item').evaluateAll((items) =>
    items.map((item) => {
      const link = item.querySelector('a')
      return [item.clientWidth - link.offsetWidth, item.clientHeight - link.offsetHeight]
    })
  )
  expect(
    friends.length > 0 && friends.every(([x, y]) => Math.abs(x) <= 1 && Math.abs(y) <= 1),
    'friend link is smaller than its card'
  )
  await goto('2021/04/24/Blog/文本样式测试/')
  const reading = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector('#article-container'))
    return {
      size: parseFloat(style.fontSize),
      leading: parseFloat(style.lineHeight) / parseFloat(style.fontSize),
    }
  })
  expect(
    reading.size === (width <= 768 ? 15 : 16) &&
      Math.abs(reading.leading - (width <= 768 ? 1.85 : 1.9)) < 0.01,
    'reading breakpoint'
  )
  await checkOutline(page, expect, width)
  await goto('2020/06/26/WebFrontEnd/Vite/')
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  await page
    .locator('.halo-toc-progress')
    .filter({ hasText: '100%' })
    .waitFor({ state: 'attached', timeout: 5000 })
  await goto('page/7/')
  const cards = await page.evaluate(() =>
    [...document.querySelectorAll('.recent-post-item')].map((e) => {
      const info = e.querySelector('.recent-post-info')
      const image = e.querySelector('.post_cover')
      const summary = e.querySelector('.content')
      return {
        height: e.offsetHeight,
        width: e.clientWidth,
        image: image?.offsetHeight,
        clipped: info.clientHeight + 1 < info.scrollHeight,
        size: summary && getComputedStyle(summary).fontSize,
      }
    })
  )
  expect(
    cards.length > 1 && cards.every((c) => !c.clipped && (!c.size || c.size === '14px')),
    'card content styles'
  )
  if (width > 768)
    expect(
      Math.max(...cards.map((c) => c.height)) - Math.min(...cards.map((c) => c.height)) <= 36,
      'inconsistent desktop card heights'
    )
  else
    expect(
      cards.every((c) => !c.image || Math.abs(c.image - Math.min(230, (c.width * 9) / 16)) < 2),
      'unstable mobile cover ratio'
    )
  for (const theme of ['light', 'dark']) {
    await setTheme(page, theme)
    await page.keyboard.press('Control+k')
    const input = page.locator('#local-search-input input')
    await input.fill('')
    await input.fill('Java')
    await page
      .locator('.halo-search-status')
      .filter({ hasText: '全文结果' })
      .waitFor({ timeout: 10000 })
    await page.locator('.search-result-title').first().waitFor({ timeout: 10000 })
    await page.locator('.search-result-title').last().focus()
    // WebKit can apply the native focus scroll on a later frame.
    await page.waitForFunction(
      () => {
        const list = document.querySelector('.search-result-list').getBoundingClientRect()
        const link = document.activeElement.getBoundingClientRect()
        return link.top >= list.top - 1 && link.bottom <= list.bottom + 1
      },
      undefined,
      { timeout: 3000 }
    )
    const dialog = await page.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect()
      const box = rect('.search-dialog'),
        list = rect('.search-result-list'),
        last = document.activeElement.getBoundingClientRect()
      const target = rect('.search-close-button')
      return {
        geometry: [
          box.top,
          box.bottom,
          box.left,
          box.right,
          document.documentElement.clientWidth,
          list.bottom,
          last.top,
          last.bottom,
        ],
        contained:
          box.top >= 0 &&
          box.bottom <= innerHeight + 1 &&
          Math.abs(document.documentElement.clientWidth - box.left - box.right) < 3 &&
          list.bottom <= box.bottom + 1 &&
          last.bottom <= box.bottom + 1 &&
          last.top >= list.top - 1,
        close: target.width >= 32 && target.height >= 32,
        input: rect('#local-search-input input').top >= box.top,
      }
    })
    expect(
      dialog.contained && dialog.input,
      theme + ' search results escape panel ' + dialog.geometry.join(',')
    )
    expect(dialog.close, theme + ' small close target')
    await page.keyboard.press('Escape')
  }
  await goto('page/14/#content-inner')
  expect((await page.locator('#pagination .current').innerText()) === '14', 'last page navigation')
  const firstRow = await page.evaluate(() => {
    const nav = document.querySelector('#nav').getBoundingClientRect()
    const card = document.querySelector('.recent-post-item').getBoundingClientRect()
    return nav.top >= -1 && card.top >= nav.bottom - 1 && card.top < innerHeight
  })
  expect(firstRow, 'hash navigation hides the menu or the first article')
}

async function main() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + server.address().port + prefix
  for (const engine of [playwright.chromium, playwright.webkit]) {
    const browser = await engine.launch({
      headless: true,
      ...(engine === playwright.chromium && process.env.CHROMIUM_EXECUTABLE
        ? { executablePath: process.env.CHROMIUM_EXECUTABLE }
        : {}),
    })
    try {
      for (const [width, height] of [
        [320, 568],
        [390, 800],
        [768, 720],
        [820, 390],
        [1440, 900],
      ]) {
        const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' })
        await page.route('**/*', (r) =>
          r.request().url().startsWith(base) ? r.continue() : r.abort()
        )
        // Stable JSON fallback keeps the list unchanged as keyboard focus moves.
        await page.route('**/pagefind/**', (r) => r.abort())
        await check(page, base, engine.name(), width, height)
        await page.close()
        console.log(engine.name(), width, height)
      }
    } finally {
      await browser.close()
    }
  }
  assert.deepEqual(failures, [])
}
main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => server.close())
