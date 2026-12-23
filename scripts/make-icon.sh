#!/bin/bash
# Makes the Windows icon, Build/Windows/Application.ico, from the whale in Content/Artwork/Pelagic.png.
# Needs ImageMagick. Run it again only when the artwork changes. .gitignore hides Build, so commit with "git add -f".
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p Build/Windows
magick Content/Artwork/Pelagic.png -crop 620x620+400+0 +repage -strip \
  -define icon:auto-resize=256,48,32,16 Build/Windows/Application.ico
