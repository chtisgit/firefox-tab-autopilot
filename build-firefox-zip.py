#!/usr/bin/env python3
"""Build a minimal temporary Firefox add-on from the current checkout."""
import re
import subprocess
import zipfile
from pathlib import Path


def main():
    """Package the sidebar, its styles and referenced local font assets."""
    if not Path("node_modules/purgecss/package.json").is_file():
        raise SystemExit("PurgeCSS is not installed. Run 'npm ci' before building.")
    subprocess.run(["node", "scripts/purge-css.js"], check=True)
    purged_css = {Path(name): Path("build/purged-css") / name for name in ("sidebar.css", "privacy.css")}
    paths = [Path(name) for name in (
        "LICENSE.txt", "manifest.json", "background.js", "sidepanel.html", "sidebar.js", "sidebar.css", "page-overview.js", "page-indicator.js", "privacy.html", "privacy.css", "attribution.html", "attribution.js",
        "icon-128.png", "icon-256.png", "claude.svg", "assets/login.svg", "native-host/protocol-version.json",
        "assets/SourceSerif4.LICENSE",
        "vendor/markdown-it.min.js", "vendor/markdown-it.LICENSE",
        "vendor/purify.min.js", "vendor/dompurify.LICENSE",
        "assets/i18n.css", "assets/SchedulingFields.css",
        "assets/sidepanel.css",
    )]
    for css in [path for path in paths if path.suffix == ".css"]:
        for reference in re.findall(r"url\(['\"]?([^)'\"]+)", purged_css.get(css, css).read_text()):
            if reference.startswith("/assets/"):
                paths.append(Path(reference.lstrip("/")))
    paths = sorted(set(paths))
    output = Path("tab-autopilot-test.zip")
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in paths:
            if not path.is_file():
                raise FileNotFoundError(path)
            if path in purged_css:
                archive.write(purged_css[path], path.as_posix())
            else:
                archive.write(path, path.as_posix())
    with zipfile.ZipFile(output) as archive:
        if archive.testzip() is not None:
            raise RuntimeError("ZIP integrity check failed")
    print(f"Built {output} with {len(paths)} files ({output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
