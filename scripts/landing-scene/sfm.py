"""Step 2: where the drone was for every frame, and the tracked points in 3D. Starts from two frames, adds
the rest one at a time, and keeps readjusting cameras and points together (bundle adjustment, on the GPU).

usage: python sfm.py <work_dir>      reads tracks.npz, writes cams.npz
Camera: one lens for the whole shot (focal length f, radial distortion k1, k2). Xc = R X + t.
"""
import os
import sys
import time

import cv2
import numpy as np
import torch

from common import H, W

D = 'cuda'
F64 = torch.float64
CX, CY = W / 2, H / 2


def skew(v):
    z = torch.zeros_like(v[..., 0])
    return torch.stack([z, -v[..., 2], v[..., 1], v[..., 2], z, -v[..., 0], -v[..., 1], v[..., 0], z], -1).reshape(*v.shape[:-1], 3, 3)


def exp(w):
    return torch.linalg.matrix_exp(skew(w))


def nearest_rotation(R):
    """Chained matrix products drift off the rotation group, and extrapolating amplifies that every frame."""
    U, _, Vh = torch.linalg.svd(R)
    return U @ Vh


def project(R, t, k, X, jac=False):
    """R (n,3,3), t (n,3), k (f,k1,k2), X (n,3) -> pixel (n,2), depth, and Jacobians wrt pose/intrinsics/point."""
    RX = (R @ X[..., None])[..., 0]
    P = RX + t
    z = P[:, 2].clamp(min=1e-6)
    x, y = P[:, 0] / z, P[:, 1] / z
    r2 = x * x + y * y
    f, k1, k2 = k
    d = 1 + k1 * r2 + k2 * r2 * r2
    uv = torch.stack([f * d * x + CX, f * d * y + CY], -1)
    if not jac:
        return uv, P[:, 2]
    dd = 2 * k1 + 4 * k2 * r2  # d(d)/dx = dd*x
    A = torch.stack([d + x * dd * x, x * dd * y, y * dd * x, d + y * dd * y], -1).reshape(-1, 2, 2) * f
    o = torch.zeros_like(x)
    B = torch.stack([1 / z, o, -x / z, o, 1 / z, -y / z], -1).reshape(-1, 2, 3)
    JP = A @ B
    Jpose = torch.cat([JP @ -skew(RX), JP], -1)
    s = torch.stack([x, y], -1)
    Jk = torch.stack([s * d[:, None], s * (f * r2)[:, None], s * (f * r2 * r2)[:, None]], -1)
    return uv, P[:, 2], Jpose, Jk, JP @ R


def triangulate(R, t, k, cam, pt, xy, n_pts, scale=4.0, iters=12):
    """Every track at once: ray-midpoint start, then robust Gauss-Newton. Returns X, per-obs error, angle."""
    f, k1, k2 = k
    u = (xy - torch.tensor([CX, CY], dtype=F64, device=D)) / f
    q = u.clone()
    for _ in range(5):  # undo the radial distortion
        r2 = (q * q).sum(-1, keepdim=True)
        q = u / (1 + k1 * r2 + k2 * r2 * r2)
    ray = torch.cat([q, torch.ones_like(q[:, :1])], -1)
    ray = (R[cam].transpose(1, 2) @ ray[..., None])[..., 0]
    ray = ray / ray.norm(dim=-1, keepdim=True)
    C = -(R.transpose(1, 2) @ t[..., None])[..., 0]
    M = torch.eye(3, dtype=F64, device=D) - ray[:, :, None] * ray[:, None, :]
    w = torch.ones(len(cam), dtype=F64, device=D)
    eye = torch.eye(3, dtype=F64, device=D) * 1e-9
    for _ in range(4):
        A = torch.zeros(n_pts, 3, 3, dtype=F64, device=D).index_add_(0, pt, M * w[:, None, None])
        b = torch.zeros(n_pts, 3, dtype=F64, device=D).index_add_(0, pt, (M @ C[cam][..., None])[..., 0] * w[:, None])
        X = torch.linalg.solve(A + eye, b)
        uv, z = project(R[cam], t[cam], k, X[pt])
        e = (uv - xy).norm(dim=-1)
        w = 1 / (1 + (e / (scale * 3)) ** 2) ** 2 * (z > 0)
    for _ in range(iters):
        uv, z, _, _, Jx = project(R[cam], t[cam], k, X[pt], True)
        r = uv - xy
        w = 1 / (1 + (r.norm(dim=-1) / scale) ** 2) ** 2 * (z > 0)
        A = torch.zeros(n_pts, 3, 3, dtype=F64, device=D).index_add_(0, pt, Jx.transpose(1, 2) @ Jx * w[:, None, None])
        b = torch.zeros(n_pts, 3, dtype=F64, device=D).index_add_(0, pt, (Jx.transpose(1, 2) @ r[..., None])[..., 0] * w[:, None])
        tr = A.diagonal(dim1=1, dim2=2).mean(-1)
        step = torch.linalg.solve(A + (1e-6 * tr + 1e-9)[:, None, None] * torch.eye(3, dtype=F64, device=D), b)
        X = X - step.nan_to_num(0)
    uv, z = project(R[cam], t[cam], k, X[pt])
    err = (uv - xy).norm(dim=-1)
    err = torch.where((z > 0) & err.isfinite(), err, torch.full_like(err, 1e6))
    # widest angle between this point's good rays, measured against their mean direction
    good = err < scale
    v = X[pt] - C[cam]
    v = v / v.norm(dim=-1, keepdim=True)
    mean = torch.zeros(n_pts, 3, dtype=F64, device=D).index_add_(0, pt, v * good[:, None])
    mean = mean / mean.norm(dim=-1, keepdim=True).clamp(min=1e-9)
    dev = torch.acos((v * mean[pt]).sum(-1).clamp(-1, 1)) * good
    ang = torch.zeros(n_pts, dtype=F64, device=D).scatter_reduce_(0, pt, dev, 'amax') * 2 * 57.3
    return X, err, ang


def resect(R, t, k, X, xy, iters=30):
    """One camera from known points, robustly, starting from a nearby pose."""
    for i in range(iters):
        scale = max(3.0, 60.0 * 0.75 ** i)
        n = len(X)
        uv, z, J, _, _ = project(R.expand(n, 3, 3), t.expand(n, 3), k, X, True)
        r = uv - xy
        w = 1 / (1 + (r.norm(dim=-1) / scale) ** 2) ** 2 * (z > 0)
        A = (J.transpose(1, 2) @ (J * w[:, None, None])).sum(0)
        b = (J.transpose(1, 2) @ (r * w[:, None])[..., None]).sum(0)[:, 0]
        d = torch.linalg.solve(A + 1e-6 * torch.diag(A.diagonal()), -b)
        E = exp(d[:3])
        R, t = E @ R, t + d[3:]  # left update rotates R X only
    uv, z = project(R.expand(n, 3, 3), t.expand(n, 3), k, X)
    return R, t, ((uv - xy).norm(dim=-1) < 4) & (z > 0)


def bundle(R, t, k, X, cam, pt, xy, iters=15, scale=1.0, free_k=3, free_cam=None, log=False):
    """Levenberg-Marquardt with the points eliminated (Schur complement). obs must be sorted by pt.
    free_k: how many of (f, k1, k2) to solve for. free_cam: bool mask of cameras allowed to move."""
    N, P = len(R), len(X)
    n = 6 * N + 3
    edges = list(range(0, P, 2048)) + [P]
    ob = torch.searchsorted(pt.contiguous(), torch.tensor(edges, device=D)).tolist()
    frozen = torch.zeros(n, dtype=torch.bool, device=D)
    frozen[6 * N + free_k:] = True
    if free_cam is not None:
        frozen[:6 * N] = (~free_cam).repeat_interleave(6)
    lam = 1e-4

    def cost(R, t, k, X):
        uv, z = project(R[cam], t[cam], k, X[pt])
        e2 = ((uv - xy) ** 2).sum(-1) / scale ** 2
        return (torch.log1p(e2) * (z > 0) + 20 * (z <= 0)).sum().item()

    c0 = cost(R, t, k, X)
    first = c0
    for it in range(iters):
        uv, z, Jp, Jk, Jx = project(R[cam], t[cam], k, X[pt], True)
        r = uv - xy
        w = 1 / (1 + (r ** 2).sum(-1) / scale ** 2) * (z > 0)  # Cauchy
        Jc = torch.cat([Jp, Jk], -1)
        wJc = Jc * w[:, None, None]
        Hcc = Jc.transpose(1, 2) @ wJc
        bc = (wJc.transpose(1, 2) @ r[..., None])[..., 0]
        S0 = torch.zeros(n, n, dtype=F64, device=D)
        blk = torch.zeros(N, 9, 9, dtype=F64, device=D).index_add_(0, cam, Hcc)
        idx = torch.arange(6 * N, device=D).reshape(N, 6)
        S0[idx[:, :, None], idx[:, None, :]] = blk[:, :6, :6]
        S0[:6 * N, 6 * N:] = blk[:, :6, 6:].reshape(6 * N, 3)
        S0[6 * N:, :6 * N] = S0[:6 * N, 6 * N:].T
        S0[6 * N:, 6 * N:] = blk[:, 6:, 6:].sum(0)
        b = torch.zeros(N, 9, dtype=F64, device=D).index_add_(0, cam, bc)
        g = torch.cat([b[:, :6].reshape(-1), b[:, 6:].sum(0)])
        V0 = torch.zeros(P, 3, 3, dtype=F64, device=D).index_add_(0, pt, Jx.transpose(1, 2) @ (Jx * w[:, None, None]))
        gp = torch.zeros(P, 3, dtype=F64, device=D).index_add_(0, pt, (Jx.transpose(1, 2) @ (r * w[:, None])[..., None])[..., 0])
        Wo = wJc.transpose(1, 2) @ Jx  # (obs, 9, 3)
        while True:
            V = V0 + torch.diag_embed(V0.diagonal(dim1=1, dim2=2) * lam + 1e-9)
            L = torch.linalg.cholesky(V)
            Li = torch.linalg.solve_triangular(L, torch.eye(3, dtype=F64, device=D).expand(P, 3, 3), upper=False)
            S = S0 + torch.diag(S0.diagonal() * lam + 1e-9)
            lg = (Li @ gp[..., None])[..., 0]
            rhs = g.clone()
            for j in range(len(edges) - 1):
                a, e = ob[j], ob[j + 1]
                if a == e:
                    continue
                cu, ci = torch.unique(cam[a:e], return_inverse=True)
                pc = pt[a:e] - edges[j]
                m, q = len(cu), edges[j + 1] - edges[j]
                Zo = Wo[a:e] @ Li[pt[a:e]].transpose(1, 2)
                Z = torch.zeros(m, q, 6, 3, dtype=F64, device=D)
                Z[ci, pc] = Zo[:, :6]
                Z = Z.permute(0, 2, 1, 3).reshape(6 * m, 3 * q)
                Zk = torch.zeros(q, 3, 3, dtype=F64, device=D).index_add_(0, pc, Zo[:, 6:]).permute(1, 0, 2).reshape(3, 3 * q)
                Z = torch.cat([Z, Zk])
                at = torch.cat([idx[cu].reshape(-1), torch.arange(6 * N, n, device=D)])
                S[at[:, None], at[None]] -= Z @ Z.T
                rhs[at] -= Z @ lg[edges[j]:edges[j + 1]].reshape(-1)
            S[frozen] = 0
            S[:, frozen] = 0
            S[frozen, frozen] = 1
            rhs[frozen] = 0
            Ls, info = torch.linalg.cholesky_ex(S)
            if info.item() != 0:
                lam *= 10
                continue
            dc = torch.cholesky_solve(-rhs[:, None], Ls)[:, 0]
            dcam = torch.cat([dc[:6 * N].reshape(N, 6)[cam], dc[6 * N:].expand(len(cam), 3)], -1)
            back = torch.zeros(P, 3, dtype=F64, device=D).index_add_(0, pt, (Wo.transpose(1, 2) @ dcam[..., None])[..., 0])
            dX = -(Li.transpose(1, 2) @ (Li @ (gp + back)[..., None]))[..., 0]
            dp = dc[:6 * N].reshape(N, 6)
            R1, t1, k1, X1 = exp(dp[:, :3]) @ R, t + dp[:, 3:], k + dc[6 * N:], X + dX
            c1 = cost(R1, t1, k1, X1)
            if c1 < c0:
                break
            lam *= 10
            if lam > 1e8:
                return R, t, k, X
        done = (c0 - c1) < 1e-5 * c0
        R, t, k, X, c0 = R1, t1, k1, X1, c1
        lam = max(lam / 5, 1e-9)
        if done:
            break
    if log:
        print(f'   BA {it + 1} its, cost {first:.0f} -> {c0:.0f}, f {k[0]:.1f} k1 {k[1]:.4f} k2 {k[2]:.4f}', flush=True)
    return R, t, k, X


def selfcheck():
    """A made-up scene must come back exactly (up to gauge): guards the Jacobians and the solver."""
    torch.manual_seed(0)
    N, P = 12, 600
    Xt = torch.rand(P, 3, dtype=F64, device=D) * 4 - 2
    ang = torch.linspace(0, 1.2, N, dtype=F64, device=D)
    Rt = exp(torch.stack([0 * ang + 0.3, ang, 0 * ang], -1))
    tt = torch.tensor([0, 0, 8.0], dtype=F64, device=D).expand(N, 3).clone()
    kt = torch.tensor([1400, 0.02, -0.01], dtype=F64, device=D)
    cam = torch.arange(N, device=D).repeat(P)
    pt = torch.arange(P, device=D).repeat_interleave(N)
    xy, _ = project(Rt[cam], tt[cam], kt, Xt[pt])
    R = exp(torch.randn(N, 3, dtype=F64, device=D) * 0.01) @ Rt
    t = tt + torch.randn(N, 3, dtype=F64, device=D) * 0.05
    k = torch.tensor([1300, 0, 0], dtype=F64, device=D)
    X, _, _ = triangulate(R, t, k, cam, pt, xy, P, scale=50)
    R, t, k, X = bundle(R, t, k, X, cam, pt, xy, iters=60, scale=20.0)
    uv, _ = project(R[cam], t[cam], k, X[pt])
    e = (uv - xy).norm(dim=-1).max().item()
    assert e < 0.05 and abs(k[0].item() - 1400) < 3, (e, k)
    print(f'self-check ok: worst error {e:.1e}px, f {k[0]:.2f}')


def main():
    out = sys.argv[1]
    d = np.load(os.path.join(out, 'tracks.npz'))
    n = int(d['n'])
    order = np.lexsort((d['cam'], d['track']))
    cam = torch.from_numpy(d['cam'][order].astype(np.int64)).to(D)
    pt = torch.from_numpy(d['track'][order].astype(np.int64)).to(D)
    xy = torch.from_numpy(d['xy'][order].astype(np.float64)).to(D)
    P = int(pt.max()) + 1
    length = torch.bincount(pt, minlength=P)
    print(f'{P} tracks, {len(pt)} obs, sum of squared lengths {(length ** 2).sum().item() / 1e6:.0f}M')

    # dense lookup cam -> its observations
    by_cam = [torch.nonzero(cam == i)[:, 0] for i in range(n)]

    # starting pair: good overlap and a wide angle
    k = torch.tensor([1400.0, 0, 0], dtype=F64, device=D)
    best = None
    for a in range(0, n - 20, 12):
        for gap in (8, 12, 16, 20):
            b = a + gap
            ta, ia = pt[by_cam[a]].cpu().numpy(), by_cam[a].cpu().numpy()
            tb, ib = pt[by_cam[b]].cpu().numpy(), by_cam[b].cpu().numpy()
            _, x, y = np.intersect1d(ta, tb, return_indices=True)
            pa, pb = xy[ia[x]].cpu().numpy(), xy[ib[y]].cpu().numpy()
            if len(pa) < 200:
                continue
            Km = np.array([[1400.0, 0, CX], [0, 1400.0, CY], [0, 0, 1]])
            E, m = cv2.findEssentialMat(pa, pb, Km, cv2.RANSAC, 0.9999, 1.5)
            if E is None or E.shape != (3, 3):
                continue
            cnt, Rr, tr, m2 = cv2.recoverPose(E, pa, pb, Km, mask=m)
            angle = np.degrees(np.arccos(np.clip((np.trace(Rr) - 1) / 2, -1, 1)))
            score = cnt * min(angle, 12)
            if best is None or score > best[0]:
                best = (score, a, b, cnt, len(pa), angle, Rr, tr[:, 0])
    _, a, b, cnt, tot, angle, Rr, tr = best
    print(f'start pair {a + 1}/{b + 1}: {cnt}/{tot} inliers, {angle:.1f} deg apart', flush=True)

    R = torch.eye(3, dtype=F64, device=D).repeat(n, 1, 1)
    t = torch.zeros(n, 3, dtype=F64, device=D)
    R[b], t[b] = torch.from_numpy(Rr).to(D), torch.from_numpy(tr).to(D)
    reg = torch.zeros(n, dtype=torch.bool, device=D)
    reg[a] = reg[b] = True

    def points(scale=4.0, min_angle=1.0):
        """(Re)triangulate everything the registered cameras see."""
        o = torch.nonzero(reg[cam])[:, 0]
        X, err, ang = triangulate(R, t, k, cam[o], pt[o], xy[o], P, scale=scale)
        good = err < scale
        cnt = torch.zeros(P, dtype=torch.long, device=D).index_add_(0, pt[o], good.long())
        total = torch.zeros(P, dtype=torch.long, device=D).index_add_(0, pt[o], torch.ones_like(good, dtype=torch.long))
        ok = (cnt >= min(3, int(reg.sum()))) & (ang > min_angle) & (cnt > 0.5 * total)
        return X, ok, o[good & ok[pt[o]]]

    def adjust(X, keep, iters, scale, free_k, window=None, max_tracks=None, log=False):
        nonlocal R, t, k
        ids = torch.nonzero(reg)[:, 0]
        remap = torch.full((n,), -1, device=D)
        remap[ids] = torch.arange(len(ids), device=D)
        free = None
        if window is not None:
            free = torch.isin(ids, window)
            touched = torch.zeros(P, dtype=torch.bool, device=D)
            touched[pt[keep][torch.isin(cam[keep], window)]] = True
            keep = keep[touched[pt[keep]]]
        if max_tracks:  # longest tracks first: they hold the path together
            L = torch.bincount(pt[keep], minlength=P)
            if int((L > 0).sum()) > max_tracks:
                cut = L.topk(max_tracks).values[-1]
                keep = keep[L[pt[keep]] >= max(int(cut), 1)]
        pu, pi = torch.unique(pt[keep], return_inverse=True)
        Rn, tn, k, Xn = bundle(R[ids], t[ids], k, X[pu], remap[cam[keep]], pi, xy[keep], iters, scale, free_k, free, log)
        R[ids], t[ids] = nearest_rotation(Rn), tn

    t0 = time.time()
    X, ok, keep = points(min_angle=2.0)
    adjust(X, keep, 20, 2.0, 0)
    last_full = 2
    while not bool(reg.all()):
        X, ok, keep = points()
        # the unregistered frame, next to a registered one, that sees the most solved points
        cand = [i for i in range(n) if not reg[i] and ((i and reg[i - 1]) or (i < n - 1 and reg[i + 1]) or (a < i < b))]
        seen = [int(ok[pt[by_cam[i]]].sum()) for i in cand]
        i = cand[int(np.argmax(seen))]
        near = torch.nonzero(reg)[:, 0]
        j = int(near[(near - i).abs().argmin()])
        s = 1 if i > j else -1
        Ri, ti = R[j], t[j]
        if 0 <= j - s < n and reg[j - s] and abs(i - j) == 1:  # carry on at the same speed
            dR = nearest_rotation(R[j] @ R[j - s].T)
            Ri, ti = nearest_rotation(dR @ R[j]), dR @ t[j] + (t[j] - dR @ t[j - s])
        o = by_cam[i][ok[pt[by_cam[i]]]]
        Rn, tn, inl = resect(Ri, ti, k, X[pt[o]], xy[o])
        if inl.double().mean() < 0.5:
            print(f'   frame {i + 1}: only {int(inl.sum())}/{len(o)} points agree', flush=True)
        R[i], t[i] = Rn, tn
        reg[i] = True
        m = int(reg.sum())
        if m <= 12 or m - last_full >= max(8, m // 8) or m == n:
            for _ in range(2):
                X, ok, keep = points()
                adjust(X, keep, 12, 1.0, 1 if m < 15 else 3, max_tracks=20000, log=False)
            last_full = m
            X, ok, keep = points()
            uv, _ = project(R[cam[keep]], t[cam[keep]], k, X[pt[keep]])
            e = (uv - xy[keep]).norm(dim=-1)
            print(f'{m:3d} frames ({int(torch.nonzero(reg).min()) + 1}-{int(torch.nonzero(reg).max()) + 1}), {int(ok.sum())} points, '
                  f'median error {e.median():.3f}px, f {k[0]:.1f} k1 {k[1]:.4f} k2 {k[2]:.4f}, {time.time() - t0:.0f}s', flush=True)
        else:
            X, ok, keep = points()
            near = torch.nonzero(reg)[:, 0]
            win = near[(near - i).abs().topk(min(8, len(near)), largest=False).indices]
            adjust(X, keep, 5, 1.0, 0, window=win, max_tracks=3000)

    for r, sc in enumerate((3.0, 2.5, 2.0, 2.0)):
        X, ok, keep = points(scale=sc, min_angle=1.0)
        adjust(X, keep, 25, 0.7, 3, max_tracks=60000, log=True)
    X, ok, keep = points(scale=2.0, min_angle=0.7)
    uv, _ = project(R[cam[keep]], t[cam[keep]], k, X[pt[keep]])
    e = (uv - xy[keep]).norm(dim=-1)
    per = torch.stack([e[cam[keep] == i].median() for i in range(n)])
    used = torch.bincount(cam[keep], minlength=n)
    print(f'final: {int(ok.sum())} points, {len(keep)} obs ({100 * len(keep) / len(pt):.0f}% of all), median {e.median():.3f}px, mean {e.mean():.3f}px')
    print(f'worst frame median {per.max():.3f}px (frame {int(per.argmax()) + 1}), fewest points in a frame {int(used.min())} (frame {int(used.argmin()) + 1})')
    ids = torch.nonzero(ok)[:, 0]
    rgb = d['rgb'][order]
    first = torch.searchsorted(pt.contiguous(), ids).cpu().numpy()
    np.savez(os.path.join(out, 'cams.npz'), R=R.cpu().numpy(), t=t.cpu().numpy(), k=k.cpu().numpy(), X=X[ids].cpu().numpy(), rgb=rgb[first],
             obs_cam=cam[keep].cpu().numpy(), obs_pt=torch.searchsorted(ids, pt[keep]).cpu().numpy(), obs_xy=xy[keep].cpu().numpy())
    print(f'done in {time.time() - t0:.0f}s')


if __name__ == '__main__':
    selfcheck()
    if len(sys.argv) > 1:
        main()
