"""Step 4: how far away everything in every key frame is (as 1 / distance), from its motion and the cameras.

usage: python depth.py <work_dir> <flow_dir> <depth_dir>
"""
import os
import sys
import time

import numpy as np
import torch
import torch.nn.functional as F

from common import H, KEYS, W
from flow import STEPS

CX, CY = W / 2 + 0.5, H / 2 + 0.5  # sfm.py counts pixel centres from 0, this file from 0.5
D = 'cuda'


class Cams:
    def __init__(self, path):
        d = np.load(path)
        self.R = torch.from_numpy(d['R']).float().to(D)
        self.t = torch.from_numpy(d['t']).float().to(D)
        self.f, self.k1, self.k2 = (float(v) for v in d['k'])
        self.X, self.obs = torch.from_numpy(d['X']).float().to(D), (d['obs_cam'], d['obs_pt'], d['obs_xy'])
        y, x = torch.meshgrid(torch.arange(H, device=D) + 0.5, torch.arange(W, device=D) + 0.5, indexing='ij')
        self.pix = torch.stack([x, y])
        self.ray = self.unproject(self.pix)

    def unproject(self, px):
        u = torch.stack([(px[0] - CX) / self.f, (px[1] - CY) / self.f])
        q = u.clone()
        for _ in range(6):
            r2 = (q * q).sum(0)
            q = u / (1 + self.k1 * r2 + self.k2 * r2 * r2)
        return torch.stack([q[0], q[1], torch.ones_like(q[0])])

    def relative(self, i, j):
        """Camera i -> camera j, as used on (ray + inverse_depth * t)."""
        R = self.R[j] @ self.R[i].T
        return R, self.t[j] - R @ self.t[i]

    def reproject(self, R, t, rho, ray=None):
        """Pixel positions in the other camera, and their derivative by inverse depth."""
        ray = self.ray if ray is None else ray
        a = torch.einsum('ab,b...->a...', R, ray)
        b = t.view(3, *[1] * (ray.dim() - 1))
        p = a + rho * b
        z = p[2].clamp(min=1e-3)
        x, y = p[0] / z, p[1] / z
        r2 = x * x + y * y
        d = 1 + self.k1 * r2 + self.k2 * r2 * r2
        uv = torch.stack([self.f * d * x + CX, self.f * d * y + CY])
        dx, dy = (b[0] - x * b[2]) / z, (b[1] - y * b[2]) / z
        dd = (2 * self.k1 + 4 * self.k2 * r2) * (x * dx + y * dy)
        J = torch.stack([self.f * (d * dx + dd * x), self.f * (d * dy + dd * y)])
        return uv, J, p[2]


def prior(cams, i):
    """Smooth inverse depth through the sparse 3D points this frame sees (coarse-to-fine fill)."""
    c, p, xy = cams.obs
    m = c == i
    z = (cams.X[torch.from_numpy(p[m]).to(D)] @ cams.R[i].T + cams.t[i])[:, 2]
    cell = 8
    h, w = H // cell, W // cell
    at = torch.from_numpy((xy[m] / cell).astype(np.int64)).to(D)
    idx = at[:, 1].clamp(0, h - 1) * w + at[:, 0].clamp(0, w - 1)
    num = torch.zeros(h * w, device=D).index_add_(0, idx, 1 / z)
    den = torch.zeros(h * w, device=D).index_add_(0, idx, torch.ones_like(z))
    levels = [(num.view(1, 1, h, w), den.view(1, 1, h, w))]
    while min(levels[-1][0].shape[-2:]) > 2:
        levels.append(tuple(F.avg_pool2d(v, 2, ceil_mode=True, count_include_pad=False) * 4 for v in levels[-1]))
    a, b = levels[-1]
    out = a.sum() / b.sum() * torch.ones_like(a)
    for a, b in reversed(levels):
        up = F.interpolate(out, size=a.shape[-2:], mode='bilinear', align_corners=False)
        out = (a + 0.3 * up) / (b + 0.3)
    return F.interpolate(out, size=(H, W), mode='bilinear', align_corners=False)[0, 0]


def sample(img, uv):
    """Bilinear lookup of img (c,h,w) at pixel positions uv (2,h,w)."""
    h, w = img.shape[-2:]
    g = torch.stack([uv[0] / W * 2 - 1, uv[1] / H * 2 - 1], -1)[None]
    return F.grid_sample(img[None], g, mode='bilinear', padding_mode='border', align_corners=False)[0]


def load_flow(d, i, j):
    return torch.from_numpy(np.load(f'{d}/{i + 1:03d}_{j + 1:03d}.npy')).to(D).float() / 64


def solve(cams, flows, i, K):
    """Inverse depth of key frame i: the value that best explains its motion to every neighbour."""
    a = K.index(i)
    nb = [K[a + s] for step in STEPS for s in (step, -step) if 0 <= a + s < len(K)]
    obs = []
    for j in nb:
        f = load_flow(flows, i, j)
        to = cams.pix + f
        back = sample(load_flow(flows, j, i), to)
        fb = (f + back).norm(dim=0)
        inside = (to[0] > 0) & (to[0] < W) & (to[1] > 0) & (to[1] < H)
        conf = 1 / (1 + (fb / (0.7 + 0.01 * f.norm(dim=0))) ** 2) ** 2
        # One-sided motion (its return trip disagrees, or it leaves the picture) is weak evidence,
        # but better than none.
        obs.append((j, to, torch.where(inside, conf.clamp(min=0.1), torch.full_like(conf, 0.03)), *cams.relative(i, j)))

    base = prior(cams, i)
    soft = 0.25 * base  # how far the real surface may be from the points' before they stop counting

    def linear(sel):
        num = den = 0
        for j, to, c, R, t in sel:
            m = cams.unproject(to)
            p = torch.einsum('ab,bhw->ahw', R, cams.ray)
            for u in (0, 1):
                n, d = m[u] * p[2] - p[u], t[u] - m[u] * t[2]
                num = num + c * n * d
                den = den + c * d * d
        return num / den.clamp(min=1e-12)

    def refine(rho, its=12):
        for k in range(its + 1):
            A = b = cost = 0
            for j, to, c, R, t in obs:
                uv, J, z = cams.reproject(R, t, rho)
                r = uv - to
                e2 = (r * r).sum(0)
                s2 = 1.0 + (0.01 * (to - cams.pix).norm(dim=0)) ** 2  # long motions are less exact
                w = c / (1 + e2 / s2) ** 2 / s2
                A = A + w * (J * J).sum(0)
                b = b + w * (J * r).sum(0)
                cost = cost + c * (e2 / s2) / (1 + e2 / s2)
            # A weak pull to the points' surface, for where the motion says nothing. It lets go of
            # anything clearly in front of or behind that surface (a treetop right by the drone).
            x2 = ((rho - base) / soft) ** 2
            hold = 0.05 / soft ** 2 / (1 + x2) ** 2
            A, b = A + hold, b + hold * (rho - base)
            cost = cost + 0.05 * x2 / (1 + x2)
            if k < its:
                rho = (rho - b / A).clamp(min=0)
        return rho, A, cost

    best = None
    for start in [None, obs] + [[o] for o in obs]:
        rho, A, cost = refine(base if start is None else linear(start).nan_to_num(0).clamp(0, 10 * base.max()))
        if best is None:
            best = [rho, A, cost]
        else:
            better = cost < best[2]
            best = [torch.where(better, n, o) for n, o in zip((rho, A, cost), best)]
    rho = best[0]
    # what the depth doesn't explain of the motion to the next key frame on either side: a check on it
    left = [(to - cams.reproject(R, t, rho)[0], c) for j, to, c, R, t in obs if abs(K.index(j) - a) == 1]
    return rho, left


def main():
    out, flows, dst = sys.argv[1:4]
    os.makedirs(dst, exist_ok=True)
    cams = Cams(f'{out}/cams.npz')
    t0 = time.time()
    res = []
    for n, i in enumerate(KEYS):
        rho, left = solve(cams, flows, i, KEYS)
        np.save(f'{dst}/{i + 1:03d}.npy', rho.cpu().numpy())
        m = torch.stack([r.norm(dim=0)[c > 0.5][::17].quantile(torch.tensor([.5, .9, .99], device=D)) for r, c in left]).mean(0)
        res.append(m.cpu().numpy())
        if n % 20 == 0:
            print(f'frame {i + 1}: motion not explained by 3D, median {m[0]:.2f}px p90 {m[1]:.2f}px p99 {m[2]:.2f}px, {(time.time() - t0) / (n + 1):.1f}s each', flush=True)
    print('all frames, mean of median/p90/p99:', np.mean(res, 0).round(2))


if __name__ == '__main__':
    main()
