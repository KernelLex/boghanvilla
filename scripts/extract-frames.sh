#!/usr/bin/env bash
# Builds the home page's scroll-scrubbed landing sequence (components/sections/Hero.tsx)
# from the drone master video:
#
#   scripts/extract-frames.sh <path/to/master.mp4>
#
# The master itself isn't kept in this repo — a 1080p drone master is ~150 MB, over
# GitHub's 100 MB per-file limit. Keep it with the rest of the source photography.
#
# Writes (all committed):
#   public/images/landing/wide/NNN.avif         1920x1080 — desktops, tablets, landscape
#   public/images/landing/tall/NNN.avif         608x1080 centre crop — portrait phones
#   public/images/landing/{wide,tall}/poster.*  first frame at higher quality, as AVIF plus
#                                               a WebP for browsers that can't decode AVIF
#   lib/data/landing-sequence.json              frame count + sizes the component reads
#
# Why AVIF stills rather than a <video>: seeking a video's currentTime on scroll only
# lands on keyframes, so it stutters unless every frame is a keyframe, and an all-intra
# 1080p encode of this shot is >100 MB. AVIF frames at CRF 32 are visually lossless at
# 1:1 here and ~40% smaller than WebP at the same quality. Cloudflare also caps each
# static asset at 25 MiB, which a single video file of this quality would exceed.
#
# Requires ffmpeg built with libsvtav1 and libwebp.
set -euo pipefail

SRC="${1:?Usage: scripts/extract-frames.sh <path/to/master.mp4>}"
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$PROJECT_DIR/public/images/landing"
MANIFEST="$PROJECT_DIR/lib/data/landing-sequence.json"

# Keep every STEP-th source frame. 5 turns the 30 fps, 33.8 s master into 203 frames:
# the whole shot, close enough together that blending neighbours (lib/frameSequence.ts)
# reads as motion blur rather than a double image, for ~15 MB (desktop) / ~7.5 MB (phone).
STEP=5
# 9:16 centre crop of the 1080-high master, for portrait phones. A phone's viewport is
# narrower than 9:16, so this crop holds every pixel the phone would show from the
# full frame anyway, at under a third of the bytes.
TALL_W=608

# Light temporal denoise first (on the full-rate stream, before frames are dropped, so
# it can average neighbours): sensor noise is detail AVIF would otherwise spend bits
# on. Then a warm "golden morning" grade that pulls the flat drone footage toward the
# site's ivory/peach palette without looking filtered.
GRADE="hqdn3d=1.2:1.2:3:3,colortemperature=temperature=5400:mix=0.55,eq=saturation=1.08:contrast=1.02,curves=all='0/0.015 0.25/0.27 0.5/0.545 0.75/0.79 1/1'"

export SVT_LOG=1   # SVT-AV1 prints a config banner per encode otherwise; keep errors only
JOBS=4             # parallel encodes; SVT-AV1 is multi-threaded within each one

WORK="$(mktemp -d)"
trap 'rm -rf -- "${WORK:?}"' EXIT

echo "[1/4] Grading and sampling every ${STEP}th frame..."
ffmpeg -v error -y -i "$SRC" -vf "$GRADE,select='not(mod(n\,$STEP))'" -fps_mode vfr "$WORK/m_%03d.png"
COUNT=$(find "$WORK" -name 'm_*.png' | wc -l | tr -d ' ')
echo "      $COUNT frames"

mkdir -p "$OUT/wide" "$OUT/tall"
rm -f -- "${OUT:?}"/wide/*.avif "${OUT:?}"/wide/*.webp "${OUT:?}"/tall/*.avif "${OUT:?}"/tall/*.webp

# One frame -> its wide and tall AVIF. $1 = master PNG, $2 = output dir, $3 = crop width.
encode_frame() {
  local png=$1 out=$2 tall_w=$3
  local name; name="$(basename "$png" .png)"; name="${name#m_}"
  ffmpeg -v error -y -i "$png" -vf "format=yuv420p" \
    -c:v libsvtav1 -preset 4 -crf 32 "$out/wide/$name.avif"
  # The tall set is shown ~2x upscaled on phones, so it gets a slightly lower CRF.
  ffmpeg -v error -y -i "$png" -vf "crop=$tall_w:1080,format=yuv420p" \
    -c:v libsvtav1 -preset 4 -crf 30 "$out/tall/$name.avif"
}
export -f encode_frame

echo "[2/4] Encoding AVIF frames (wide + tall)..."
find "$WORK" -name 'm_*.png' -print0 | sort -z |
  xargs -0 -P "$JOBS" -I{} bash -c 'encode_frame "$1" "$2" "$3"' _ {} "$OUT" "$TALL_W"

echo "[3/4] Posters (first frame, higher quality, AVIF + WebP fallback)..."
FIRST="$WORK/m_001.png"
ffmpeg -v error -y -i "$FIRST" -vf "format=yuv420p" -c:v libsvtav1 -preset 4 -crf 24 "$OUT/wide/poster.avif"
ffmpeg -v error -y -i "$FIRST" -c:v libwebp -quality 85 -compression_level 6 -preset photo "$OUT/wide/poster.webp"
ffmpeg -v error -y -i "$FIRST" -vf "crop=$TALL_W:1080,format=yuv420p" -c:v libsvtav1 -preset 4 -crf 24 "$OUT/tall/poster.avif"
ffmpeg -v error -y -i "$FIRST" -vf "crop=$TALL_W:1080" -c:v libwebp -quality 85 -compression_level 6 -preset photo "$OUT/tall/poster.webp"

echo "[4/4] Writing $MANIFEST..."
cat > "$MANIFEST" <<JSON
{
  "frameCount": $COUNT,
  "wide": { "width": 1920, "height": 1080 },
  "tall": { "width": $TALL_W, "height": 1080 }
}
JSON

echo "Done: $COUNT frames"
du -sh "$OUT/wide" "$OUT/tall"
