'use strict'

const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const playwright = require(
  process.env.PLAYWRIGHT_MODULE || '../butterfly-optimized/node_modules/playwright'
)
const prefix = '/HexoPage/'
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
}

function output(name) {
  const dir = process.env.SCREENSHOT_DIR || os.tmpdir()
  fs.mkdirSync(dir, { recursive: true })
  return path.join(dir, name)
}

function siteServer(directory = process.argv[2] || 'public', root = prefix) {
  const dir = path.resolve(directory)
  return http.createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      if (!url.pathname.startsWith(root)) throw Error('Wrong site prefix')
      let file = path.resolve(dir, decodeURIComponent(url.pathname.slice(root.length)))
      if (file !== dir && !file.startsWith(dir + path.sep)) throw Error('Outside preview')
      if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html')
      if (!fs.statSync(file).isFile()) throw Error('Missing file')
      res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream')
      fs.createReadStream(file)
        .on('error', () => res.destroy())
        .pipe(res)
    } catch {
      res.writeHead(404).end('Not found')
    }
  })
}

async function setTheme(page, theme) {
  await page.evaluate(async (theme) => {
    document.documentElement.dataset.theme = theme
    // Do not sample an intermediate color or wait for the looping banner.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await Promise.allSettled(
      document
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map((animation) => animation.finished)
    )
  }, theme)
}

module.exports = { playwright, output, siteServer, prefix, setTheme }
