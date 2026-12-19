#!/usr/bin/env python3
"""Validate the packaged attribution page and protocol data without a checkout."""
import json
import re
import zipfile
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.local = []
        self.details = []
    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        for key in ('src', 'href'):
            value = values.get(key, '')
            if value.startswith('/'):
                self.local.append(value[1:])
        if tag == 'details':
            self.details.append(values.get('data-license'))

with zipfile.ZipFile(ROOT / 'tab-autopilot-test.zip') as archive:
    names = set(archive.namelist())
    assert archive.read("LICENSE.txt") == (ROOT / "LICENSE.txt").read_bytes()
    assert archive.read("page-indicator.js") == (ROOT / "page-indicator.js").read_bytes()
    protocol = json.loads(archive.read('native-host/protocol-version.json'))
    assert protocol == json.loads((ROOT / 'native-host/protocol-version.json').read_text())
    sidebar = archive.read('sidepanel.html').decode()
    assert 'href="/attribution.html"' in sidebar and 'href="/privacy.html"' in sidebar
    html = archive.read('attribution.html').decode()
    parser = Links()
    parser.feed(html)
    assert set(parser.details) == {'source-serif', 'markdown-it', 'dompurify'}
    for path in parser.local:
        assert path in names, f'Attribution resource missing from ZIP: {path}'
    for path in ('assets/SourceSerif4.LICENSE', 'vendor/markdown-it.LICENSE', 'vendor/dompurify.LICENSE'):
        assert path in names and archive.read(path) == (ROOT / path).read_bytes()
    js = archive.read('attribution.js').decode()
    assert 'output.textContent = await response.text()' in js
    for name, path in (('source-serif', '/assets/SourceSerif4.LICENSE'), ('markdown-it', '/vendor/markdown-it.LICENSE'), ('dompurify', '/vendor/dompurify.LICENSE')):
        assert re.search(rf'"{name}"\s*:\s*"{re.escape(path)}"', js)
    css = archive.read('privacy.css').decode()
    assert 'pre' in css and 'white-space: pre-wrap' in css
    assert 'markdown-it 14.1.0' in html and 'DOMPurify 3.4.17' in html and '4.005' in html
print('Packaged attribution resources, licenses, versions, styles and protocol passed')
