"""Step 5: pack the flight path and the depth maps for the web.

usage: python export.py <work_dir> <depth_dir>
Writes lib/data/landing-scene.json and public/images/landing/depth.bin (one small AVIF per key frame, end to end).
"""
import json
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import torch
import torch.nn.functional as F
from scipy.spatial.transform import Rotation

from common import H, KEYS, ROOT, W

STEP = 4      # spacing of the depth grid, pixels. 8 looks almost the same; 2 is no better.
REACH = 8     # each grid point looks at this many pixels around it...
FRONT = 0.8   # ...and takes nearly the closest surface there, so outlines of what's in front stay whole
CRF = 20      # AVIF quality of the depth images


def grid(inverse_depth):
    x = F.pad(inverse_depth[None, None], (REACH // 2,) * 4, mode='replicate')
    around = F.unfold(x, REACH, stride=STEP)  # (1, REACH * REACH, points)
    return torch.quantile(around, FRONT, dim=1).view(H // STEP + 1, W // STEP + 1)


def encode(values):
    h, w = values.shape
    v = np.pad(values, ((0, h % 2), (0, w % 2)), mode='edge')  # yuv420p needs even sizes
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, 'depth.avif')
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', f'{v.shape[1]}x{v.shape[0]}', '-i', '-',
                        '-vf', 'scale=out_range=full,format=yuv420p', '-color_range', 'pc',
                        '-c:v', 'libsvtav1', '-preset', '4', '-crf', str(CRF), path],
                       input=v.tobytes(), check=True, env={**os.environ, 'SVT_LOG': '1'})
        with open(path, 'rb') as f:
            return f.read()


def main():
    work, depth = sys.argv[1:3]
    cams = np.load(f'{work}/cams.npz')
    turn = Rotation.from_matrix(cams['R']).as_quat()  # x, y, z, w
    place = -np.einsum('nij,ni->nj', cams['R'], cams['t'])

    images, spans = [], []
    for i in KEYS:
        g = grid(torch.from_numpy(np.load(f'{depth}/{i + 1:03d}.npy')).cuda())
        lo, hi = torch.quantile(g.flatten(), torch.tensor([0.0005, 0.9995], device='cuda')).tolist()
        spans.append([round(lo, 5), round(hi, 5)])
        images.append(((g - lo) / (hi - lo) * 255).round().clamp(0, 255).byte().cpu().numpy())
    with ThreadPoolExecutor(8) as pool:
        blobs = list(pool.map(encode, images))

    ends = np.cumsum([len(b) for b in blobs]).tolist()
    scene = {
        'lens': [round(float(v), 5) for v in cams['k']],
        'step': STEP,
        'path': [[round(float(v), 6) for v in (*q, *c)] for q, c in zip(turn, place)],
        'depth': {i: [end - len(b), end, *span] for i, b, end, span in zip(KEYS, blobs, ends, spans)},
    }
    with open(f'{ROOT}/public/images/landing/depth.bin', 'wb') as f:
        f.write(b''.join(blobs))
    with open(f'{ROOT}/lib/data/landing-scene.json', 'w', newline='\n') as f:
        json.dump(scene, f, separators=(',', ':'))
        f.write('\n')
    print(f'{len(blobs)} depth images, {ends[-1] / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
