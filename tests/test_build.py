"""Safety and portability of the shared Pages/preview builder."""
import importlib.util
import hashlib
import json
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.request import urlopen
from urllib.error import HTTPError

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('pages', ROOT / '.github/pages/build-pages.py')
pages = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(pages)


class BuildTest(unittest.TestCase):
    def test_recovered_diagrams_are_self_contained_and_match_their_archive_names(self):
        from urllib.parse import unquote
        import xml.etree.ElementTree as ET

        manifest = json.loads((ROOT / 'butterfly-optimized/assets/images.json').read_text(encoding='utf-8'))
        for filename in ('Git工作流.svg', '三阶行列式的计算.png'):
            item = next(data for url, data in manifest.items() if unquote(url).endswith('/' + filename))
            self.assertIn('file', item, filename)
            path = ROOT / 'source' / item['file'].lstrip('/')
            data = path.read_bytes()
            self.assertEqual(path.stem, hashlib.sha256(data).hexdigest()[:24])
            self.assertEqual(len(data), item['bytes'])
            if path.suffix == '.svg':
                for element in ET.fromstring(data).iter():
                    for attr, value in element.attrib.items():
                        if attr.rsplit('}', 1)[-1] in ('href', 'src'):
                            self.assertTrue(value.startswith('#'))

    def test_build_timezone_is_independent_of_the_shell(self):
        from unittest.mock import patch
        with patch.object(pages.subprocess, 'run') as spawn:
            pages.run('npm', 'run', 'build')
            self.assertEqual(spawn.call_args.kwargs['env']['TZ'], 'UTC')

    def test_legacy_date_fallback_only_applies_to_undated_posts(self):
        with tempfile.TemporaryDirectory() as folder:
            posts = Path(folder)
            known = posts / 'known.md'
            missing = posts / 'undated.md'
            unchanged = '---\ntitle: Hello\ndate: 2020-05-16 01:10:00\n---\nOriginal'
            known.write_text(unchanged, encoding='utf-8')
            missing.write_text('---\ntitle: Other\n---\nBody', encoding='utf-8')
            pages.stabilize_legacy_dates(posts)
            pages.stabilize_legacy_dates(posts)
            self.assertEqual(known.read_text(encoding='utf-8'), unchanged)
            self.assertEqual(missing.read_text(encoding='utf-8').count('date: 2026-11-25 '), 1)

    def test_two_preview_themes_use_the_same_markdown_renderer_dependencies(self):
        engine = json.loads((ROOT / 'engine-next/package.json').read_text(encoding='utf-8'))
        modern = json.loads((ROOT / 'modern/package.json').read_text(encoding='utf-8'))
        for name, version in engine['dependencies'].items():
            if name.startswith('markdown-it') or name in ('hexo', 'hexo-util'):
                self.assertEqual(modern['dependencies'].get(name), version, name)
        for package in (engine, modern):
            self.assertNotIn('hexo-renderer-markdown-it', package['dependencies'])

    def test_preview_preserves_the_prefix_when_redirecting_a_directory(self):
        with tempfile.TemporaryDirectory() as folder:
            directory = Path(folder)
            (directory / 'archives').mkdir()
            (directory / 'archives/index.html').write_bytes(b'archive')
            (directory / '404.html').write_bytes(b'missing page')
            with pages.preview_server(0, directory, '/blog') as server:
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    url = f'http://127.0.0.1:{server.server_port}/blog/archives'
                    with urlopen(url + '?page=1', timeout=3) as response:
                        self.assertEqual(response.geturl(), url + '/?page=1')
                        self.assertEqual(response.read(), b'archive')
                    with self.assertRaises(HTTPError) as caught:
                        urlopen(url + '/unknown/path/', timeout=3)
                    with caught.exception as response:
                        self.assertEqual(response.code, 404)
                        self.assertEqual(response.read(), b'missing page')
                finally:
                    server.shutdown()
                    thread.join()

    def test_comparison_rejects_missing_or_unpinned_inputs(self):
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaisesRegex(ValueError, 'Unknown'):
                pages.compare_preview('main', Path(folder))
            with self.assertRaisesRegex(RuntimeError, 'preview'):
                pages.compare_preview('v2.8.1', Path(folder))

    def test_optional_sharing_rewrites_only_byte_identical_archive_files(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            version = root / 'versions/v1.0.0'
            main = root / 'images/archive'
            saved = version / 'images/archive'
            main.mkdir(parents=True)
            saved.mkdir(parents=True)
            name = hashlib.sha256(b'image').hexdigest()[:24] + '.webp'
            other = hashlib.sha256(b'old').hexdigest()[:24] + '.webp'
            for directory in (main, saved):
                (directory / name).write_bytes(b'image')
                (directory / 'missing.svg').write_bytes(b'svg')
            (main / other).write_bytes(b'new')
            (saved / other).write_bytes(b'old')
            prefix = '/blog/versions/v1.0.0/images/archive/'
            for output in ('index.html', 'style.css', 'atom.xml'):
                (version / output).write_text(f'{prefix}{name}?t=1 {prefix}{other}', encoding='utf-8')
            site = pages.BASE.removesuffix(pages.BASE_PATH)
            external = 'https://outside.invalid' + prefix + name
            document = version / 'search.xml'
            document.write_text(f'{site}{prefix}{name} {external}', encoding='utf-8')
            self.assertEqual(pages.share_images(root, '/blog'), 5)
            self.assertEqual(document.read_text(encoding='utf-8'),
                             f'{site}/blog/images/archive/{name} {external}')
            for output in ('index.html', 'style.css', 'atom.xml'):
                self.assertEqual((version / output).read_text(encoding='utf-8'),
                                 f'/blog/images/archive/{name}?t=1 {prefix}{other}')
            self.assertFalse((saved / name).exists())
            self.assertEqual((main / name).read_bytes(), b'image')
            self.assertEqual((saved / other).read_bytes(), b'old')
            self.assertTrue((saved / 'missing.svg').exists())
            self.assertEqual(pages.share_images(root, '/blog'), 0)

    def test_vendor_sharing_preserves_images_and_requires_complete_equal_packages(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            version = root / 'versions/v2.8.1'
            for site in (root, version):
                for name, data in {'fontawesome/css/all.min.css': b'css',
                                   'fontawesome/webfonts/icon.woff2': b'font',
                                   'mathjax/tex-mml-chtml.js': b'js',
                                   'mathjax/sre/en.json': b'locale',
                                   'jquery/jquery.min.js': b'js'}.items():
                    file = site / 'vendor' / name
                    file.parent.mkdir(parents=True, exist_ok=True)
                    file.write_bytes(data)
                image = site / 'images/archive/icon.svg'
                image.parent.mkdir(parents=True)
                image.write_bytes(b'picture')
            # Same script with different support files must stay local.
            (version / 'vendor/mathjax/sre/en.json').write_bytes(b'different')
            (version / 'vendor/jquery/extra.js').write_bytes(b'extra')
            prefix = '/blog/versions/v2.8.1/'
            css = 'vendor/fontawesome/css/all.min.css'
            other = f'https://other.invalid{prefix}{css}'
            keep = (f' {other} "{prefix}vendor/mathjax/tex-mml-chtml.js" '
                    f'"{prefix}vendor/jquery/jquery.min.js" "{prefix}images/archive/icon.svg"')
            page = version / 'index.html'
            page.write_bytes(f'"{prefix}{css}?v=1"\r\n{keep}'.encode())
            self.assertEqual(pages.share_vendor(root, '/blog'), 7)
            self.assertEqual(page.read_bytes(), f'"/blog/{css}?v=1"\r\n{keep}'.encode())
            self.assertFalse((version / css).exists())
            self.assertTrue((version / 'vendor/mathjax/sre/en.json').exists())
            self.assertTrue((version / 'vendor/jquery/extra.js').exists())
            self.assertEqual((root / css).read_bytes(), b'css')
            self.assertTrue((version / 'images/archive/icon.svg').exists())
            self.assertEqual(pages.share_vendor(root, '/blog'), 0)

    def test_archived_svg_bytes_match_original_tag_even_with_windows_git(self):
        import subprocess
        import io
        import tarfile
        from unittest.mock import patch

        sha = pages.MANIFEST['versions']['v2.8.1']
        relative = 'source/images/archive/5ac2b1bf0ba5188a70a10e9c.svg'
        raw = subprocess.check_output(['git', 'show', f'{sha}:{relative}'], cwd=ROOT)
        check_output = subprocess.check_output

        def windows_git(command, **kwargs):
            return check_output(['git', '-c', 'core.autocrlf=true', *command[1:]], **kwargs)

        with patch.object(subprocess, 'check_output', windows_git):
            data = pages.archive_bytes(sha, relative)
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            self.assertEqual(archive.extractfile(relative).read(), raw)

    def test_invalid_manifest_is_rejected_before_cleaning_previous_build(self):
        with self.assertRaises(ValueError):
            pages.verify_manifest({'latest': 'v9.9.9', 'versions': {}})

    def test_rejects_tag_mismatch_even_with_cached_snapshot(self):
        with self.assertRaisesRegex(RuntimeError, 'changed'):
            pages.build('v2.8.1', '0' * 40, [])

    def test_pinned_snapshots_do_not_gain_new_engine_settings(self):
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder)
            historical = pages.site_config('/HexoPage/', 'https://example.org/HexoPage', work, False)
            self.assertNotIn('updated_option', historical)
            self.assertNotIn('tag_map', historical)
            self.assertNotIn('category_map', historical)
            self.assertEqual(historical['deploy'], {'type': ''})

    def test_preview_handles_case_insensitive_tag_routes_and_stable_dates(self):
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder)
            (work / '_config.yml').touch()
            config = pages.site_config('/p/', 'https://example.org/p', work, True)
            self.assertEqual(config['updated_option'], 'date')
            self.assertNotEqual(config['category_map']['C & C++'], 'C-C')
            self.assertEqual(config['root'], '/p/')
            if (work / '_CONFIG.YML').exists():
                self.assertNotEqual(config['tag_map']['Html'].lower(), 'html')
            else:
                self.assertNotIn('tag_map', config)

    def test_preview_never_cleans_a_directory_it_did_not_create(self):
        with tempfile.TemporaryDirectory() as folder:
            directory = Path(folder)
            target = directory / 'unrelated'
            target.write_text('do not remove', encoding='utf-8')
            with self.assertRaises(RuntimeError):
                pages.clean_preview(directory)
            self.assertTrue(target.is_file())
