"""Exercise the migration check with real XML search indexes."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'engine-next'))
import compare


class CompareTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.old = Path(tmp.name, 'old')
        self.new = Path(tmp.name, 'new')
        self.old.mkdir()
        self.new.mkdir()

    def index(self, directory, *contents):
        entries = ''.join(
            '<entry><title>页面</title><url>/blog/a/</url>'
            f'<content><![CDATA[{body}]]></content></entry>' for body in contents
        )
        (directory / 'search.xml').write_text(f'<search>{entries}</search>', encoding='utf-8')

    def test_detects_changed_text_anchor_image_and_list_with_same_heading_and_image_counts(self):
        self.index(self.old, '<h2 id="一">一</h2><li>A</li><li>B</li><img src="a.png">')
        self.index(self.new, '<h2 id="二">一</h2><li>丢失</li><img src="b.png">')
        diff = compare.compare(self.old, self.new)['differences']
        for key in ('text', 'anchors', 'image_sources', 'list_items'):
            with self.subTest(key=key):
                self.assertTrue(diff.get(key), key)

    def test_equivalent_entities_and_highlighter_spans_pass(self):
        self.index(self.old, '<p>A &amp; B</p><pre>{<span>val</span>}</pre><li>中文</li><li>词</li>')
        self.index(self.new, '<p>A &#38; B</p><pre>&#123;val&#125;</pre><li>中文\u3000</li><li>词</li>')
        self.assertFalse(any(compare.compare(self.old, self.new)['differences'].values()))

    def test_duplicate_or_empty_index_cannot_pass(self):
        for contents in [(), ('a', 'b')]:
            with self.subTest(contents=contents):
                self.index(self.old, *contents)
                self.index(self.new, *contents)
                with self.assertRaises(ValueError):
                    compare.compare(self.old, self.new)

    def test_only_the_mapped_archive_image_is_equivalent(self):
        self.index(self.old, '<img src="Vue.assets/生命周期.png">')
        self.index(self.new, '<img src="/blog/images/archive/95ec50905cdbaca9b7e5ae2d.png">')
        self.assertFalse(compare.compare(self.old, self.new)['differences']['image_sources'])
        self.index(self.new, '<img src="/blog/images/archive/missing.svg">')
        self.assertTrue(compare.compare(self.old, self.new)['differences']['image_sources'])
