"""Compare article structures and reader-visible content across two Hexo builds."""
import argparse
import json
import re
import xml.etree.ElementTree as ET
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote

MANIFEST = Path(__file__).resolve().parents[1] / 'butterfly-optimized/assets/images.json'


def same_image(previous, current, article, manifest):
    if previous == current:
        return True
    if not previous or not current or not current.startswith('/'):
        return False
    row = manifest.get(previous) or manifest.get(unquote(previous))
    if not row:
        return False
    expected = row.get('file') or '/images/archive/missing.svg'
    return current.endswith(expected) and article.startswith(current[:-len(expected)] + '/')


class Article(HTMLParser):
    def __init__(self, content):
        super().__init__()
        self.text = []
        self.anchors = []
        self.images = []
        self.counts = Counter()
        self.feed(content)
        self.close()

    def handle_data(self, data):
        self.text.append(data)

    def handle_endtag(self, tag):
        # Adjacent list items/paragraphs are visually separate even when the
        # search generator strips newlines between the tags.
        if tag in ('li', 'p', 'td', 'th', 'tr', 'pre', 'div', 'blockquote',
                   'h1', 'h2', 'h3', 'h4', 'h5', 'h6'):
            self.text.append(' ')

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        classes = (attributes.get('class') or '').split()
        if tag in ('h1', 'h2', 'h3', 'h4', 'h5', 'h6'):
            self.anchors.append((tag, attributes.get('id')))
        if tag == 'img':
            self.images.append(attributes.get('src'))
        if tag == 'figure' and 'highlight' in classes:
            self.counts['code_blocks'] += 1
        if tag == 'script' and (attributes.get('type') or '').startswith('math/tex'):
            self.counts['math_script'] += 1
        for key in ('tabs', 'note', 'footnotes'):
            if key in classes:
                self.counts[key] += 1
        self.counts[tag] += 1

    def metrics(self):
        return {
            'headings': len(self.anchors), 'code': self.counts['code_blocks'],
            'tables': self.counts['table'], 'images': len(self.images),
            'tabs': self.counts['tabs'], 'note': self.counts['note'],
            'footnotes': self.counts['footnotes'], 'math_script': self.counts['math_script'],
            'list_items': self.counts['li'], 'inline_code': self.counts['code'],
            'anchors': self.anchors, 'image_sources': self.images,
            'text': re.sub(r'\s+', ' ', ''.join(self.text)).strip(),
        }


def load(root):
    entries = {}
    for entry in ET.parse(root / 'search.xml').getroot().findall('entry'):
        url = entry.findtext('url')
        if not url or url in entries:
            raise ValueError(f'Missing or duplicate article URL in {root}: {url}')
        entries[url] = entry
    if not entries:
        raise ValueError(f'No articles in {root}')
    return entries


def compare(old, new):
    a, b = load(old), load(new)
    manifest = json.loads(MANIFEST.read_text(encoding='utf-8'))
    manifest.update({unquote(url): row for url, row in list(manifest.items()) if unquote(url) not in manifest})
    diffs = {key: [] for key in Article('').metrics()}
    titles = []
    for url in sorted(a.keys() & b.keys()):
        if a[url].findtext('title') != b[url].findtext('title'):
            titles.append(url)
        left, right = (Article(index[url].findtext('content') or '').metrics() for index in (a, b))
        for key, value in left.items():
            if value != right[key]:
                if key == 'image_sources' and len(value) == len(right[key]) and all(
                    same_image(x, y, url, manifest) for x, y in zip(value, right[key])
                ):
                    continue
                row = {'url': url}
                if isinstance(value, int):
                    row.update(old=value, new=right[key])
                diffs[key].append(row)
    return {
        'old': len(a), 'new': len(b), 'missing': sorted(a.keys() - b.keys()),
        'added': sorted(b.keys() - a.keys()), 'differences': diffs, 'title_differences': titles,
    }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('old', type=Path)
    parser.add_argument('new', type=Path)
    args = parser.parse_args()
    result = compare(args.old, args.new)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    failed = (result['missing'] or result['added'] or result['title_differences']
              or any(result['differences'].values()))
    raise SystemExit(1 if failed else 0)
