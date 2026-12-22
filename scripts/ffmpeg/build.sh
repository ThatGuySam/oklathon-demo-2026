#!/bin/bash
# Builds StarSpace's own ffmpeg and ffprobe from pinned source, on an Apple silicon Mac.
# Changes local files only; nothing is uploaded.
#
#   build.sh mac|linux|windows                  writes Saved/FFmpeg/starspace-ffmpeg-<version>-<platform>.tar.xz
#   build.sh check mac|linux|windows <folder>   only runs the guards, on an unpacked bundle
#
# Needs Xcode, ninja, pkg-config and Meson 1.12.1. Linux also needs nasm. Windows also needs nasm and cmake.
# MESON=<path> picks a Meson that is not on PATH. JOBS=<number> limits the parallel jobs.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
root=$(cd "$here/../.." && pwd -P)
tag=ffmpeg-9.0.3
repo=https://github.com/ThatGuySam/oklathon-demo-2026

die() {
  echo "build.sh: $*" >&2
  exit 1
}

only_check=
if [ "${1:-}" = check ]; then
  only_check=yes
  shift
fi
target=${1:-}
files=(Licenses/NOTICE.txt Licenses/BUILD.txt Licenses/COPYING.LGPLv2.1 Licenses/LICENSE.md
  Licenses/dav1d-COPYING.txt Licenses/zlib-LICENSE.txt)
case $target in
  mac)
    name=starspace-ffmpeg-9.0.3-r1-macos-arm64
    programs=(ffmpeg ffprobe)
    ;;
  linux)
    name=starspace-ffmpeg-9.0.3-r1-linux-x86_64
    programs=(ffmpeg ffprobe)
    files+=(Licenses/nv-codec-headers-NOTICE.txt Licenses/zig-LICENSE.txt)
    ;;
  windows)
    name=starspace-ffmpeg-9.0.3-r1-windows-x64
    programs=(ffmpeg.exe ffprobe.exe)
    files+=(Licenses/COPYING.MinGW-w64-runtime.txt Licenses/winpthreads-COPYING.txt)
    ;;
  *) die "use: build.sh mac|linux|windows, or build.sh check mac|linux|windows <folder>" ;;
esac

[ "$(uname -sm)" = "Darwin arm64" ] || die "this runs on an Apple silicon Mac only"
# Plain text order, and Apple's tools first, so this Mac's own setup cannot change the result.
export LC_ALL=C PATH="/usr/bin:/bin:$PATH"
unset CFLAGS CPPFLAGS CXXFLAGS LDFLAGS CPATH C_INCLUDE_PATH LIBRARY_PATH PKG_CONFIG_PATH MAKEFLAGS

# --- Guards. They read the finished files, because two of the three systems' programs cannot run here. ---

guard() { # folder
  local folder=$1 file program text configured libraries allowed
  for file in "${programs[@]}" "${files[@]}"; do
    [ -s "$folder/$file" ] || die "guard: $file is missing or empty"
  done
  for program in "${programs[@]}"; do
    text=$(strings -a "$folder/$program")

    grep -q ' license: ' <<<"$text" || die "guard: $program has no licence line"
    if grep ' license: ' <<<"$text" | grep -v 'license: LGPL version 2.1 or later$'; then
      die "guard: $program is not under LGPL 2.1 (line above)"
    fi

    configured=$(grep -e '^--prefix=' <<<"$text") || die "guard: $program has no configure line"
    if grep -oiE '[^ ]*(gpl|version3|nonfree)[^ ]*' <<<"$configured"; then
      die "guard: $program was configured with the option above"
    fi

    case $target in
      mac)
        libraries=$(otool -L "$folder/$program" | sed -n 's/^[[:space:]]\{1,\}\([^ ]*\) (.*/\1/p')
        allowed='^(/usr/lib|/System)/'
        ;;
      linux)
        libraries=$(xcrun llvm-objdump -p "$folder/$program" | awk '$1 == "NEEDED" { print $2 }')
        allowed='^(lib(c|m|dl|rt|pthread)\.so\.[0-9]|ld-linux-x86-64\.so\.2)$'
        ;;
      windows)
        libraries=$(xcrun llvm-objdump -p "$folder/$program" | awk '/DLL Name:/ { print $3 }')
        allowed='^(api-ms-win-crt-[a-z0-9-]+|kernel32|user32|gdi32|advapi32|shell32|shlwapi|ole32|oleaut32|psapi|bcrypt)\.dll$'
        ;;
    esac
    [ -n "$libraries" ] || die "guard: could not read which libraries $program needs"
    if grep -viE "$allowed" <<<"$libraries"; then
      die "guard: $program needs the library above, which is not part of the system"
    fi
  done
  if grep -rlaE '/Users/|/home/|/opt/homebrew' "$folder"; then
    die "guard: the file above holds a path from the computer that built it"
  fi
  echo "Guards passed: files, licence, configure options, system libraries, no local paths"
}

if [ -n "$only_check" ]; then
  [ -d "${2:-}" ] || die "check needs the folder of an unpacked bundle"
  guard "$2"
  exit
fi

# --- Set up ---

needed=(ninja pkg-config)
case $target in
  linux) needed+=(nasm) ;;
  windows) needed+=(nasm cmake) ;;
esac
for tool in "${needed[@]}"; do
  command -v "$tool" >/dev/null || die "$tool is missing. Install it with: brew install $tool"
done
meson=${MESON:-meson}
[ "$("$meson" --version 2>/dev/null)" = 1.12.1 ] || die "Meson 1.12.1 is missing. Make a private copy with:
  python3 -m venv ~/meson && ~/meson/bin/pip install meson==1.12.1
and run this again with MESON=~/meson/bin/meson"
jobs=${JOBS:-$(getconf _NPROCESSORS_ONLN)}

case $root in
  *[[:space:]]*) die "FFmpeg cannot be built below a folder with a space in its name: $root" ;;
esac
out=$root/Saved/FFmpeg
downloads=$out/downloads
work=$out/build-$target
src=$work/src
deps=$work/deps
build=$work/ffmpeg
bundle=$work/bundle
rm -rf "${work:?}"
rm -f "${out:?}/${name:?}.tar.xz"
mkdir -p "$downloads" "$src" "$deps" "$build" "$bundle/Licenses"

run() { # log name, command...
  local log=$work/$1.log
  shift
  "$@" >"$log" 2>&1 || {
    tail -n 30 "$log" >&2
    die "this failed: $1 (full log: $log)"
  }
}

# --- Pinned inputs. Each was at least 7 days old when it was chosen, on 2026-12-22. ---

inputs="
ffmpeg-9.0.3.tar.xz ca9648b3add91f598ae8fecdddc18d8e58adc210efff22fd14a3ed39664aa7da https://ffmpeg.org/releases
dav1d-1.5.5.tar.xz ca96b1d0ba3f01f55de7231d775892b64994ba061aaeeaaa4f662a390b3abf9e https://downloads.videolan.org/pub/videolan/dav1d/1.5.5
zlib-1.4.tar.xz 4f11c512053d7bab8d9e9b89bde3575add3e4c50a383b42ef6cb837035fc5a7c https://zlib.net
nv-codec-headers-11.1.5.4.tar.gz 3651b887e2ada1d71b579b3dea22a7fda74e44919cf70dcff79b5b17fadc2078 https://github.com/FFmpeg/nv-codec-headers/releases/download/n11.1.5.4
zig-aarch64-macos-0.17.1.tar.xz 75f1bc7a1e9852f17ec9a0c1895f767c4ec56d46bc8a834920eece1d0359dd8d https://ziglang.org/download/0.17.1
llvm-mingw-20261202-ucrt-macos-universal.tar.xz cbf33e0d169989c45f250c01e22f6db85471def1c53474a9b408419de2f2e4fa https://github.com/mstorsjo/llvm-mingw/releases/download/20261202
"
used=

matches() { # file, SHA-256
  [ -f "$1" ] && [ "$(shasum -a 256 "$1" | cut -d' ' -f1)" = "$2" ]
}

get() { # name of a pinned input. Downloads it if needed and unpacks it into $src.
  local input=$1 file=$downloads/$1 sha address url
  read -r sha address < <(awk -v input="$input" '$1 == input { print $2, $3 }' <<<"$inputs")
  # The second address is our own copy, because zlib.net removes old versions.
  for url in "$address/$input" "$repo/releases/download/$tag/$input"; do
    if matches "$file" "$sha"; then break; fi
    rm -f "${file:?}"
    echo "Downloading $url"
    curl -fL --silent --show-error --retry 3 --proto '=https' -o "$file" "$url" || true
  done
  if ! matches "$file" "$sha"; then
    rm -f "${file:?}"
    die "could not get $input with the pinned SHA-256"
  fi
  tar -xf "$file" -C "$src"
  used+="$input
  SHA-256 $sha
  $address/$input
"
}

get ffmpeg-9.0.3.tar.xz
get dav1d-1.5.5.tar.xz
get zlib-1.4.tar.xz

# --- Compiler and libraries for each system. The result is $toolchain, $devices, $system and $compiler. ---

build_dav1d() { # extra Meson options
  run dav1d-setup "$meson" setup "$work/dav1d" "$src/dav1d-1.5.5" "--prefix=$deps" --libdir=lib \
    --default-library=static --buildtype=release -Db_ndebug=true -Denable_tools=false -Denable_tests=false "$@"
  run dav1d ninja -C "$work/dav1d" -j "$jobs" install
}

echo "Building the libraries"
patch=none
remark="The Mac programs use the zlib that comes with macOS. The zlib archive only provides the licence text."
case $target in
  mac)
    export MACOSX_DEPLOYMENT_TARGET=14.0
    oldest=-mmacosx-version-min=14.0
    CC=/usr/bin/clang CFLAGS="-arch arm64 $oldest" LDFLAGS="-arch arm64 $oldest" build_dav1d
    compiler=$(/usr/bin/clang --version | head -n 1)
    toolchain=(--cc=/usr/bin/clang --arch=arm64 --target-os=darwin "--extra-cflags=$oldest" "--extra-ldflags=$oldest")
    devices=(--disable-avdevice)
    system=(--enable-videotoolbox "--enable-encoder=rawvideo,h264_videotoolbox,mpeg4")
    ;;

  linux)
    get nv-codec-headers-11.1.5.4.tar.gz
    get zig-aarch64-macos-0.17.1.tar.xz
    zig=$src/zig-aarch64-macos-0.17.1/zig
    export ZIG_GLOBAL_CACHE_DIR="$work/zig-cache" ZIG_LOCAL_CACHE_DIR="$work/zig-cache"
    mkdir "$work/bin" "$work/zlib"
    # Short names keep local paths out of the programs. Zig traps undefined behaviour unless told not to.
    printf '#!/bin/sh\nexec "%s" cc -target x86_64-linux-gnu.2.28 -fno-sanitize=undefined "$@"\n' "$zig" >"$work/bin/lcc"
    printf '#!/bin/sh\nexec "%s" ar "$@"\n' "$zig" >"$work/bin/lar"
    printf '#!/bin/sh\nexec "%s" ranlib "$@"\n' "$zig" >"$work/bin/lranlib"
    printf '#!/bin/sh\nexec xcrun llvm-nm "$@"\n' >"$work/bin/lnm"
    chmod +x "$work/bin/"*
    export PATH="$work/bin:$PATH"
    (
      cd "$work/zlib"
      CC=lcc AR=lar RANLIB=lranlib CFLAGS="-O2 -fPIC" \
        run zlib-setup "$src/zlib-1.4/configure" "--prefix=$deps" --static --uname=Linux
      run zlib make -j "$jobs" install
    )
    cat >"$work/cross.txt" <<'CROSS'
[binaries]
c = 'lcc'
ar = 'lar'
nasm = 'nasm'
[host_machine]
system = 'linux'
cpu_family = 'x86_64'
cpu = 'x86_64'
endian = 'little'
CROSS
    build_dav1d --cross-file "$work/cross.txt"
    run nv-codec-headers make -C "$src/nv-codec-headers-11.1.5.4" "PREFIX=$deps" install
    compiler="Zig $("$zig" version), for glibc 2.28 or newer"
    toolchain=(--enable-cross-compile --cc=lcc --ar=lar --ranlib=lranlib --nm=lnm --disable-stripping
      --arch=x86_64 --target-os=linux --pkg-config=pkg-config --extra-ldflags=-s)
    devices=(--enable-avdevice --enable-indev=v4l2)
    system=(--enable-ffnvcodec --enable-nvenc "--enable-encoder=rawvideo,h264_nvenc,mpeg4")
    remark="After configure, HAVE_SYSCTL was set to 0 in config.h, because Zig does not have that header."
    ;;

  windows)
    get llvm-mingw-20261202-ucrt-macos-universal.tar.xz
    triple=x86_64-w64-mingw32
    mingw=$src/llvm-mingw-20261202-ucrt-macos-universal
    export PATH="$mingw/bin:$PATH"
    run zlib-setup cmake -G Ninja -S "$src/zlib-1.4" -B "$work/zlib" -DCMAKE_SYSTEM_NAME=Windows \
      "-DCMAKE_C_COMPILER=$triple-clang" "-DCMAKE_RC_COMPILER=$triple-windres" -DCMAKE_BUILD_TYPE=Release \
      "-DCMAKE_INSTALL_PREFIX=$deps" -DZLIB_BUILD_SHARED=OFF -DZLIB_BUILD_TESTING=OFF
    run zlib cmake --build "$work/zlib" -j "$jobs" --target install
    [ -f "$deps/lib/libz.a" ] || cp "$deps"/lib/libz*.a "$deps/lib/libz.a"
    cat >"$work/cross.txt" <<CROSS
[binaries]
c = '$triple-clang'
ar = '$triple-ar'
strip = '$triple-strip'
nasm = 'nasm'
[host_machine]
system = 'windows'
cpu_family = 'x86_64'
cpu = 'x86_64'
endian = 'little'
CROSS
    build_dav1d --cross-file "$work/cross.txt"
    patch=dshow-no-microphone.patch
    run patch patch -d "$src/ffmpeg-9.0.3" -p1 -i "$here/$patch"
    compiler=$("$triple-clang" --version | head -n 1)
    # Without the last linker option, the time of the build goes into the programs.
    toolchain=(--enable-cross-compile "--cross-prefix=$triple-" "--cc=$triple-clang" --arch=x86_64
      --target-os=mingw32 --pkg-config=pkg-config "--extra-ldflags=-static -s -Wl,--no-insert-timestamp")
    devices=(--enable-avdevice --enable-indev=dshow)
    # h264_mf does not compile without d3d11va.
    system=(--enable-mediafoundation --enable-d3d11va "--enable-encoder=rawvideo,h264_mf,mpeg4")
    remark="zlib is linked in."
    ;;
esac

# --- FFmpeg: everything StarSpace asks for, and nothing else ---

# The demuxers cover the 16 file types in the app's picker. There are no sound decoders: the app has no sound.
decoders=h264,hevc,vvc,vp8,vp9,libdav1d,mpeg1video,mpeg2video,mpeg4,h263,h263i,h263p,flv,msmpeg4v1,msmpeg4v2,msmpeg4v3
decoders+=,wmv1,wmv2,wmv3,vc1,theora,vp3,vp4,vp5,vp6,vp6a,vp6f,svq1,svq3,cinepak,indeo2,indeo3,indeo4,indeo5
decoders+=,msvideo1,msrle,rpza,smc,qtrle,cljr,prores,dnxhd,cfhd,hap,dxv,notchlc,apv,hq_hqa,hqx,speedhq,dvvideo
decoders+=,mjpeg,mjpegb,jpeg2000,png,gif,tiff,targa,ffv1,ffvhuff,huffyuv,hymt,utvideo,lagarith,magicyuv
decoders+=,sheervideo,flashsv,flashsv2,tscc,tscc2,zmbv,fraps,rawvideo,v210,v210x,v308,v408,v410,r10k,r210
decoders+=,yuv4,ayuv,y41p,pdv
parsers=h264,hevc,vvc,av1,vp8,vp9,vp3,mpegvideo,mpeg4video,h263,vc1,dnxhd,prores,mjpeg,jpeg2000,png,gif
parsers+=,dvd_nav,dvbsub,dvdsub,aac,aac_latm,ac3,mpegaudio,opus,vorbis,flac,dca,mlp

echo "Building FFmpeg"
# Order matters: --disable-everything cancels every --enable-encoder or --enable-indev before it.
# Never put a local path in these options. FFmpeg stores them in the program.
options=(--prefix=/ "${toolchain[@]}"
  --disable-everything --disable-autodetect --disable-network --disable-doc --disable-debug "${devices[@]}"
  --disable-ffplay --enable-ffmpeg --enable-ffprobe --disable-shared --enable-static
  --enable-zlib --enable-libdav1d --pkg-config-flags=--static
  "--enable-demuxer=mov,matroska,avi,mpegts,mpegps,mpegvideo,asf,flv,ogg,mxf,gif,dv,rawvideo"
  "--enable-decoder=$decoders" "--enable-parser=$parsers"
  "--enable-filter=scale,pad,setsar,fps,format" "--enable-muxer=rawvideo,mp4" "--enable-protocol=file,pipe"
  "${system[@]}")
export PKG_CONFIG_LIBDIR="$deps/lib/pkgconfig"
cd "$build"
run configure "$src/ffmpeg-9.0.3/configure" "${options[@]}"
if [ "$target" = linux ]; then
  # glibc 2.28 has sysctl() but Zig's headers do not. FFmpeg only uses it as a second way to count processors.
  sed -i.bak 's/^#define HAVE_SYSCTL 1/#define HAVE_SYSCTL 0/' config.h
  grep -q '^#define HAVE_SYSCTL 0' config.h || die "could not turn HAVE_SYSCTL off"
fi
run make make -j "$jobs" "${programs[@]}"

# --- Bundle ---

install -m 755 "${programs[@]}" "$bundle/"
licenses=$bundle/Licenses
cp "$src/ffmpeg-9.0.3/COPYING.LGPLv2.1" "$src/ffmpeg-9.0.3/LICENSE.md" "$licenses/"
cp "$src/dav1d-1.5.5/COPYING" "$licenses/dav1d-COPYING.txt"
cp "$src/zlib-1.4/LICENSE" "$licenses/zlib-LICENSE.txt"
case $target in
  linux)
    # The project has no licence file. Each header starts with its own notice.
    for header in "$src"/nv-codec-headers-11.1.5.4/include/ffnvcodec/*.h; do
      echo "${header##*/}"
      sed '/\*\//q' "$header"
      echo
    done >"$licenses/nv-codec-headers-NOTICE.txt"
    cp "$src/zig-aarch64-macos-0.17.1/LICENSE" "$licenses/zig-LICENSE.txt"
    ;;
  windows)
    cp "$mingw/$triple/share/mingw32/COPYING.MinGW-w64-runtime.txt" "$licenses/"
    cp "$mingw/$triple/share/mingw32/COPYING.winpthreads.txt" "$licenses/winpthreads-COPYING.txt"
    ;;
esac
cat >"$licenses/NOTICE.txt" <<NOTICE
StarSpace plays and records video with two separate programs, ffmpeg and ffprobe.

This software uses libraries from the FFmpeg project under the LGPLv2.1.
FFmpeg belongs to its authors, not to StarSpace: https://ffmpeg.org
The licence is in COPYING.LGPLv2.1. You may change these programs and use your own build.

The exact source code, our build scripts and our patch are here:
$repo/releases/tag/$tag
BUILD.txt lists the versions and settings.

This software is based in part on the work of the Independent JPEG Group.
StarSpace did not change FFmpeg's JPEG files.

The licences of the other parts are in this folder too.
NOTICE
cat >"$licenses/BUILD.txt" <<BUILD
$name

Downloads used:

$used
Our own copies of the source archives, the build scripts and the patch:
$repo/releases/tag/$tag

Built on a Mac with scripts/ffmpeg/build.sh $target
Compiler: $compiler
Patch: $patch
$remark

FFmpeg was configured with:

configure $(sed -n 's/^#define FFMPEG_CONFIGURATION "\(.*\)"$/\1/p' config.h)
BUILD
chmod 644 "$licenses/"*

guard "$bundle"

# A fixed date, owner and order, so the same source gives the same file. No account name goes in.
cd "$bundle"
TZ=UTC touch -t 202612220000 "${programs[@]}" "${files[@]}"
COPYFILE_DISABLE=1 tar -cJf "$work/$name.tar.xz" --format ustar --no-xattrs --uid 0 --gid 0 --uname root --gname root \
  --options xz:compression-level=9 "${programs[@]}" "${files[@]}"
mv "$work/$name.tar.xz" "$out/$name.tar.xz"
echo "Wrote $out/$name.tar.xz"
echo "Its line for scripts/ffmpeg/SHA256SUMS:"
(cd "$out" && shasum -a 256 "$name.tar.xz")
