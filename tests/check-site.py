"""Check a complete, optimized Butterfly site, including the versioned URL prefix."""
import argparse
import json
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []
        self.category_links = []
        self.canonical = []
        self.images = []
        self.comments = []
        self.edit = []
        self.ids = set()
        self.fragments = set()
        self.panels = set()
        self.duplicates = set()
        self.targets = set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get('class', '').split()
        if 'post-edit-link' in classes:
            self.edit.append(attrs.get('href', ''))
        if 'id' in attrs:
            key = attrs['id']
            if key in self.ids:
                self.duplicates.add(key)
            self.ids.add(key)
            if 'tab-item-content' in classes:
                self.panels.add(key)
        if tag == 'a':
            href = attrs.get('href') or ''
            if 'category-list-link' in classes:
                self.category_links.append(href)
            if href.startswith('#') and len(href) > 1:
                self.fragments.add(unquote(href[1:]))
        if tag == 'button' and 'data-href' in attrs:
            self.targets.add(attrs['data-href'].lstrip('#'))
        if tag == 'link' and attrs.get('rel') == 'canonical':
            self.canonical.append(attrs['href'])
        if tag == 'img':
            self.images.append(attrs.get('src', ''))
        if attrs.get('id') == 'halo-comments':
            self.comments.append(attrs.get('data-key'))
        if tag in ('a', 'script', 'link', 'img'):
            url = attrs.get('src') or attrs.get('href')
            if url and not url.startswith('#'):
                self.links.append(url)


def check(public, base):
    base = base.rstrip('/') + '/'
    prefix = urlsplit(base).path
    files = {p.relative_to(public).as_posix() for p in public.rglob('*') if p.is_file()}
    problems = set()
    def require(condition, message):
        if not condition:
            problems.add(message)

    def exists(path):
        # Hexo routes are case-sensitive on Pages, even for Windows previews.
        return path in files or path.rstrip('/') + '/index.html' in files or (not path and 'index.html' in files)

    def route(url):
        return unquote(urlsplit(urljoin(base, url)).path.removeprefix(prefix))

    rows = json.loads((public / 'search-meta.json').read_text(encoding='utf-8'))
    articles = {route(r['url']) for r in rows}
    require(len(articles) == len(rows) > 0, 'Empty/duplicate article routes')
    # Compare with the URLs actually published by Pages. Two local builds can
    # agree while both differ from production if the runner timezone drifts.
    published = set(Path(__file__).with_name('published-routes.txt').read_text(encoding='utf-8').splitlines())
    require(published <= articles, f'{len(published - articles)} published article URLs changed')
    entry = json.loads((public / 'pagefind/pagefind-entry.json').read_text(encoding='utf-8'))
    require(entry['languages']['zh']['page_count'] == len(rows), 'Incomplete Chinese Pagefind index')
    for xml in ('sitemap.xml', 'atom.xml', 'search.xml'):
        tree = ET.parse(public / xml)
        if xml == 'sitemap.xml':
            urls = {route(e.text) for e in tree.findall('.//{*}loc')}
            require(articles <= urls, f'{len(articles - urls)} articles missing from sitemap')
        else:
            content = Links()
            for e in tree.findall('.//{*}content'):
                content.feed(e.text or '')
            for src in content.images:
                require(src.startswith((base, prefix)) and exists(route(src)),
                        f'{xml} contains missing or nonlocal images')
    comments = set()
    article_ids = {}
    cross_links = set()
    edit_prefix = 'https://github.com/weepwood/HexoPage/edit/main/source/'
    source = Path(__file__).resolve().parents[1] / 'source'
    post_files = {p.relative_to(source).as_posix() for p in (source / '_posts').rglob('*.md')}
    edit_targets = set()
    aliases = 0
    html_files = sorted(name for name in files if name.endswith('.html') and not name.startswith('versions/'))
    require('404.html' in html_files, 'Missing custom 404 page')
    for name in html_files:
        data = (public / name).read_text(encoding='utf-8')
        links = Links()
        links.feed(data)
        relative = name.removesuffix('index.html')
        page = base + relative
        if 'http-equiv="refresh"' in data:
            require('<html' in data and 'noindex' in data and len(links.canonical) == 1
                    and links.canonical[0].startswith(base),
                    'Invalid alias document ' + name)
            require(len(links.canonical) == 1 and route(links.canonical[0]) in articles,
                    'Broken alias ' + name)
            aliases += 1
        elif '<body' in data:
            require([unquote(u).removesuffix('index.html') for u in links.canonical] == [page],
                    'Invalid canonical ' + name)
        if name in ('index.html', 'archives/index.html'):
            require(data.count('fetchpriority="high"') == 1, 'Missing primary image priority ' + name)
        if name == 'page/categories/index.html':
            require(links.category_links and len(links.category_links) == len(set(links.category_links)),
                    'Missing or duplicate category destinations')
        if name == '404.html':
            require('noindex' in data and prefix in links.links and prefix + 'archives/' in links.links,
                    'Missing noindex or recovery navigation in 404.html')
        if relative in articles:
            article_ids[relative] = links.ids
            if len(links.edit) == 1 and links.edit[0].startswith(edit_prefix):
                edit_targets.add(unquote(links.edit[0][len(edit_prefix):]))
            require(links.targets == links.panels, 'Invalid tab IDs ' + name)
            require(not links.duplicates, f'Duplicate IDs in {name}: {sorted(links.duplicates)}')
            broken = links.fragments - links.ids
            require(not broken, f'Broken fragments in {name}: {sorted(broken)}')
            require(len(links.comments) == 1 and links.comments[0] not in comments and links.comments[0],
                    'Missing/duplicate Giscus key ' + name)
            comments.update(links.comments)
        for src in links.images:
            require(src.startswith((base, prefix, 'data:')), 'Nonlocal image in ' + name)
        for url in links.links:
            resolved = urlsplit(urljoin(page, url))
            if resolved.hostname in ('localhost', '127.0.0.1'):
                require('而不是http' not in unquote(resolved.path) and '可以看到Tomcat' not in unquote(resolved.path),
                        'Chinese text swallowed by example URL in ' + name)
            if resolved.netloc != urlsplit(base).netloc:
                continue
            if resolved.fragment and route(resolved.path) in articles:
                cross_links.add((route(resolved.path), unquote(resolved.fragment)))
            require(resolved.path.startswith(prefix) and exists(route(resolved.path)),
                    'Missing local link ' + unquote(resolved.path))
    for target, anchor in cross_links:
        require(anchor in article_ids.get(target, set()), f'Broken article target {target}#{anchor}')
    require(len(comments) == len(rows), 'Missing article pages')
    require(edit_targets == post_files, f'{len(post_files - edit_targets)} missing GitHub edit links')
    require(aliases >= 11, 'Missing compatibility redirects')
    print(f'Checked {len(html_files)} HTML files, {len(articles)} posts, {aliases} aliases, '
          f'{len(comments)} unique Giscus keys')
    if problems:
        raise SystemExit('\n'.join(sorted(problems)))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('public', type=Path)
    parser.add_argument('--base', default='https://weepwood.github.io/HexoPage')
    args = parser.parse_args()
    check(args.public, args.base)
