#!/bin/bash
# Builds the standalone macOS app with FFmpeg inside, tests it and zips it. Nothing is uploaded.
# The test opens StarSpace on this screen for about a minute.
# Output: Saved/Release/<version>/StarSpace-<version>-macos-arm64.zip and SHA256SUMS
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
engine=${UE_ROOT:-/Users/Shared/Epic Games/UE_5.9}
version=$(sed -n 's/^ProjectVersion=//p' "$root/Config/DefaultGame.ini")

die() {
  echo "package-mac.sh: $*" >&2
  exit 1
}

[ -n "$version" ] || die "set ProjectVersion in Config/DefaultGame.ini"
name=StarSpace-$version-macos-arm64
out=$root/Saved/Release/$version
stage=$root/Saved/Release/stage
package=$stage/$name # what the zip holds
app=$package/StarSpace.app
helpers=$app/Contents/Helpers
licenses=$app/Contents/Resources/Licenses

rm -rf "$stage" "$out/$name.zip" "$out/SHA256SUMS"
mkdir -p "$package" "$out"
"$root/scripts/ffmpeg/fetch.sh" mac

"$engine/Engine/Build/BatchFiles/RunUAT.sh" BuildCookRun \
  "-project=$root/StarSpace.uproject" -target=StarSpace \
  -platform=Mac -clientconfig=Shipping -clientarchitecture=arm64 \
  -build -cook -stage -pak -package -archive "-archivedirectory=$stage/unreal" \
  -nodebuginfo -utf8output -unattended -nop4

built=$(find "$stage/unreal" -maxdepth 3 -name '*.app' -type d -print -quit)
[ -n "$built" ] || die "Unreal finished without an app in $stage/unreal"
mv "$built" "$app"

# Unreal stamps its own version, names the app StarSpace-Mac-Shipping in the menu bar and camera prompt, and
# leaves debug symbols. Xcode adds a debugger entitlement to local signing.
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $version" -c "Set :CFBundleVersion $version" \
  -c "Set :CFBundleName StarSpace" "$app/Contents/Info.plist"
strip -S -x "$app/Contents/MacOS/"* 2>/dev/null

ffmpeg=$root/Binaries/ThirdParty/FFmpeg/Mac
mkdir -p "$helpers" "$licenses"
cp "$ffmpeg/ffmpeg" "$ffmpeg/ffprobe" "$helpers/"
cp -R "$ffmpeg/Licenses" "$licenses/FFmpeg"
rsync -a --exclude='*.tps' "$engine/Engine/Source/ThirdParty/Licenses/" "$licenses/Unreal/"
chmod -R u+w "$licenses" # macOS cannot clear its download mark from read-only files
cp "$root/Packaging/LICENSE.txt" "$package/"

# Everything above changed the bundle, so it is signed again (ad hoc). The programs inside go first.
codesign --force --sign - "$helpers/ffmpeg"
codesign --force --sign - "$helpers/ffprobe"
codesign --force --sign - --entitlements "$root/Packaging/Mac/StarSpace.entitlements" "$app"

# Check the finished package, because a mistake here only shows on someone else's Mac.
codesign --verify --deep --strict "$app"
if codesign -d --entitlements - "$app" 2>/dev/null | grep -E 'app-sandbox|get-task-allow'; then
  die "unexpected entitlement: a sandboxed app cannot start FFmpeg, and debugger access is not for release"
fi
/usr/libexec/PlistBuddy -c 'Print :NSCameraUsageDescription' "$app/Contents/Info.plist" >/dev/null
python3 "$root/scripts/check-package.py" "$package" "$HOME" "$root" /opt/homebrew
for tool in ffmpeg ffprobe; do
  if otool -L "$helpers/$tool" | tail -n +2 | grep -vE '^[[:space:]]+(/usr/lib|/System)/'; then
    die "$tool needs a library that other Macs do not have"
  fi
done
cmake -S "$root/tests" -B "$stage/native" "-DTOOLS=$helpers"
cmake --build "$stage/native"
ctest --test-dir "$stage/native" --output-on-failure

# Unreal ignores a requested exit status on macOS, so the verdict comes from the report.
started=$stage/started
touch "$started"
open -n -W -a "$app" --args -StarSmoke
saved="$HOME/Library/Application Support/Epic/StarSpace/Saved"
report=$(find "$saved/StarSmoke" -name result.txt -newer "$started" -print -quit)
[ -n "$report" ] || die "the smoke test ended without a report"
[ "$(sed -n 1p "$report")" = PASS ] || die "the smoke test failed: $report"
# Without H.264 the app still records and passes, but some browsers cannot play those files.
# The app chooses again for every recording, so look at each one.
recordings=0
while IFS= read -r recording; do
  codec=$("$helpers/ffprobe" -v error -show_entries stream=codec_name -of csv=p=0 "$recording") || die "cannot read $recording"
  [ "$codec" = h264 ] || die "the app recorded $codec instead of h264: $recording"
  recordings=$((recordings + 1))
done < <(find "$saved/Movies" -name '*.mp4' -newer "$started")
[ $recordings -gt 0 ] || die "the smoke test left no recording"
echo "Smoke test passed: $report"

# Without --norsrc the zip gets "._" files, which break the signature for people who use unzip.
ditto -c -k --norsrc "$package" "$out/$name.zip"
(cd "$out" && shasum -a 256 "$name.zip" >SHA256SUMS && cat SHA256SUMS)
