#!/bin/bash
# Builds the standalone macOS app and zips it. Changes local files only; nothing is uploaded.
# Output: Saved/Release/StarSpace-<version>-macos-arm64.zip and SHA256SUMS
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
engine=${UE_ROOT:-/Users/Shared/Epic Games/UE_5.9}
version=$(sed -n 's/^ProjectVersion=//p' "$root/Config/DefaultGame.ini")
[ -n "$version" ] || { echo "Set ProjectVersion in Config/DefaultGame.ini" >&2; exit 1; }
stage=$root/Saved/Release/stage
out=$root/Saved/Release
name=StarSpace-$version-macos-arm64

mkdir -p "$out"
rm -rf "$stage" "$out/$name.zip"

"$engine/Engine/Build/BatchFiles/RunUAT.sh" BuildCookRun \
  "-project=$root/StarSpace.uproject" -target=StarSpace \
  -platform=Mac -clientconfig=Shipping -clientarchitecture=arm64 \
  -build -cook -stage -pak -package -archive "-archivedirectory=$stage" \
  -nodebuginfo -utf8output -unattended -nop4

built=$(find "$stage" -maxdepth 3 -name '*.app' -type d -print -quit)
[ -n "$built" ] || { echo "Packaging finished without an app in $stage" >&2; exit 1; }
app=$stage/StarSpace.app
mv "$built" "$app"

# Unreal stamps its own version, names the app StarSpace-Mac-Shipping in the menu bar and camera prompt, and
# leaves debug symbols. Xcode adds a debugger entitlement to local signing.
# Fixing these changes the bundle, so it is signed again (ad hoc) afterwards.
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $version" -c "Set :CFBundleVersion $version" \
  -c "Set :CFBundleName StarSpace" "$app/Contents/Info.plist"
strip -S -x "$app/Contents/MacOS/"* 2>/dev/null
codesign --force --sign - --entitlements "$root/Packaging/Mac/StarSpace.entitlements" "$app"

# Check the finished app, because a wrong setting here only fails on someone else's Mac.
codesign --verify --deep --strict "$app"
if codesign -d --entitlements - "$app" 2>/dev/null | grep -E 'app-sandbox|get-task-allow'; then
  echo "Unexpected entitlement: a sandboxed app cannot start FFmpeg, and debugger access is not for release." >&2
  exit 1
fi
/usr/libexec/PlistBuddy -c 'Print :NSCameraUsageDescription' "$app/Contents/Info.plist" >/dev/null

ditto -c -k --keepParent "$app" "$out/$name.zip"
(cd "$out" && shasum -a 256 "$name.zip" > SHA256SUMS && cat SHA256SUMS)
