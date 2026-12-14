#!/usr/bin/env bash
# Rebuilds the landing's 3D scene from the drone frames in public/images/landing/wide. Run it
# after scripts/extract-frames.sh, whenever the footage changes:
#
#   scripts/landing-scene/build.sh [work_dir]
#
# Writes (both committed):
#   lib/data/landing-scene.json       the lens, the drone's flight path, and an index into
#   public/images/landing/depth.bin   a small depth image for every key frame
#
# The five steps: follow points through the shot (match.py), work out from them where the
# drone was for every frame (sfm.py), measure how every pixel moves between key frames
# (flow.py), turn that into distance (depth.py), and pack it for the web (export.py). Each
# prints how well it did: look for a median error under about 1px from sfm.py and depth.py.
#
# It relies on the shot being one continuous move past things that mostly stand still.
#
# Requires ffmpeg with libsvtav1, an NVIDIA card with 10 GB or more, and a Python with
#   pip install torch torchvision --index-url https://download.pytorch.org/whl/cu134
#   pip install opencv-python-headless scipy
# (set PYTHON to choose which). Takes about half an hour on an RTX 5060 Ti, and ~7 GB of
# disk in work_dir (default: a temporary folder, removed afterwards).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRAMES="$HERE/../../public/images/landing/wide"
PYTHON="${PYTHON:-python}"
if [[ $# -gt 0 ]]; then
  mkdir -p "$1"; WORK="$(cd "$1" && pwd)"
else
  WORK="$(mktemp -d)"
  trap 'rm -rf -- "${WORK:?}"' EXIT
fi
mkdir -p "$WORK/frames"
export PYTHONDONTWRITEBYTECODE=1 # leave no __pycache__ in the repo
cd "$WORK" # relative paths from here on: they mean the same to bash and to a Windows Python

echo "[1/6] Decoding frames..."
for avif in "$FRAMES"/[0-9]*.avif; do
  png="frames/$(basename "$avif" .avif).png"
  [[ -f "$png" ]] || ffmpeg -v error -i "$avif" "$png"
done
echo "[2/6] Following points through the shot..."; "$PYTHON" "$HERE/match.py" frames .
echo "[3/6] Solving the flight path...";           "$PYTHON" "$HERE/sfm.py" .
echo "[4/6] Measuring motion...";                  "$PYTHON" "$HERE/flow.py" frames flow
echo "[5/6] Solving depth...";                     "$PYTHON" "$HERE/depth.py" . flow depth
echo "[6/6] Packing...";                           "$PYTHON" "$HERE/export.py" . depth
