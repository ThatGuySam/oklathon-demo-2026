#!/bin/bash
# Builds the standalone Linux app with FFmpeg inside, tests it and compresses it. Nothing is uploaded.
# Runs on x86_64 Linux with an NVIDIA graphics card and Unreal Engine 5.9 for Linux in UE_ROOT.
# Also needs cmake 3.28 or newer, a C++ compiler, python3 and readelf.
# The test opens no window. Words after the script name go to Unreal's build command.
# Output: Saved/Release/<version>/StarSpace-<version>-linux-x86_64.tar.gz and SHA256SUMS
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
version=$(sed -n 's/^ProjectVersion=//p' "$root/Config/DefaultGame.ini")

die() {
  echo "package-linux.sh: $*" >&2
  exit 1
}

[ "$(uname -sm)" = "Linux x86_64" ] || die "this runs on x86_64 Linux only"
[ -n "$version" ] || die "set ProjectVersion in Config/DefaultGame.ini"
engine=${UE_ROOT:-}
[ -x "$engine/Engine/Build/BatchFiles/RunUAT.sh" ] || die "set UE_ROOT to the folder of Unreal Engine 5.9"
engine=$(cd "$engine" && pwd -P)
# The checks at the end need these. Unreal builds for a long time before them.
for tool in cmake c++ python3 readelf; do
  command -v "$tool" >/dev/null || die "install $tool first"
done
cmake=$(cmake --version | sed -n '1s/[^0-9]*//p')
printf '%s\n' 3.28 "$cmake" | sort -VC || die "the tests need cmake 3.28 or newer, and this is $cmake"
name=StarSpace-$version-linux-x86_64
out=$root/Saved/Release/$version
stage=$root/Saved/Release/stage
package=$stage/StarSpace # what the archive holds
app=$package/StarSpace   # Unreal's folder for the project
tools=$app/Binaries/ThirdParty/FFmpeg/Linux

rm -rf "$stage" "$out/$name.tar.gz" "$out/SHA256SUMS"
mkdir -p "$stage" "$out"
"$root/scripts/ffmpeg/fetch.sh" linux

"$engine/Engine/Build/BatchFiles/RunUAT.sh" BuildCookRun \
  "-project=$root/StarSpace.uproject" -target=StarSpace \
  -platform=Linux -clientconfig=Shipping \
  -build -cook -stage -pak -package -archive "-archivedirectory=$stage/unreal" \
  -nodebuginfo -utf8output -unattended -nop4 "$@"

[ -f "$stage/unreal/Linux/StarSpace.sh" ] || die "Unreal finished without an app in $stage/unreal"
mv "$stage/unreal/Linux" "$package"
rm -f "$package"/Manifest_*.txt # Unreal's own list of what it copied

mkdir -p "$(dirname "$tools")" "$package/Licenses"
cp -R "$root/Binaries/ThirdParty/FFmpeg/Linux" "$tools"
cp -R "$engine/Engine/Source/ThirdParty/Licenses" "$package/Licenses/Unreal"
find "$package/Licenses/Unreal" -name '*.tps' -delete
cp "$root/Packaging/LICENSE.txt" "$package/"
game=$app/Binaries/Linux/StarSpace-Linux-Shipping
chmod 755 "$package/StarSpace.sh" "$game" "$tools/ffmpeg" "$tools/ffprobe"
# Unreal writes the engine's folder into the program, for its own developer tools. That can name this computer or
# its user. The replacement has the same length, so nothing else in the program moves.
LC_ALL=C sed -i "s|$engine|${engine//[!\/]/_}|g" "$game"

# Check the finished package, because a mistake here only shows on someone else's computer.
python3 "$root/scripts/check-package.py" "$package" "$HOME" "$root" "$engine"
if find "$package" -name '*.debug' -o -name '*.sym' -o -name '*.psym' | grep .; then
  die "debug files do not belong in the package"
fi
# Every desktop Linux has glibc, and libgcc_s, which glibc's own packages require. Unreal's ONNX Runtime also needs
# libstdc++, which the Mesa graphics drivers bring. Anything else must come with the app.
system='ld-linux-x86-64\.so\.2|lib(c|m|dl|rt|pthread|util|resolv|gcc_s|stdc\+\+)\.so\.[0-9]+'
missing=
while IFS= read -r file; do
  [ "$(head -c 5 "$file")" != INPUT ] || continue # Epic's libmsquic.so is a line of text that names the real file
  needed=$(readelf -d "$file" | sed -n 's/.*(NEEDED).*\[\(.*\)\]/\1/p') || die "readelf cannot read $file"
  for library in $needed; do
    [[ $library =~ ^($system)$ ]] || [ -n "$(find "$package" -name "$library" -print -quit)" ] ||
      missing+=" $(basename "$file") needs $library."
  done
done < <(printf '%s\n' "$game" "$tools/ffmpeg" "$tools/ffprobe" && find "$package" -name '*.so' -o -name '*.so.*')
[ -z "$missing" ] || die "other computers may not have every library.$missing"
cmake -S "$root/tests" -B "$stage/native" "-DTOOLS=$tools"
cmake --build "$stage/native"
ctest --test-dir "$stage/native" --output-on-failure

"$package/StarSpace.sh" -StarSmoke -RenderOffScreen -ResX=1600 -ResY=900 "-UserDir=$stage/smoke/" ||
  die "the smoke test failed. See $stage/smoke"
report=$(find "$stage/smoke" -name result.txt -print -quit)
[ -n "$report" ] || die "the smoke test ended without a report"
[ "$(sed -n 1p "$report")" = PASS ] || die "the smoke test failed: $report"
# Without H.264 the app still records and passes, but some browsers cannot play those files.
# The app chooses again for every recording, so look at each one.
recordings=0
while IFS= read -r recording; do
  codec=$("$tools/ffprobe" -v error -show_entries stream=codec_name -of csv=p=0 "$recording") || die "cannot read $recording"
  [ "$codec" = h264 ] || die "the app recorded $codec instead of h264: $recording"
  recordings=$((recordings + 1))
done < <(find "$stage/smoke" -name '*.mp4')
[ $recordings -gt 0 ] || die "the smoke test left no recording"
echo "Smoke test passed: $report"

# Without the owner options the archive would name the account that built it.
tar -C "$stage" --owner=0 --group=0 --numeric-owner -czf "$out/$name.tar.gz" StarSpace
(cd "$out" && sha256sum "$name.tar.gz" >SHA256SUMS && cat SHA256SUMS)
