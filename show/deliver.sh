#!/usr/bin/env bash
# Encode the finished frames into the delivery files and check that they decode.
# usage: show/deliver.sh WORK_DIR   (holds visual/ and render/)
set -euo pipefail
work=$1
out=$work/final
mkdir -p "$out"
tags=(-colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv)
x264=(-threads "${THREADS:-0}" -c:v libx264 -preset slow -pix_fmt yuv420p -movflags +faststart -an "${tags[@]}")

frames=$(find "$work/render" -name '?????.png' 2>/dev/null | wc -l)
if [ "$frames" -eq 960 ]; then
  ffmpeg -v error -y -framerate 30 -i "$work/render/%05d.png" \
    -vf "scale=out_color_matrix=bt709:out_range=tv" -crf 15 "${x264[@]}" "$out/starspace46-3d-projection.mp4"
else
  echo "3D render has $frames of 960 frames. Encoding the wall files only." >&2
fi
ffmpeg -v error -y -i "$work/visual/front.mkv" -crf 15 "${x264[@]}" "$out/starspace46-wall-front.mp4"
ffmpeg -v error -y -i "$work/visual/front.mkv" -vf "scale=1920:1080:flags=lanczos,setsar=1" -crf 14 "${x264[@]}" \
  "$out/starspace46-wall-front-1080p-cornerpin.mp4"
ffmpeg -v error -y -i "$work/visual/side.mkv" -crf 15 "${x264[@]}" "$out/starspace46-wall-side.mp4"

"${PYTHON:-python3}" "$(dirname "$0")/align.py" "$out"

for f in "$out"/*.mp4; do
  ffmpeg -v error -xerror -i "$f" -f null -
  ffprobe -v error -count_frames -select_streams v -show_entries \
    stream=codec_name,width,height,r_frame_rate,nb_read_frames,pix_fmt:format=duration,size -of csv=p=0 "$f" | tr '\n' ' '
  echo "$(basename "$f")"
done
(cd "$out" && sha256sum ./*.mp4 > SHA256SUMS)
