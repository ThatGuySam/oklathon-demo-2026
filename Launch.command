#!/bin/bash
# Builds and runs StarSpace. Double-click in Finder, or see --help.
# Must stay compatible with the bash 3.2 that ships with macOS.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: Launch.command [--check | --build | --editor] [--] [flags...]

  (no mode)   Check, build, then run StarSpace in a 1440x810 window
  --check     Check prerequisites only
  --build     Check and build, without launching
  --editor    Check, build, then open the project in Unreal Editor
  --help      Show this help

Other flags go to UnrealEditor, or to the build tool with --build.
Everything after -- is forwarded unchanged.

UE_ROOT selects the engine (default: /Users/Shared/Epic Games/UE_5.9).
EOF
}

say() { printf '==> %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

PROBLEMS=0
ok() { printf '  ok    %s\n' "$*"; }
problem() {
  printf '  FAIL  %s\n' "$*" >&2
  PROBLEMS=$((PROBLEMS + 1))
}

# --- Arguments ---------------------------------------------------------------

MODE=game
FORWARD=()

set_mode() {
  [ "$MODE" = game ] || die "Use only one of --check, --build and --editor."
  MODE=$1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --check)   set_mode check ;;
    --build)   set_mode build ;;
    --editor)  set_mode editor ;;
    --help|-h) usage; exit 0 ;;
    --)        shift; FORWARD+=("$@"); break ;;
    --*)       usage >&2; die "Unknown option: $1 (put it after -- to forward it)" ;;
    *)         FORWARD+=("$1") ;;
  esac
  shift
done

if [ "$MODE" = check ] && [ ${#FORWARD[@]} -gt 0 ]; then
  die "--check takes no other flags."
fi

# --- Paths -------------------------------------------------------------------

SELF=${BASH_SOURCE[0]}
while [ -L "$SELF" ]; do
  LINK=$(readlink "$SELF")
  case "$LINK" in
    /*) SELF=$LINK ;;
    *)  SELF=$(dirname "$SELF")/$LINK ;;
  esac
done
ROOT=$(cd "$(dirname "$SELF")" && pwd -P)
PROJECT=$ROOT/StarSpace.uproject

UE_ROOT=${UE_ROOT:-/Users/Shared/Epic Games/UE_5.9}
UE_ROOT=${UE_ROOT%/}
BUILD_SH=$UE_ROOT/Engine/Build/BatchFiles/Mac/Build.sh
EDITOR_APP=$UE_ROOT/Engine/Binaries/Mac/UnrealEditor.app
EDITOR_BIN=$EDITOR_APP/Contents/MacOS/UnrealEditor
XCRUN=/usr/bin/xcrun
FFMPEG_DIR=$ROOT/Binaries/ThirdParty/FFmpeg/Mac   # StarSpace looks nowhere else.

# --- Checks ------------------------------------------------------------------

check_project() {
  if [ -f "$PROJECT" ]; then
    ok "Project: $PROJECT"
  else
    problem "Project not found: $PROJECT (Launch.command belongs in the repo root)"
  fi
}

check_engine() {
  if [ ! -d "$UE_ROOT" ]; then
    problem "Unreal Engine not found: $UE_ROOT (set UE_ROOT if it is elsewhere)"
    return
  fi

  # Epic stages downloads in these directories and empties them when it finishes.
  local dir pending
  for dir in "$UE_ROOT/.egstore/bps" "$UE_ROOT/.egstore/Pending"; do
    [ -d "$dir" ] || continue
    if ! pending=$(find "$dir" -type f ! -name .DS_Store -print -quit 2>&1); then
      problem "Cannot read Epic's install state: $pending"
      return
    elif [ -n "$pending" ]; then
      problem "Unreal Engine is still installing or updating. Finish it in the Epic Games Launcher. Pending file: $pending"
      return
    fi
  done

  local version_file=$UE_ROOT/Engine/Build/Build.version major minor
  if [ ! -f "$version_file" ]; then
    problem "Unreal Engine install is incomplete, missing: $version_file"
    return
  fi
  major=$(sed -n 's/.*"MajorVersion"[^0-9]*\([0-9][0-9]*\).*/\1/p' "$version_file")
  minor=$(sed -n 's/.*"MinorVersion"[^0-9]*\([0-9][0-9]*\).*/\1/p' "$version_file")
  if [ "$major.$minor" != 5.9 ]; then
    problem "StarSpace needs Unreal Engine 5.9, found $major.$minor in $UE_ROOT"
    return
  fi

  local file
  for file in "$BUILD_SH" "$EDITOR_BIN"; do
    if [ ! -x "$file" ]; then
      problem "Unreal Engine install is incomplete, missing or not executable: $file"
      return
    fi
  done
  ok "Unreal Engine $major.$minor: $UE_ROOT"
}

# check_tool NAME HINT COMMAND...: the command must run and exit 0.
check_tool() {
  local name=$1 hint=$2 output
  shift 2
  if output=$("$@" 2>&1); then
    ok "$name: $(printf '%s\n' "$output" | sed -n 1p)"
  else
    problem "$name is not working. $hint"
    printf '%s\n' "$output" | sed 's/^/          /' >&2
  fi
}

# Prints the PID of an Unreal Editor process that has this project open.
# Open files are checked too, because a project opened from Finder or the
# project browser may not appear in the process arguments.
running_pid() {
  local pid comm args files
  while read -r pid comm; do
    case "${comm##*/}" in
      UnrealEditor*) ;;
      *) continue ;;
    esac
    args=$(ps -ww -p "$pid" -o args= 2>/dev/null || true)
    files=$(lsof -a -p "$pid" -Fn 2>/dev/null || true)
    case "$args" in
      *"$PROJECT"*) echo "$pid"; return ;;
    esac
    case "$files" in
      *"n$ROOT/"*) echo "$pid"; return ;;
    esac
  done < <(ps -axww -o pid=,comm=)
}

check_not_running() {
  local pid
  pid=$(running_pid)
  if [ -n "$pid" ]; then
    problem "StarSpace is already running (PID $pid). Quit it first."
  else
    ok "StarSpace is not already running"
  fi
}

say "Checking prerequisites"
check_project
check_engine
check_tool "Metal compiler" \
  "Install Xcode, select it with xcode-select, then run: xcodebuild -downloadComponent MetalToolchain" \
  "$XCRUN" metal --version
for TOOL in ffmpeg ffprobe; do
  check_tool "$TOOL" "Get it with: scripts/ffmpeg/fetch.sh mac" "$FFMPEG_DIR/$TOOL" -version
done
check_not_running

[ "$PROBLEMS" -eq 0 ] || die "$PROBLEMS check(s) failed. Nothing was built or launched."

if [ "$MODE" = check ]; then
  say "Ready"
  exit 0
fi

# --- Build -------------------------------------------------------------------

BUILD_ARGS=(StarSpaceEditor Mac Development "-Project=$PROJECT" -WaitMutex)
if [ "$MODE" = build ]; then
  BUILD_ARGS+=(${FORWARD[@]+"${FORWARD[@]}"})
fi

say "Building StarSpaceEditor"
STATUS=0
"$BUILD_SH" "${BUILD_ARGS[@]}" || STATUS=$?
if [ "$STATUS" -ne 0 ]; then
  printf '\nERROR: Build failed (exit %s). See the output above.\n' "$STATUS" >&2
  exit "$STATUS"
fi

if [ "$MODE" = build ]; then
  say "Build finished"
  exit 0
fi

# --- Launch ------------------------------------------------------------------

# Another launcher may have started StarSpace while this one was building.
PID=$(running_pid)
[ -z "$PID" ] || die "StarSpace started while this build was running (PID $PID)."

# Unreal uses the first match for a repeated -Key=Value flag, so forwarded flags
# go before the defaults to override them.
# Installed engine builds otherwise log to ~/Library/Logs.
RUN_ARGS=("$PROJECT" ${FORWARD[@]+"${FORWARD[@]}"} "-AbsLog=$ROOT/Saved/Logs/StarSpace.log")
if [ "$MODE" = game ]; then
  WINDOW_FLAG=-windowed
  for ARG in ${FORWARD[@]+"${FORWARD[@]}"}; do
    case "$ARG" in
      # Unreal prefers -windowed when both are present.
      -[Ff][Uu][Ll][Ll][Ss][Cc][Rr][Ee][Ee][Nn]) WINDOW_FLAG= ;;
    esac
  done
  RUN_ARGS+=(-game ${WINDOW_FLAG:+"$WINDOW_FLAG"} -ResX=1440 -ResY=810 -NoSplash)
fi

for ARG in ${FORWARD[@]+"${FORWARD[@]}"}; do
  case "$ARG" in
    # Unreal ignores a requested exit status on macOS, so the verdict comes from the
    # report, which must be newer than this run.
    -[Ss][Tt][Aa][Rr][Ss][Mm][Oo][Kk][Ee])
      say "Running the StarSpace smoke test"
      STARTED=$(mktemp -t starspace)
      STATUS=0
      "$EDITOR_BIN" "${RUN_ARGS[@]}" || STATUS=$?
      RESULT=$(find "$ROOT/Saved/StarSmoke" -name result.txt -newer "$STARTED" -print -quit 2>/dev/null || true)
      rm -f "$STARTED"
      [ -n "$RESULT" ] || die "The smoke test ended without a report (exit $STATUS)."
      [ "$(sed -n 1p "$RESULT")" = PASS ] || die "The smoke test failed: $RESULT"
      say "Smoke test passed: $RESULT"
      exit "$STATUS"
      ;;
  esac
done

# macOS checks the camera permission of the app that started the process. Terminal
# declares no camera use, so open the bundle to make UnrealEditor.app responsible.
say "Launching StarSpace (quit it with Command-Q)"
exec /usr/bin/open -n -W -a "$EDITOR_APP" --args "${RUN_ARGS[@]}"
