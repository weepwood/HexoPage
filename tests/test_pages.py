"""Regression cases for the final, merged Pages artifact."""
import json
import tempfile
import unittest
from pathlib import Path

from check_pages import verify


class PagesTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.version = 'v2.8.1'
        self.commit = 'c' * 40
        self.manifest = {'latest': self.version, 'versions': {self.version: self.commit}}
        self.history = self.root / 'versions' / self.version
        self.article = '2020/01/01/文章/'
        self.image = 'images/archive/' + 'a' * 24 + '.webp'
        for directory in (self.root, self.history):
            prefix = '/blog/' if directory == self.root else '/blog/versions/v2.8.1/'
            self.write(directory, 'version.json', json.dumps({
                'version': self.version, 'commit': self.commit, 'posts': 1
            }))
            self.write(directory, 'search-meta.json', json.dumps([{'url': prefix + self.article}]))
            for name in ('index.html', 'archives/index.html', self.article + 'index.html'):
                self.write(directory, name, f'<img src="/blog/{self.image}">')
        self.write(self.root, self.image, 'picture')
        self.write(self.root, 'versions/index.html', '<a href="./v2.8.1/">v2.8.1</a>')
        self.write(self.root, 'versions.json', json.dumps(self.manifest))
        self.write(self.root, '.nojekyll', '')

    def write(self, directory, name, text):
        path = directory / name
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_text(text, encoding='utf-8')

    def check(self):
        return verify(self.root, self.manifest, '/blog/', {self.article})

    def test_shared_images_and_nested_prefix(self):
        result = self.check()
        self.assertEqual(result['references'], 6)
        self.assertEqual(result['posts'], 2)
        self.assertEqual(result['versions'], 1)

    def test_incomplete_cache_hit_with_correct_metadata_is_rejected(self):
        (self.history / self.article / 'index.html').unlink()
        with self.assertRaisesRegex(ValueError, 'Missing'):
            self.check()

    def test_historical_links_must_stay_inside_their_snapshot(self):
        self.write(self.history, 'search-meta.json', json.dumps([{'url': '/blog/' + self.article}]))
        with self.assertRaisesRegex(ValueError, 'prefix'):
            self.check()

    def test_removed_image_after_compaction_fails(self):
        self.write(self.history, 'atom.xml', 'https://example.org/blog/versions/v2.8.1/' + self.image)
        with self.assertRaisesRegex(ValueError, 'image'):
            self.check()

    def test_missing_vendor_resource_after_sharing_fails(self):
        resource = 'vendor/fontawesome/css/all.min.css'
        self.write(self.history, 'index.html', f'<link href="/blog/{resource}">')
        with self.assertRaisesRegex(ValueError, 'vendor'):
            self.check()
        self.write(self.root, resource, 'css')
        self.assertEqual(self.check()['vendor_references'], 1)

    def test_wrong_cached_commit_fails(self):
        self.write(self.history, 'version.json', json.dumps({
            'version': self.version, 'commit': 'd' * 40, 'posts': 1
        }))
        with self.assertRaisesRegex(ValueError, 'commit'):
            self.check()
