"""Step 1: follow points through the shot. SIFT features on every frame, matched between frames, checked
against a rigid scene, and chained into tracks.

usage: python match.py <frames_dir> <work_dir>      writes tracks.npz
"""
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor

import cv2
import numpy as np

CELL, PER_CELL = 80, 30  # keep the strongest few per 80px cell, so the whole picture is covered


def extract(path):
    cv2.setNumThreads(1)
    img = cv2.imread(path, cv2.IMREAD_COLOR)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    sift = cv2.SIFT_create(nfeatures=0, nOctaveLayers=4, contrastThreshold=0.008, edgeThreshold=12)
    kps, desc = sift.detectAndCompute(gray, None)
    xy = np.array([k.pt for k in kps], np.float32)
    resp = np.array([k.response for k in kps], np.float32)
    cell = (xy[:, 1] // CELL).astype(int) * 1000 + (xy[:, 0] // CELL).astype(int)
    order = np.lexsort((-resp, cell))
    c = cell[order]
    start = np.r_[0, np.flatnonzero(np.diff(c)) + 1]
    rank = np.arange(len(c)) - np.repeat(start, np.diff(np.r_[start, len(c)]))
    keep = order[rank < PER_CELL]
    # one keypoint can carry several orientations; keep one per position
    _, first = np.unique(xy[keep].round(2), axis=0, return_index=True)
    keep = keep[np.sort(first)]
    d = desc[keep]
    d = np.sqrt(d / np.maximum(d.sum(1, keepdims=True), 1e-6)).astype(np.float32)  # RootSIFT
    p = xy[keep]
    rgb = img[np.clip(p[:, 1].round().astype(int), 0, img.shape[0] - 1), np.clip(p[:, 0].round().astype(int), 0, img.shape[1] - 1), ::-1]
    return p, d, rgb.copy()


def verify(args):
    cv2.setNumThreads(1)
    i, j, pi, pj = args
    F, mask = cv2.findFundamentalMat(pi, pj, cv2.USAC_MAGSAC, 1.5, 0.9999, 5000)
    return i, j, (np.zeros(len(pi), bool) if mask is None else mask.ravel().astype(bool))


def main():
    import torch
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    frames, out = sys.argv[1:3]
    os.makedirs(out, exist_ok=True)
    files = sorted(f for f in os.listdir(frames) if f.endswith('.png'))
    n = len(files)
    t0 = time.time()
    with ProcessPoolExecutor(12) as ex:
        feats = list(ex.map(extract, [os.path.join(frames, f) for f in files], chunksize=4))
    counts = np.array([len(f[0]) for f in feats])
    offset = np.r_[0, np.cumsum(counts)]
    print(f'{n} frames, {counts.mean():.0f} features each, {time.time() - t0:.0f}s', flush=True)

    desc = [torch.from_numpy(f[1]).cuda() for f in feats]
    pairs = [(i, j) for i in range(n) for j in range(i + 1, n) if j - i <= 30 or (i % 4 == 0 and j % 4 == 0)]
    jobs = []
    t0 = time.time()
    for i, j in pairs:
        s = desc[i] @ desc[j].T
        top, idx = s.topk(2, dim=1)
        back = s.argmax(0)
        mutual = back[idx[:, 0]] == torch.arange(len(idx), device='cuda')
        good = mutual & ((1 - top[:, 0]) < 0.8 ** 2 * (1 - top[:, 1]))
        a = torch.nonzero(good)[:, 0]
        if len(a) >= 30:
            jobs.append((i, j, a.cpu().numpy(), idx[a, 0].cpu().numpy()))
    print(f'{len(pairs)} pairs matched, {len(jobs)} kept, {time.time() - t0:.0f}s', flush=True)

    t0 = time.time()
    rows, cols, stats = [], [], []
    with ProcessPoolExecutor(12) as ex:
        gen = ((i, j, feats[i][0][a], feats[j][0][b]) for i, j, a, b in jobs)
        for (i, j, a, b), (_, _, ok) in zip(jobs, ex.map(verify, gen, chunksize=32)):
            need = 25 if j - i <= 30 else 40  # distant pairs need more agreement to be believed
            if ok.sum() >= need and ok.mean() > 0.3:
                rows.append(offset[i] + a[ok]); cols.append(offset[j] + b[ok])
                stats.append((i, j, int(ok.sum())))
    stats = np.array(stats)
    print(f'{len(stats)} pairs verified, {stats[:, 2].sum()} matches, {time.time() - t0:.0f}s', flush=True)
    far = stats[stats[:, 1] - stats[:, 0] > 200]
    print(f'loop-closing pairs (start of shot <-> end of shot): {len(far)}', flush=True)

    total = offset[-1]
    r, c = np.concatenate(rows), np.concatenate(cols)
    _, label = connected_components(coo_matrix((np.ones(len(r), bool), (r, c)), shape=(total, total)), directed=False)
    image = np.repeat(np.arange(n), counts)
    xy = np.concatenate([f[0] for f in feats])
    rgb = np.concatenate([f[2] for f in feats])
    size = np.bincount(label)
    used = size[label] >= 3
    # a track seeing two different features in one image is inconsistent there: drop those views
    key = label.astype(np.int64) * n + image
    _, inv, cnt = np.unique(key, return_inverse=True, return_counts=True)
    dup = cnt[inv] > 1
    bad = np.bincount(label, weights=dup) / size > 0.2
    used &= ~dup & ~bad[label]
    _, track = np.unique(label[used], return_inverse=True)
    length = np.bincount(track)
    ok = length[track] >= 3
    _, track = np.unique(track[ok], return_inverse=True)
    np.savez(os.path.join(out, 'tracks.npz'), cam=image[used][ok], track=track, xy=xy[used][ok], rgb=rgb[used][ok], n=n)
    L = np.bincount(track)
    print(f'{len(L)} tracks, {len(track)} observations, length median {np.median(L):.0f} p90 {np.percentile(L, 90):.0f} max {L.max()}')
    print('fewest observations in any frame:', np.bincount(image[used][ok], minlength=n).min())


if __name__ == '__main__':
    main()
