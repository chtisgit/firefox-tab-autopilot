#!/bin/sh
set -eu

# Build relative to the repository, regardless of the caller's directory.
cd -- "$(dirname -- "$0")"
exec python3 build-firefox-zip.py
