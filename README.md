# HALO · HexoPage

[已发布博客](https://weepwood.github.io/HexoPage/) · [历史版本](https://weepwood.github.io/HexoPage/versions/) · [设计规范](DESIGN.md) · [升级与验收](docs/Hexo8-升级与验收.md)

当前工作树使用 Hexo 8.1.2 渲染原 Butterfly 主题。线上版本由 [Pages 版本清单](.github/pages/pages-versions.json) 单独控制。修改工作树、运行本地命令和创建本地提交均不会发布网站。

## 本地预览

建议使用 Node.js 24、随附的 npm、Python 3.12 以上版本和 Git。确保 `node`、`npm`、`python`、`git` 在 PATH 中可用。首次构建需要访问 npm 官方仓库。

```sh
npm run dev
```

打开 [http://127.0.0.1:4000/HexoPage/](http://127.0.0.1:4000/HexoPage/)。命令先生成站点，再启动本机静态服务器。按 Ctrl+C 停止。Windows PowerShell 如果拦截 `npm.ps1`，可直接使用 `npm.cmd`。

- `npm run build` 重新生成 `public/`。修改内容后，在另一个终端重新执行即可。只有构建成功后才替换已有预览。
- `npm run server -- --port 4100` 用指定端口打开已构建的预览。
- `npm run clean` 清理带有本项目预览标记的 `public/`。如果旧版 Hexo 已生成同名目录，请先将旧目录另存。
- `npm run check:modern` 在临时目录验证独立的 V2.0 极简主题，保留当前预览。

根目录仅保留命令入口。构建器把源码、主题和配置复制到临时目录，并按锁文件执行 `npm ci --ignore-scripts`。无需全局安装 Hexo，也无需在根目录安装站点依赖。请勿直接运行原配置里的部署命令。

## 验证

完整验证需要包含 Git 标签的克隆。只有源码压缩包时，可做本地预览和静态检查。

```sh
npm test
npm run build
npm run check
npm run audit
npm run compare
```

| 命令 | 检查内容 |
| --- | --- |
| `npm test` | 快照、预览保护、HTTP 跳转、图片共享及文章对比器 |
| `npm run check` | 文章链接、评论键、编辑入口、规范地址、搜索和订阅等 |
| `npm run audit` | 依次核对 `engine-next/`、`butterfly-optimized/`、`modern/` 的锁文件 |
| `npm run compare` | 从 v2.8.1 标签独立重建旧站，和 `public/` 逐篇对比。旧依赖会打印历史告警。新增或编辑文章也会触发差异 |

浏览器验收另需安装测试工具和浏览器。Chromium 与 WebKit 的本地测试默认屏蔽外部请求。

```sh
npm ci --prefix butterfly-optimized --ignore-scripts
node butterfly-optimized/node_modules/playwright/cli.js install --only-shell chromium webkit
npm run test:browser
npm run test:accessibility
```

修改 [样式模块](butterfly-optimized/styles/) 后先执行 `npm run build`。可用 `npm run test:responsive` 单独检查归档、文章、分页卡片和搜索弹窗，覆盖 Chromium 与 WebKit 的五种窗口尺寸。这组测试已包含在 `npm run test:browser` 中。布局规则见 [DESIGN.md](DESIGN.md)。

如需验证实际字体和 Giscus 服务，可以运行 `node tests/design.cjs public` 和 `node tests/giscus.cjs public`。测试不会登录或发评论。可用 `CHROMIUM_EXECUTABLE` 指定已有浏览器，用 `SCREENSHOT_DIR` 指定截图目录。

## 维护与发布

- 文章位于 `source/_posts/`。保留原始 `themes/butterfly/`。兼容处理和样式模块放在 `butterfly-optimized/`，Hexo 与 Markdown 渲染器放在 [engine-next/](engine-next/README.md)。
- 本地构建不抓取图片。原图映射见 [images.json](butterfly-optimized/assets/images.json)。需要补图时，核实原图后将文件归档并更新对应映射，再运行构建、静态检查和文章对比。
- 发布时，先提交并验证代码，再创建不可变标签。**在后续单独的提交中**把标签和完整提交 SHA 写入清单，同时更新 `latest`。所有旧版本仍须保留。工作流只向 GitHub Pages 发布清单选中的快照，禁止移动历史标签。

### 完整站点与容量

按清单重建整个 `_pages/` 会覆盖该目录。已验证的固定快照缓存在 `.pages-cache/`。首次运行要为多份快照预留磁盘空间和联网安装时间。最后一条命令需要上面的浏览器测试环境。

```sh
python -X utf8 .github/pages/build-pages.py
npm run check:pages -- --max-bytes 1000000000
npm run test:pages
```

构建默认保留各版本独立资源。若可能超过 [GitHub Pages 的 1 GB 限制](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)，先评估下列选项，再按上面的顺序验证。两个选项都只影响本次输出，可同时使用。

| 构建参数 | 手动运行工作流 | 推送到 main 时读取的仓库变量 | 影响 |
| --- | --- | --- | --- |
| `--share-vendor` | `share_vendor` | `HEXOPAGE_SHARE_VENDOR` | 优先考虑。整套文件名与内容一致才复用第三方库，保留归档图片直链。部分旧库文件路径失效 |
| `--share-images` | `share_images` | `HEXOPAGE_SHARE_IMAGES` | 复用完全相同的归档图。已更新站内引用，部分历史图片直链失效 |

手动选项只对当次生效。推送构建须将对应变量设为 `true` 才会启用。重新执行不带参数的完整构建即可恢复独立资源，上传前仍须满足体积预算。详见[容量实测与发布建议](docs/Hexo8-升级与验收.md#完整站点容量)。
