#!/bin/bash
# Rebuilds Content/Materials from make_materials.py. Changes local files only.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd -P)
engine=${UE_ROOT:-/Users/Shared/Epic Games/UE_5.9}
log=$root/Saved/Logs/make-materials.log

"$engine/Engine/Binaries/Mac/UnrealEditor-Cmd" "$root/StarSpace.uproject" \
  -run=pythonscript "-script=$root/scripts/unreal/make_materials.py" \
  -EnablePlugins=PythonScriptPlugin,EditorScriptingUtilities \
  -unattended -AllowCommandletRendering -nosplash "-AbsLog=$log" >/dev/null 2>&1 || true

# The commandlet's exit code does not cover Python errors, so count the saved assets.
saved=$(grep -c 'STAR_MATERIAL_SAVED' "$log" || true)
if [ "$saved" -ne 2 ]; then
  grep -E 'Error|Traceback' "$log" | tail -20 >&2
  echo "Expected 2 saved materials, got $saved. See $log" >&2
  exit 1
fi
ls -l "$root/Content/Materials"
