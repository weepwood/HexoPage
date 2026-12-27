"""Verify compatibility links without following any external URLs."""
import importlib.util
from pathlib import Path
import tempfile
import unittest


def load(name):
    source = Path(__file__).resolve().parents[1] / 'butterfly-optimized' / (name + '.py')
    spec = importlib.util.spec_from_file_location(name, source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


policy = load('assets_policy')
compat = load('compat')


class LinkTest(unittest.TestCase):
    def test_rebase_only_proven_article_links_and_keep_fragment_and_query(self):
        path = '/2021/04/22/ComputerOperatingSystem/C_处理机调度/'
        target = '/blog/versions/v3/' + path.lstrip('/')
        routes = {path: target}
        suffix = '?view=x&mode=2#调度的层次'
        self.assertEqual(policy.article_link('https://whl123456.top' + path + suffix, routes),
                         target + suffix)
        for url in ['https://whl123456.top.example.org' + path, 'https://halo123.top/CodePen/demo/',
                    'https://other.example.org' + path, 'https://halo123.top/2021/missing/']:
            self.assertIsNone(policy.article_link(url, routes))

    def test_relocated_articles_must_exist_in_this_snapshot(self):
        url = 'https://lanqilu.github.io/2020/03/21/Web/HTTP%E7%8A%B6%E6%80%81%E7%A0%81/'
        path = '/2020/03/21/BasicKnowledge/HTTP状态码/'
        self.assertIsNone(policy.article_link(url, {}))
        self.assertEqual(policy.article_link(url, {path: '/blog' + path}), '/blog' + path)

    def test_local_url_boundaries_in_chinese_prose_are_idempotent(self):
        with tempfile.TemporaryDirectory() as tmp:
            posts = Path(tmp)
            django = posts / 'Python/Django.md'
            tomcat = posts / 'Java/JavaEE-01-Tomcat.md'
            for f in (django, tomcat):
                f.parent.mkdir()
            django.write_text('访问http://127.0.0.1:8000/polls/而不是http://127.0.0.1:8000', encoding='utf8')
            tomcat.write_text('访问http://localhost:8080/可以看到Tomcat的欢迎页面。', encoding='utf8')
            for _ in range(2):
                compat.repair_fragments(posts)
            self.assertEqual(django.read_text(encoding='utf8'),
                             '访问<http://127.0.0.1:8000/polls/>而不是<http://127.0.0.1:8000>')
            self.assertEqual(tomcat.read_text(encoding='utf8'),
                             '访问<http://localhost:8080/>可以看到Tomcat的欢迎页面。')
