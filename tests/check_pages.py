"""Verify the assembled Pages tree, including cached snapshots and shared images."""
import argparse
import json
import os
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit
import xml.etree.ElementTree as ET


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def routes(directory, prefix):
    # Each generation used a different search format.
    for name in ('search-meta.json', 'search-index.json'):
        if (directory / name).is_file():
            urls = [row['url'] for row in read_json(directory / name)]
            break
    else:
        urls = [entry.findtext('url') for entry in ET.parse(directory / 'search.xml').findall('entry')]
    found = set()
    for url in urls:
        path = unquote(urlsplit(url).path)
        if not path.startswith(prefix):
            raise ValueError(f'Unexpected article prefix for {url} in {directory.name}')
        relative = path.removeprefix(prefix)
        if not relative or relative in found or '..' in relative.split('/'):
            raise ValueError(f'Invalid or duplicate article route: {url}')
        found.add(relative)
    return found


def verify(root, manifest, prefix, published):
    if read_json(root / 'versions.json') != manifest:
        raise ValueError('Output manifest differs from the pinned versions')
    versions = manifest['versions']
    if {p.name for p in (root / 'versions').iterdir() if p.is_dir()} != set(versions):
        raise ValueError('Unexpected or missing historical directory')
    files = {f.relative_to(root).as_posix(): f.stat().st_size for f in root.rglob('*') if f.is_file()}

    def require_file(path):
        if not files.get(path):
            raise ValueError(f'Missing or empty output: {path}')

    require_file('versions/index.html')
    links = (root / 'versions/index.html').read_text(encoding='utf-8')
    total = 0
    snapshots = [('', manifest['latest'])] + [(f'versions/{tag}/', tag) for tag in versions]
    for relative, tag in snapshots:
        if f'href="./{tag}/"' not in links:
            raise ValueError(f'Missing history link: {tag}')
        folder = root / relative
        meta = read_json(folder / 'version.json')
        if meta.get('version') != tag or meta.get('commit') != versions[tag]:
            raise ValueError(f'Unexpected version or commit for {tag}')
        require_file(relative + 'index.html')
        require_file(relative + 'archives/index.html')
        articles = routes(folder, prefix + relative)
        if not articles or len(articles) != meta.get('posts'):
            raise ValueError(f'Incorrect article count for {tag}')
        for path in articles:
            require_file(relative + path + 'index.html')
        total += len(articles)
        expected = published
        if tag == 'v1.0.0':
            # Only this snapshot has 11 articles dated by their first Pages build.
            original = {p[11:] for p in articles if p.startswith('2026/11/25/')}
            if len(original) != 11:
                raise ValueError('Unexpected publication dates for v1.0.0')
            expected = {'2026/11/25/' + p[11:] if p[11:] in original else p for p in published}
        if expected - articles:
            raise ValueError(f'{len(expected - articles)} missing published routes in {tag}')

    # Inspect references after compaction. Both main and historical paths are
    # valid as long as the referenced file actually exists in this artifact.
    images = re.compile(re.escape(prefix.encode()) +
                        rb'((?:versions/[\w.-]+/)?images/archive/[\w-]+\.(?:png|webp|gif|svg|jpe?g))', re.I)
    libraries = re.compile(re.escape(prefix.encode()) +
                           rb'((?:versions/[\w.-]+/)?vendor/(?:fontawesome|mathjax|animation|fancybox|jquery)/'
                           rb'[\w.-]+(?:/[\w.-]+)*)')
    count = vendor_count = 0
    for name in files:
        if not name.endswith(('.html', '.css', '.js', '.xml', '.json')):
            continue
        data = (root / name).read_bytes()
        for match in images.finditer(data):
            target = match[1].decode('ascii')
            if not files.get(target):
                raise ValueError(f'Missing archive image {target} in {name}')
            count += 1
        for match in libraries.finditer(data):
            target = match[1].decode('ascii')
            if not files.get(target):
                raise ValueError(f'Missing vendor file {target} in {name}')
            vendor_count += 1

    return {'versions': len(versions), 'posts': total, 'references': count,
            'vendor_references': vendor_count, 'files': len(files), 'bytes': sum(files.values())}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, nargs='?', default=Path('_pages'))
    parser.add_argument('--max-bytes', type=int, help='optional release budget in bytes')
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[1]
    published = set((repo / 'tests/published-routes.txt').read_text(encoding='utf-8').splitlines())
    manifest = read_json(repo / '.github/pages/pages-versions.json')
    prefix = urlsplit(os.getenv('PAGES_URL', 'https://weepwood.github.io/HexoPage')).path.rstrip('/') + '/'
    result = verify(args.output, manifest, prefix, published)
    print(json.dumps(result))
    if args.max_bytes and result['bytes'] > args.max_bytes:
        raise SystemExit('Pages artifact exceeds the budget. Review --share-vendor and --share-images URL impact.')
