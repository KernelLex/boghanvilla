"""Step 3: how every pixel moves between key frames, with torchvision's pretrained RAFT.

usage: python flow.py <frames_dir> <flow_dir>      (picks up where it left off)
Saves key i -> key j as int16 pixels*64, for the neighbours 1 and 3 keys away on each side.
The frames between keys aren't read: compare the finished scene with them to judge it.
"""
import os
import sys
import time

import numpy as np
import torch
from torchvision.io import read_image
from torchvision.models.optical_flow import Raft_Large_Weights, raft_large

from common import KEYS as K

STEPS = (1, 3)


def main():
    frames, out = sys.argv[1:3]
    os.makedirs(out, exist_ok=True)
    net = raft_large(weights=Raft_Large_Weights.DEFAULT).cuda().eval()
    cache = {}

    def load(i):
        if i not in cache:
            cache[i] = read_image(f'{frames}/{i + 1:03d}.png').cuda()[None].float() / 127.5 - 1
            for old in [c for c in cache if c < i - 12]:
                del cache[old]
        return cache[i]

    t0, done = time.time(), 0
    with torch.inference_mode():
        for a in range(len(K)):
            for s in STEPS:
                if a + s >= len(K):
                    continue
                i, j = K[a], K[a + s]
                for p, q in ((i, j), (j, i)):
                    path = f'{out}/{p + 1:03d}_{q + 1:03d}.npy'
                    if os.path.exists(path):
                        continue
                    f = net(load(p), load(q), num_flow_updates=20)[-1][0]
                    net.corr_block.corr_pyramid = []  # 5.6 GB the model would otherwise hold on to during the next pair
                    np.save(path, (f * 64).round().clamp(-32768, 32767).short().cpu().numpy())
                    done += 1
                    if done in (1, 5) or done % 100 == 0:
                        print(f'{done} flows, {(time.time() - t0) / done:.2f}s each, peak {torch.cuda.max_memory_allocated() / 1e9:.1f} GB', flush=True)
    print('done', done, f'{time.time() - t0:.0f}s')


if __name__ == '__main__':
    main()
