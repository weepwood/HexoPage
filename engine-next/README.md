# Butterfly 的 Hexo 8 构建引擎

这里保存独立的 Hexo 8.1.2 依赖、锁文件、Markdown 渲染器和兼容性检查工具。根目录的 `npm run build` 和以后包含此引擎的固定版本使用同一个构建流程。既有 Pages 历史标签仍按各自锁文件构建。

在临时目录中，`butterfly-optimized/compat.py` 复制两个包文件和 `renderer.js`，将 Butterfly 的旧日志接口换成 `hexo.log`。正常预览会自动执行这些步骤。独立主题 `modern/` 也复用同一个 Markdown 渲染器，但仍使用自己的依赖清单。

## 渲染约定

- 直接使用 Markdown-it 及显式声明的插件。保留原配置中的行内 HTML、中文标点、脚注、标题编号与锚点规则。
- 使用 Markdown-it 公开的 `state.Token` 接口构建锚点。重名后缀只在当前文章内累加。
- Hexo 保护代码围栏后，在临时文本中兼容旧嵌套 Tabs、带撇号的 `psw` 标签和表格内代码的管道符。文章原文无需批量替换。
- `hexo-util` 的 HTML 解析依赖由 `overrides` 单独固定。升级时需要重新检查依赖树、渲染差异和浏览器行为。

## 对比方法

在仓库根目录执行 `npm run build`，再执行 `npm run compare`。对比命令校验 v2.8.1 的标签与提交，从该提交在临时目录重建旧版，再与 `public/` 对比。它会安装历史锁文件中的依赖，仅应在受信任的仓库中运行。

也可以自行准备相同站点前缀的两个构建目录，再执行以下命令。

```sh
python -X utf8 engine-next/compare.py OLD_PUBLIC NEW_PUBLIC
```

对比器读取双方的 `search.xml`，检测重复或空索引、路径、标题，以及 13 类正文差异。图片来源接受清单中能逐项核实的本地迁移和已登记的失效占位。图片位置与顺序仍需匹配。正文空白会折叠，页面的实际交互、布局、公式及搜索由独立浏览器测试覆盖。

[compatibility-baseline.json](compatibility-baseline.json) 记录早期候选方案的已知失败，用于追溯当时的阻塞项。当前结果和边界见 [Hexo 8 升级与验收](../docs/Hexo8-升级与验收.md)。
