#!/usr/bin/env python3
"""Build a minimal temporary Firefox add-on from the current checkout."""
import re
import zipfile
from pathlib import Path


def main():
    """Package the sidebar, its styles and referenced local font assets."""
    paths = [Path(name) for name in (
        "manifest.json", "background.js", "sidepanel.html", "sidebar.js", "sidebar.css", "page-overview.js", "privacy.html", "privacy.css",
        "icon-128.png", "claude.svg", "assets/login.svg",
        "assets/SourceSerif4.LICENSE",
        "vendor/markdown-it.min.js", "vendor/markdown-it.LICENSE",
        "vendor/purify.min.js", "vendor/dompurify.LICENSE",
        "assets/i18n.css", "assets/SchedulingFields.css",
        "assets/sidepanel.css",
    )]
    for css in [path for path in paths if path.suffix == ".css"]:
        for reference in re.findall(r"url\(['\"]?([^)'\"]+)", css.read_text()):
            if reference.startswith("/assets/"):
                paths.append(Path(reference.lstrip("/")))
    paths = sorted(set(paths))
    output = Path("claude-firefox-test.zip")
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in paths:
            if not path.is_file():
                raise FileNotFoundError(path)
            archive.write(path, path.as_posix())
    with zipfile.ZipFile(output) as archive:
        if archive.testzip() is not None:
            raise RuntimeError("ZIP integrity check failed")
    print(f"Built {output} with {len(paths)} files ({output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
