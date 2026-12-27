"""Compatibility repairs in the isolated Butterfly build, never in old tags."""
from pathlib import Path
import shutil,re


def repair_fragments(posts):
    """Repair known dead links in the build copy before Hexo generates feeds."""
    # Delimit the examples explicitly so linkify does not consume the Chinese prose.
    examples = {
        'Python/Django.md': ('访问http://127.0.0.1:8000/polls/而不是http://127.0.0.1:8000',
                             '访问<http://127.0.0.1:8000/polls/>而不是<http://127.0.0.1:8000>'),
        'Java/JavaEE-01-Tomcat.md': ('访问http://localhost:8080/可以看到Tomcat',
                                     '访问<http://localhost:8080/>可以看到Tomcat'),
    }
    for path, (old, new) in examples.items():
        post = posts / path
        if post.is_file():
            text = post.read_text(encoding='utf-8')
            if old in text:
                post.write_text(text.replace(old, new), encoding='utf-8')

    css = posts / 'WebFrontEnd/CSS学习笔记.md'
    if css.is_file():
        text = css.read_text(encoding='utf-8')
        if '](#flex-direction属性)' in text:
            css.write_text(text.replace('](#flex-direction属性)', '](#flex-direction-属性)'), encoding='utf-8')

    # The published source contains only four references. Keep numbers 5
    # and 6 visible, without sending readers to nonexistent destinations.
    article = posts / 'Biology/千种植物转录组计划.md'
    if article.is_file():
        text = article.read_text(encoding='utf-8')
        visible = re.sub(r'<!--.*?-->', '', text, flags=re.S)
        for number in (5, 6):
            if not re.search(fr'''id=["']ref-CR{number}["']''', visible):
                text = text.replace(f'[{number}](#ref-CR{number})',
                                    f'<span title="原文未列出这条参考文献">{number}</span>')
        article.write_text(text, encoding='utf-8')


def prepare(work):
    theme=work/'themes/butterfly'; opt=work/'butterfly-optimized'
    repair_fragments(work / 'source/_posts')
    # Install the dedicated engine only in the disposable build tree.
    engine = work / 'engine-next'
    for name in ('package.json', 'package-lock.json'):
        shutil.copy2(engine / name, work / name)
    (work / 'scripts').mkdir(exist_ok=True)
    shutil.copy2(engine / 'renderer.js', work / 'scripts/renderer.js')
    for name in ('init.js', 'welcome.js'):
        event = theme / 'scripts/events' / name
        source = event.read_text(encoding='utf-8')
        if source.count("require('hexo-log')()") != 1:
            raise RuntimeError(f'Unexpected Butterfly logger in {name}')
        event.write_text(source.replace("require('hexo-log')()", 'hexo.log'), encoding='utf-8')
    # The collection index pages live under page/, individual archives do not.
    for name in ('widget/card_author.pug', 'sidebar.pug'):
        template = theme / 'layout/includes' / name
        source = template.read_text(encoding='utf-8')
        for key, path in [('tag_dir', 'tags'), ('category_dir', 'categories')]:
            source = source.replace(f'url_for(config.{key})', f"url_for('/page/{path}')")
        template.write_text(source, encoding='utf-8')
    # Tabs can repeat a heading or a previous tab group name. Keep captions
    # intact but scope controls and panels to their own group within a post.
    tabs = theme / 'scripts/tag/tabs.js'
    source = tabs.read_text(encoding='utf-8')
    source = source.replace('function postTabs (args, content) {', '''const tabGroups = new WeakMap()
function postTabs (args, content) {
  const sequence = (tabGroups.get(this) || 0) + 1
  tabGroups.set(this, sequence)
  const groupId = 'halo-tabs-' + sequence''')
    source = source.replace("(tabName + ' ' + tabId).toLowerCase().split(' ').join('-')",
                            "groupId + '-' + tabId")
    source = source.replace("tabName.toLowerCase().split(' ').join('-')", 'groupId')
    tabs.write_text(source, encoding='utf-8')
    preconnect = theme / 'layout/includes/head/preconnect.pug'
    source = preconnect.read_text(encoding='utf-8')
    preconnect.write_text(source.replace('link(rel="preconnect" href="//cdn.jsdelivr.net")', ''),
                          encoding='utf-8')
    p=theme/'_config.yml';s=p.read_text()
    s=re.sub(r'(?m)^  mathjax: https?://[^\n]+','  mathjax: /vendor/mathjax/tex-mml-chtml.js',s)
    # Use Butterfly's existing local artwork. Unknown URLs need root-relative
    # recovery links, even when the request itself contains nested directories.
    s = re.sub(r'(?m)^error_404:\n(?:  [^\n]*\n){3}',
               'error_404:\n  enable: true\n  subtitle: 没有找到这个页面\n  background: /img/404.jpg\n', s)
    p.write_text(s)
    error = theme / 'layout/404.pug'
    # Hexo indexes layouts by stem. A sibling 404.css could shadow the 404.pug template.
    shutil.copy2(opt / 'styles/standalone/404.css', theme / 'layout/includes/halo-error.css')
    source = error.read_text(encoding='utf-8')
    source = source.replace('    include includes/head.pug',
                            '    include includes/head.pug\n    style\n      include includes/halo-error.css\n    meta(name="robots" content="noindex,follow")')
    source = source.replace('    #error-wrap', '    main#error-wrap')
    source = source[:source.index('          a.button--animated')] + """          nav(aria-label="查找页面")
            a(href=config.root) 返回首页
            a(href=url_for('/archives/')) 浏览归档
"""
    error.write_text(source, encoding='utf-8')
    head = theme / 'layout/includes/head.pug'
    source = head.read_text(encoding='utf-8')
    # urlNoIndex() removes the .html suffix even from real files.
    head.write_text(source.replace('href=urlNoIndex()',
                                   '''href=(is_current('/404.html', [strict]) ? config.url + '/404.html' : urlNoIndex())'''),
                    encoding='utf-8')
    p=theme/'layout/includes/third-party/math/mathjax.pug';s=p.read_text()
    s=s.replace("mjx-container:not([display=\\'true\\']","mjx-container:not([display=\\'true\\'])")
    s=s.replace("script.src = '!{theme.CDN.mathjax}'","script.src = '!{url_for(theme.CDN.mathjax)}'")
    p.write_text(s)
    # Legacy demo inputs have no associated label. Preserve the visible text and label from the source.
    p=theme/'scripts/tag/checkbox.js';s=p.read_text()
    s=s.replace("'use strict';","'use strict';\nconst { escapeHTML } = require('hexo-util')")
    s=s.replace('<input type="checkbox"','<input aria-label="${escapeHTML(text)}" type="checkbox"').replace('<input type="radio"','<input aria-label="${escapeHTML(text)}" type="radio"')
    p.write_text(s)
    # Preserve formula source, use safe overflow instead of legacy line-height compression.
    p=work/'source/css/butterfly.css';s=p.read_text()
    s=re.sub(r'mjx-container\[jax="CHTML"\]\s*\{\s*line-height:\s*0\.5\s*!important;?\s*\}', '',s)
    p.write_text(s)
    src=opt/'node_modules/mathjax/es5';dest=work/'source/vendor/mathjax'
    dest.mkdir(parents=True,exist_ok=True)
    shutil.copy2(src/'tex-mml-chtml.js',dest/'tex-mml-chtml.js')
    for rel in ('input/tex/extensions','output/chtml/fonts/woff-v2','a11y','sre'):
        shutil.copytree(src/rel,dest/rel,dirs_exist_ok=True)
    for f in (opt/'node_modules/mathjax').glob('LICENSE*'):shutil.copy2(f,dest/f.name)
