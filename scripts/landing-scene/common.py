"""What the steps of build.sh share: the size of the footage, and which of its frames are key frames."""
import json
import os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
with open(os.path.join(ROOT, 'lib/data/landing-sequence.json')) as f:
    _manifest = json.load(f)
W, H = _manifest['wide']['width'], _manifest['wide']['height']
FRAMES = _manifest['frameCount']
KEYS = sorted({*range(0, FRAMES, _manifest['keyEvery']), FRAMES - 1})  # indices, from 0
