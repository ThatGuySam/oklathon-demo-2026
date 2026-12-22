#!/bin/bash
# Puts our published ffmpeg and ffprobe where StarSpace looks for them: Binaries/ThirdParty/FFmpeg/<Mac|Linux|Win64>/
# Changes local files only. Also runs in Git Bash on Windows.
#
#   fetch.sh mac|linux|windows [folder or address]
#
# The second argument is another place to get the bundle from, such as Saved/FFmpeg. SHA256SUMS must list it either way.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
root=$(cd "$here/../.." && pwd -P)

die() {
  echo "fetch.sh: $*" >&2
  exit 1
}

case ${1:-} in
  mac) platform=macos-arm64 folder=Mac ;;
  linux) platform=linux-x86_64 folder=Linux ;;
  windows) platform=windows-x64 folder=Win64 ;;
  *) die "use: fetch.sh mac|linux|windows [folder or address]" ;;
esac
from=${2:-https://github.com/ThatGuySam/oklathon-demo-2026/releases/download/ffmpeg-9.0.3}

# One line for each platform. Git on Windows may have added carriage returns.
read -r want name < <(tr -d '\r' <"$here/SHA256SUMS" | grep -- "-$platform\.tar\.xz\$") ||
  die "scripts/ffmpeg/SHA256SUMS has no bundle for $1 yet"

parent=$root/Binaries/ThirdParty/FFmpeg
mkdir -p "$parent"
temp=$(mktemp -d "$parent/.fetch.XXXXXX")
trap 'rm -rf "${temp:?}"' EXIT

case $from in
  *://*) curl -fL --silent --show-error --retry 3 -o "$temp/$name" "$from/$name" ;;
  *) cp "$from/$name" "$temp/$name" ;;
esac || die "could not get $name from $from"

if command -v sha256sum >/dev/null; then sum=(sha256sum); else sum=(shasum -a 256); fi
got=$("${sum[@]}" <"$temp/$name" | cut -d' ' -f1)
[ "$got" = "$want" ] || die "$name does not match scripts/ffmpeg/SHA256SUMS. Nothing was changed."

mkdir "$temp/new"
tar -xJf "$temp/$name" -C "$temp/new" || die "could not unpack $name. Nothing was changed."

# Swap whole folders, so a failure never leaves half a bundle.
if [ -e "$parent/$folder" ]; then mv "$parent/$folder" "$temp/old"; fi
if ! mv "$temp/new" "$parent/$folder"; then
  if [ -e "$temp/old" ]; then mv "$temp/old" "$parent/$folder"; fi
  die "could not replace $parent/$folder. The old files are still there."
fi
echo "$name is in $parent/$folder"
