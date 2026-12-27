#!/usr/bin/env python3
"""Build isolated, pinned Hexo snapshots without modifying historical tags."""
import argparse
import io
import json
import tarfile
import html
import hashlib
import importlib.util
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import unquote, urlsplit

REPO = Path(__file__).resolve().parents[2]
MANIFEST = json.loads((REPO / '.github/pages/pages-versions.json').read_text())
OUT = REPO / '_pages'
BASE = os.environ.get('PAGES_URL', 'https://weepwood.github.io/HexoPage').rstrip('/')
BASE_PATH = urlsplit(BASE).path.rstrip('/')


def run(*args, cwd=REPO):
    executable = shutil.which(args[0]) or args[0]
    # Keep Hexo's site timezone, but run Node with the same process timezone
    # as the existing Pages builds. Otherwise 16 published permalinks move.
    subprocess.run([executable, *args[1:]], cwd=cwd, check=True, env={**os.environ, 'TZ': 'UTC'})


def stabilize_legacy_dates(posts):
    # Only the v1.0.0 snapshot used the time of extraction for missing dates.
    # Its published pages report 2026-11-25T10:42:04Z (18:42:04 in Shanghai).
    for post in posts.rglob('*.md'):
        text = post.read_text(encoding='utf-8')
        front = re.match(r'\A---\n(.*?)\n---', text, re.S)
        if front and not re.search(r'^date\s*:', front[1], re.M):
            pos = front.end(1)
            post.write_text(text[:pos] + '\ndate: 2026-11-25 18:42:04' + text[pos:], encoding='utf-8')


def rebase_assets(public, prefix):
    # Hexo resolves its own links; legacy literal attributes and CSS URLs do not.
    pattern = re.compile(r'''(?P<lead>\b(?:href|src|poster|data-src|content)\s*=\s*["']|url\(\s*["']?)(?P<url>/(?!/)[^\s"'<>)]*)''', re.I)
    for path in public.rglob('*'):
        if path.suffix.lower() not in {'.html', '.css'}:
            continue
        original = path.read_text(encoding='utf-8')
        def replace(match):
            value = match['url']
            if value == prefix.rstrip('/') or value.startswith(prefix):
                return match[0]
            route = unquote(urlsplit(value).path).lstrip('/')
            target = public / route
            if target.is_file() or (target / 'index.html').is_file():
                return match['lead'] + prefix + value.lstrip('/')
            return match[0]
        patched = pattern.sub(replace, original)
        if patched != original:
            path.write_text(patched, encoding='utf-8')


def build_modern(repo, destinations, version, sha, output):
    spec = importlib.util.spec_from_file_location('prepare_modern', repo / 'modern/prepare.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with tempfile.TemporaryDirectory(prefix='halo-modern-') as d:
        work = Path(d)
        undated = module.prepare(repo, work)
        run('npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund', cwd=work)
        module.vendor(work)
        for relative in destinations:
            root = BASE_PATH + ('/' + relative if relative else '') + '/'
            url = BASE + ('/' + relative if relative else '')
            config = {'url': url, 'root': root, 'history_url': BASE_PATH + '/versions/'}
            if (work / 'scripts/renderer.js').is_file():
                config.update(site_config(root, url, work, True))
            (work / '_config.pages.json').write_text(json.dumps(config), encoding='utf-8')
            run('npm', 'run', 'clean', cwd=work)
            run('npm', 'run', 'build', '--', '--config', '_config.yml,_config.pages.json', cwd=work)
            public = work / 'public'
            rebase_assets(public, root)
            index = json.loads((public / 'search-index.json').read_text())
            expected = len(list((work / 'source/_posts').rglob('*.md')))
            if len(index) != expected:
                raise RuntimeError(f'Article count mismatch: {len(index)} != {expected}')
            for name, budget in {'index.html': 25000, 'css/site.css': 16000, 'js/site.js': 8000, 'search-index.json': 100000}.items():
                if not (public / name).is_file() or not 0 < (public / name).stat().st_size <= budget:
                    raise RuntimeError(f'Missing or over-budget asset: {name}')
            for name in ('archives/index.html', 'page/categories/index.html', 'page/tags/index.html', 'atom.xml', 'sitemap.xml', '404.html'):
                if not (public / name).is_file():
                    raise RuntimeError(f'Missing route: {name}')
            for row in index:
                rel = unquote(urlsplit(row['url']).path).removeprefix(root)
                if not (public / rel / 'index.html').is_file():
                    raise RuntimeError(f'Missing article: {rel}')
            # Preserve the previously published URLs of undated legacy posts.
            for source, date in undated:
                row = next((r for r in index if unquote(urlsplit(r['url']).path).endswith('/' + source + '/')), None)
                if not row:
                    continue
                alias = public / '2026/11/25' / source / 'index.html'
                if not alias.exists():
                    alias.parent.mkdir(parents=True, exist_ok=True)
                    target = html.escape(row['url'], quote=True)
                    alias.write_text(f'<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url={target}"><link rel="canonical" href="{target}"><a href="{target}">文章已迁移</a>', encoding='utf-8')
            dest = output / relative
            shutil.copytree(public, dest, dirs_exist_ok=True)
            (dest / 'version.json').write_text(json.dumps({'version': version, 'commit': sha, 'posts': len(index), 'renderer': 'Hexo 8'}, indent=2), encoding='utf-8')
            print(f'Built modern {root}: {len(index)} articles', flush=True)


def verify_tag(version, sha):
    if not re.fullmatch(r'v\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?', version) or not re.fullmatch(r'[a-f0-9]{40}', sha):
        raise ValueError('Invalid pinned version')
    resolved = subprocess.check_output(['git', 'rev-parse', f'{version}^{{commit}}'], cwd=REPO, text=True).strip()
    if resolved != sha:
        raise RuntimeError(f'Tag {version} changed: {resolved}')


def verify_manifest(manifest):
    if manifest.get('latest') not in manifest.get('versions', {}):
        raise ValueError('Missing latest snapshot in the Pages manifest')
    for version, sha in manifest['versions'].items():
        verify_tag(version, sha)


def archive_bytes(sha, *paths):
    # Respect the bytes committed to the tag even if Windows Git converts LF
    # to CRLF on checkout. Archive image names include a content hash.
    return subprocess.check_output(['git', '-c', 'core.autocrlf=false', 'archive', sha, '--', *paths],
                                   cwd=REPO)


def build(version, sha, destinations, output=OUT):
    verify_tag(version, sha)
    with tempfile.TemporaryDirectory(prefix='hexopage-') as d:
        work = Path(d)
        archive = archive_bytes(sha)
        with tarfile.open(fileobj=io.BytesIO(archive)) as snapshot:
            snapshot.extractall(work, filter='data')
        render_snapshot(work, destinations, version, sha, output)


def site_config(root, url, work, current):
    settings = {'url': url, 'root': root, 'deploy': {'type': ''}, 'timezone': 'Asia/Shanghai'}
    if current:
        settings.update(updated_option='date', syntax_highlighter='highlight.js')
        # Hexo otherwise collapses both C & C++ and C\C++ to categories/C-C/.
        settings['category_map'] = {'C & C++': 'C-and-CPP'}
        if (work / '_CONFIG.YML').exists():
            # Windows/macOS can otherwise overwrite tags/HTML/ with tags/Html/.
            settings['tag_map'] = {'Html': 'Html-blog'}
    return settings


def render_snapshot(work, destinations, version, sha, output):
    if version == 'v1.0.0':
        stabilize_legacy_dates(work / 'source/_posts')
    optimized = (work / 'butterfly-optimized/prepare.py').is_file()
    if (work / 'modern/prepare.py').is_file() and not optimized:
        build_modern(work, destinations, version, sha, output)
        return
    current = (work / 'engine-next/renderer.js').is_file()
    if os.name == 'nt' and optimized and not current:
        # Pre-migration snapshots assume POSIX executable names. Patch only
        # their temporary copies so Python can run the two Windows shims.
        prepare = work / 'butterfly-optimized/prepare.py'
        old = prepare.read_text(encoding='utf-8')
        old = old.replace("['npm','ci'", "['npm.cmd','ci'")
        old = old.replace("node_modules/.bin/pagefind'", "node_modules/.bin/pagefind.cmd'")
        prepare.write_text(old, encoding='utf-8')
    # Do not publish an obsolete custom domain.
    (work / 'source/CNAME').unlink(missing_ok=True)
    # Local theme sources are authoritative; avoid vanished custom CDN JS.
    theme = work / 'themes/butterfly/_config.yml'
    if theme.exists():
        config = theme.read_text(encoding='utf-8')
        config = re.sub(r'(?m)^  main: https://cdn\.jsdelivr\.net/gh/halo-blog/[^\n]+', '  main: /js/main.js', config)
        config = re.sub(r'(?m)^  utils: https://cdn\.jsdelivr\.net/gh/halo-blog/[^\n]+', '  utils: /js/utils.js', config)
        config = config.replace('https://cdn.jsdelivr.net/gh/halo-blog/cdn-blog-resources@latest/css/bilibili-banner.css', '/css/bilibiliBanner.css')
        # The original winter/autumn OSS bucket now returns 403. Use the
        # original theme's spring variant (its assets remain available).
        config = re.sub(r'(?m)^  style: winter[^\n]*', '  style: spring', config)
        config = re.sub(r'(?m)^  bilibili_banner: https://cdn\.jsdelivr\.net/gh/halo-blog/[^\n]+', '  bilibili_banner: /js/bilibili-banner.js', config)
        # Historic analytics endpoints are not required to view the archive.
        config = re.sub(r'(?m)^(baidu_analytics|google_analytics):[^\n]*', r'\1:', config)
        config = re.sub(r'(?m)^(  (?:site_uv|site_pv|page_pv)): true', r'\1: false', config)
        header = work / 'themes/butterfly/layout/includes/header/bilibili-banner.pug'
        layout = header.read_text(encoding='utf-8')
        layout = re.sub(r'(?m)^  - var banner_style = .*$', "  - var banner_style = 'spring'", layout)
        header.write_text(layout, encoding='utf-8')
        banner = work / 'source/js/bilibili-banner.js'
        script = banner.read_text(encoding='utf-8')
        banner.write_text("if (document.getElementById('springBanner') && document.getElementById('canvas')) {\n" + script + '\n}\n', encoding='utf-8')
        theme.write_text(config, encoding='utf-8')
    if optimized:
        spec = importlib.util.spec_from_file_location('butterfly_optimized', work / 'butterfly-optimized/prepare.py')
        opt = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(opt)
        opt.prepare(work)
    flags = [] if current else ['--legacy-peer-deps']
    run('npm', 'ci', '--ignore-scripts', *flags, '--no-audit', '--no-fund', cwd=work)
    for relative in destinations:
        root = BASE_PATH + ('/' + relative if relative else '') + '/'
        url = BASE + ('/' + relative if relative else '')
        (work / '_config.pages.json').write_text(json.dumps(site_config(root, url, work, current)), encoding='utf-8')
        run('npm', 'run', 'clean', cwd=work)
        run('npm', 'run', 'build', '--', '--config', '_config.yml,_config.pages.json', cwd=work)
        public = work / 'public'
        if optimized:
            opt.finish(work, root)
        rebase_assets(public, root)
        for name in ('index.html', 'archives/index.html', 'css/index.css', 'js/main.js', 'js/utils.js', 'search.xml'):
            if not (public / name).is_file() or (public / name).stat().st_size == 0:
                raise RuntimeError(f'Missing build output: {name}')
        posts = [p for p in public.glob('20*/*/*/**/index.html') if p.is_file()]
        if not posts:
            raise RuntimeError('No generated article pages')
        dest = output / relative
        shutil.copytree(public, dest, dirs_exist_ok=True)
        count = len(json.loads((public / 'search-meta.json').read_text(encoding='utf-8'))) if optimized else len(posts)
        meta = {'version': version, 'commit': sha, 'posts': count}
        if current:
            renderer = json.loads((work / 'package.json').read_text(encoding='utf-8'))['hexo']['version']
            meta['renderer'] = f'Hexo {renderer}'
        (dest / 'version.json').write_text(json.dumps(meta, indent=2), encoding='utf-8')
        print(f'Built {root}: {count} articles', flush=True)


def share_images(output, base_path):
    """Optionally share exact archive files, only in disposable Pages output."""
    main = output / 'images/archive'
    total = 0
    for version in (output / 'versions').iterdir():
        archive = version / 'images/archive'
        if not archive.is_dir():
            continue
        duplicates = set()
        for image in archive.iterdir():
            target = main / image.name
            if (not re.fullmatch(r'[0-9a-f]{24}\.(?:png|webp|gif|svg|jpe?g)', image.name)
                    or not image.is_file() or not target.is_file()):
                continue
            data = image.read_bytes()
            if hashlib.sha256(data).hexdigest().startswith(image.stem) and data == target.read_bytes():
                duplicates.add(image.name)
        if not duplicates:
            continue
        old = f'{base_path}/versions/{version.name}/images/archive/'
        new = f'{base_path}/images/archive/'
        host = re.escape(urlsplit(BASE).netloc)
        # Preserve the origin for absolute feed links. Avoid changing links
        # that happen to have the same path on a different website.
        pattern = re.compile(r'(?<![\w./%+-])((?:https?:)?//' + host + r')?'
                             + re.escape(old) + r'([0-9a-f]{24}\.[a-z]+)(?![\w.-])')
        rewritten = set()

        def replace(match):
            name = match[2]
            if name not in duplicates:
                return match[0]
            rewritten.add(name)
            return (match[1] or '') + new + name

        for path in version.rglob('*'):
            if path.suffix not in ('.html', '.css', '.xml', '.json', '.js'):
                continue
            content = path.read_text(encoding='utf-8')
            if old in content:
                updated = pattern.sub(replace, content)
                if updated != content:
                    path.write_text(updated, encoding='utf-8')
        for name in rewritten:
            image = archive / name
            total += image.stat().st_size
            image.unlink()
    return total


def share_vendor(output, base_path):
    """Share complete, identical libraries so relative fonts and MathJax imports follow them."""
    def inventory(directory):
        return {file.relative_to(directory): hashlib.sha256(file.read_bytes()).digest()
                for file in directory.rglob('*') if file.is_file()}

    libraries = ('fontawesome', 'mathjax', 'animation', 'fancybox', 'jquery')
    main = {name: inventory(output / 'vendor' / name) for name in libraries}
    total = 0
    for version in (output / 'versions').iterdir():
        vendor = version / 'vendor'
        if not vendor.is_dir():
            continue
        equal = {name.encode() for name, files in main.items()
                 if files and inventory(vendor / name) == files}
        if not equal:
            continue
        old = f'{base_path}/versions/{version.name}/vendor/'.encode()
        new = f'{base_path}/vendor/'.encode()
        # Only local, quoted URL literals in the generated pages. Other
        # origins, article prose and the original cache remain untouched.
        pattern = re.compile(rb'''(["'])''' + re.escape(old) + rb'([\w-]+)/')
        rewritten = set()

        def replace(match):
            if match[2] not in equal:
                return match[0]
            rewritten.add(match[2].decode())
            return match[1] + new + match[2] + b'/'

        for page in version.rglob('*.html'):
            content = page.read_bytes()
            if old in content:
                updated = pattern.sub(replace, content)
                if updated != content:
                    page.write_bytes(updated)
        for name in rewritten:
            for relative in main[name]:
                file = vendor / name / relative
                total += file.stat().st_size
                file.unlink()
    return total


def build_pages(compact=False, shared_vendor=False):
    verify_manifest(MANIFEST)
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    cache = REPO / '.pages-cache'
    cache.mkdir(exist_ok=True)
    node_major = subprocess.check_output(['node', '-p', 'process.versions.node.split(".")[0]']).strip()
    fingerprint = hashlib.sha256(Path(__file__).read_bytes() + BASE.encode() + node_major).hexdigest()[:16]
    expected_cache = set()
    for version, sha in MANIFEST['versions'].items():
        destinations = ([''] if version == MANIFEST['latest'] else []) + [f'versions/{version}']
        missing = []
        for relative in destinations:
            key = hashlib.sha256((fingerprint + sha + relative).encode()).hexdigest()
            expected_cache.add(key)
            saved = cache / key
            if (saved/'version.json').is_file() and (saved/'index.html').is_file():
                meta = json.loads((saved/'version.json').read_text())
                if meta.get('commit') == sha and meta.get('version') == version:
                    shutil.copytree(saved, OUT / relative, dirs_exist_ok=True)
                    print(f'Reused immutable snapshot {version} {relative}', flush=True)
                    continue
            missing.append(relative)
        if missing:
            build(version, sha, missing)
            for relative in missing:
                key = hashlib.sha256((fingerprint + sha + relative).encode()).hexdigest()
                shutil.copytree(OUT/relative, cache/key, dirs_exist_ok=True) if relative else shutil.copytree(OUT, cache/key, dirs_exist_ok=True, ignore=shutil.ignore_patterns('versions'))
    for item in cache.iterdir():
        if item.is_dir() and re.fullmatch(r'[a-f0-9]{64}',item.name) and item.name not in expected_cache:
            shutil.rmtree(item)
    # Avoid duplicate indexing of historical preview copies without changing their source tags.
    for path in (OUT/'versions').rglob('*.html'):
        content = path.read_text(encoding='utf-8')
        if 'name="robots"' not in content and '</head>' in content:
            path.write_text(content.replace('</head>', '<meta name="robots" content="noindex,follow"></head>', 1), encoding='utf-8')
    if not (OUT / 'index.html').is_file():
        raise RuntimeError('Latest version missing')
    (OUT / '.nojekyll').touch()
    (OUT / 'versions.json').write_text(json.dumps(MANIFEST, indent=2), encoding='utf-8')
    links = ''.join(f'<li><a href="./{v}/">{v}</a></li>' for v in MANIFEST['versions'])
    (OUT / 'versions').mkdir(exist_ok=True)
    (OUT / 'versions/index.html').write_text(f'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>HALO 历史版本</title><h1>HALO 历史版本</h1><ul>{links}</ul><a href="../">返回首页</a></html>', encoding='utf-8')
    # Run after copying to/from the immutable cache. The full output and
    # the compact variant must be switchable without rebuilding any tag.
    if shared_vendor:
        print(f'Shared {share_vendor(OUT, BASE_PATH):,} bytes of identical libraries')
    if compact:
        print(f'Shared {share_images(OUT, BASE_PATH):,} bytes of archived images')
    size = sum(p.stat().st_size for p in OUT.rglob('*') if p.is_file())
    print(f'Pages output: {size:,} bytes')
    if size > 950_000_000:
        print('::warning::Pages output is near the 1 GB site limit. Review --share-vendor and --share-images.')


PREVIEW = REPO / 'public'


def clean_preview(directory):
    if not directory.exists():
        return
    marker = directory / 'version.json'
    if (directory.is_symlink() or directory.resolve() != directory.absolute()
            or not marker.is_file()
            or json.loads(marker.read_text(encoding='utf-8')).get('version') != 'preview'):
        raise RuntimeError(f'Refusing to replace an unrecognized directory: {directory}')
    shutil.rmtree(directory)


def preview():
    # Include uncommitted content, without copying .git, caches, drafts or installed packages.
    with tempfile.TemporaryDirectory(prefix='halo-preview-') as d:
        work = Path(d) / 'site'
        result = Path(d) / 'result'
        ignore = shutil.ignore_patterns('node_modules', '__pycache__', '.git', '_drafts', '*.log')
        for name in ('source', 'themes/butterfly', 'engine-next', 'butterfly-optimized'):
            shutil.copytree(REPO / name, work / name, ignore=ignore)
        shutil.copy2(REPO / '_config.yml', work / '_config.yml')
        render_snapshot(work, [''], 'preview', None, result)
        clean_preview(PREVIEW)
        shutil.copytree(result, PREVIEW)
    print(f'Preview ready: {PREVIEW}', flush=True)


def compare_preview(version, directory=PREVIEW):
    sha = MANIFEST['versions'].get(version)
    if not sha or version == 'v2.0.0':
        raise ValueError(f'Unknown or incompatible Butterfly baseline: {version}')
    if not (directory / 'search.xml').is_file():
        raise RuntimeError('Build the preview first: npm run build')
    with tempfile.TemporaryDirectory(prefix='halo-baseline-') as folder:
        # Never replace _pages, the preview, or a cache entry to compare two renderers.
        build(version, sha, [''], Path(folder))
        run(sys.executable, '-X', 'utf8', str(REPO / 'engine-next/compare.py'), folder, str(directory))


def preview_server(port, directory, base_path):
    from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
    prefix = base_path + '/'

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(directory), **kwargs)

        def translate_path(self, path):
            # Keep the original request path for the HTTP directory redirect.
            return super().translate_path(path.removeprefix(base_path))

        def list_directory(self, path):
            self.send_error(404)
            return None

        def send_error(self, code, message=None, explain=None):
            error = directory / '404.html'
            if code != 404 or not error.is_file():
                return super().send_error(code, message, explain)
            body = error.read_bytes()
            self.send_response(404)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(body)

        def send_head(self):
            path = urlsplit(self.path).path
            if path in ('/', base_path) and path != prefix:
                self.send_response(302)
                self.send_header('Location', prefix)
                self.end_headers()
                return None
            if not path.startswith(prefix):
                self.send_error(404)
                return None
            return super().send_head()

    return ThreadingHTTPServer(('127.0.0.1', port), Handler)


def serve(port):
    if not (PREVIEW / 'index.html').is_file():
        raise SystemExit('Build the preview first: npm run build')
    with preview_server(port, PREVIEW, BASE_PATH) as server:
        print(f'http://127.0.0.1:{server.server_port}{BASE_PATH}/', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--preview', action='store_true', help='build the current working tree only')
    mode.add_argument('--serve', action='store_true', help='serve the existing local preview')
    mode.add_argument('--clean-preview', action='store_true', help='remove only a generated preview')
    mode.add_argument('--compare', metavar='TAG', help='compare preview with a pinned Butterfly tag')
    mode.add_argument('--check-modern', action='store_true', help='test the separate minimal theme in a temporary folder')
    mode.add_argument('--share-images', action='store_true',
                      help='deduplicate identical version images; changes historical raw image URLs')
    parser.add_argument('--share-vendor', action='store_true',
                        help='share identical libraries in Pages output; preserves all archive image URLs')
    parser.add_argument('--port', type=int, default=4000)
    args = parser.parse_args()
    if args.share_vendor and (args.preview or args.serve or args.clean_preview or args.compare or args.check_modern):
        parser.error('--share-vendor only applies to a full Pages build')
    if args.preview:
        preview()
    elif args.serve:
        serve(args.port)
    elif args.clean_preview:
        clean_preview(PREVIEW)
    elif args.compare:
        compare_preview(args.compare)
    elif args.check_modern:
        with tempfile.TemporaryDirectory(prefix='halo-modern-test-') as folder:
            build_modern(REPO, [''], 'preview', None, Path(folder))
    else:
        build_pages(compact=args.share_images, shared_vendor=args.share_vendor)
