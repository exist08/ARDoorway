"""Sculpts the two sleeved, gloved arms that hold the pistol.

Everything is a signed-distance field (capsules blended together), turned into
a mesh with marching cubes. Colour and soft shadowing are baked per vertex.
Gun space: +x right, +y up, -z forward (towards the muzzle), metres.

    pip install numpy scikit-image trimesh fast-simplification
    python tools/make_arms.py        ->  public/models/arms.bin
"""
import numpy as np, trimesh, fast_simplification
from skimage.measure import marching_cubes

zc = lambda y: 0.040 - 0.28 * y          # centre of the raked grip at height y

def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)

def cone(P, a, b, ra, rb):
    a, b = np.array(a, float), np.array(b, float)
    d = b - a
    t = np.clip(((P - a) @ d) / (d @ d), 0, 1)
    return np.linalg.norm(P - (a + t[..., None] * d), axis=-1) - (ra + (rb - ra) * t)

def chain(P, pts, rs, k=0.004):
    out = None
    for i in range(len(pts) - 1):
        c = cone(P, pts[i], pts[i + 1], rs[i], rs[i + 1])
        out = c if out is None else smin(out, c, k)
    return out

def ball(P, c, r):
    return np.linalg.norm((P - np.array(c)) / np.array(r), axis=-1) * min(r) - min(r)

def sleeve(P, w, e, r0, r1, seed):
    """Hoodie sleeve: tapered tube with fold ridges and a ribbed cuff."""
    w, e = np.array(w, float), np.array(e, float)
    ax = e - w; L = np.linalg.norm(ax); ax = ax / L
    s = (P - w) @ ax
    rel = P - w - s[..., None] * ax
    u = np.cross(ax, [0, 1, 0]); u /= np.linalg.norm(u); v = np.cross(ax, u)
    ang = np.arctan2(rel @ v, rel @ u)
    d = np.linalg.norm(rel, axis=-1)
    t = np.clip(s / L, 0, 1)
    r = r0 + (r1 - r0) * t ** 0.8
    cuff = np.clip((0.036 - s) / 0.008, 0, 1)
    ph = 1.3 * np.sin(ang + seed) + 0.7 * np.sin(2 * ang + seed * 2.1)
    f1 = np.abs(np.sin(s * 62 + ph)) ** 0.6
    f2 = np.abs(np.sin(s * 101 - 1.7 * ph + seed)) ** 0.7
    fold = (0.0062 * f1 + 0.0034 * f2 - 0.006) * (0.55 + 0.6 * np.sin(ang * 1.0 + seed + s * 9) ** 2)
    blouse = 0.0075 * np.exp(-((s - 0.052) / 0.017) ** 2)
    rib = 0.0007 * np.cos(ang * 34)
    r = r + (1 - cuff) * (fold + blouse) + cuff * (-0.0035 + rib)
    body = d - r
    ends = np.maximum(-s + 0.002, s - L)
    return np.maximum(body, ends) * 0.72, s

def hand(P, side):
    F = []
    if side == 'R':
        for y, r in ((-0.031, .0100), (-0.0515, .0099), (-0.0705, .0090)):
            z = zc(y)
            F.append(([(.0335, y + .006, z + .026), (.0325, y, z - .016), (.012, y - .001, z - .0385), (-.016, y - .001, z - .0365), (-.0255, y, z - .012)], [r * 1.16, r * 1.04, r, r * .97, r * .88]))
        F.append(([(.0335, -.0125, .066), (.0305, -.0085, .020), (.0200, -.0115, -.004), (.0050, -.0125, -.008)], [.0113, .0098, .0088, .0078]))
        thumb = ([(.012, -.034, .092), (-.014, -.017, .074), (-.0245, -.0085, .036), (-.0245, -.0075, .008)], [.0165, .0128, .0106, .0092])
        wrist, kn = (.023, -.055, .124), [f[0][0] for f in F]
        palm = [((.016, -.046, .094), (.019, .034, .024))]
        elbow, sr = (.095, -.170, .46), (.0325, .060)
    else:
        for y, r in ((-.0235, .0098), (-.0435, .0100), (-.0635, .0098), (-.0820, .0088)):
            z = zc(y)
            F.append(([(-.0440, y - .002, z - .004), (-.0360, y, z - .042), (-.006, y - .001, z - .0585), (.0250, y - .001, z - .0530), (.0440, y, z - .027)], [r * 1.16, r * 1.04, r, r * .97, r * .88]))
        thumb = ([(-.043, -.040, .070), (-.0385, -.0190, .046), (-.0320, -.0050, .012), (-.0275, -.0030, -.020)], [.0160, .0126, .0106, .0092])
        wrist, kn = (-.056, -.083, .104), [f[0][0] for f in F]
        palm = [((-.043, -.056, .068), (.017, .036, .030))]
        elbow, sr = (-.185, -.205, .40), (.0320, .058)
    back = None
    for k in kn:
        c = cone(P, k, np.array(wrist) * .80 + np.array(k) * .20, .0118, .0185)
        back = c if back is None else smin(back, c, .014)
    back = smin(back, cone(P, np.array(wrist) * .8 + np.array(kn[1]) * .2, wrist, .0215, .0265), .016)
    for c, r in palm: back = smin(back, ball(P, c, r), .016)
    back = smin(back, chain(P, *thumb), .011)
    # padded knuckle bar and stitched back panel
    pads = None
    for k in kn:
        o = np.array(k) + np.array([.0072 if side == 'R' else -.0072, .0022, .0])
        b = ball(P, o, (.0062, .0078, .0105))
        pads = b if pads is None else np.minimum(pads, b)
    fingers = None
    for pts, rs in F:
        f = chain(P, pts, rs)
        # creases at the joints
        for j in (1, 2, 3):
            if j < len(pts):
                q = np.linalg.norm(P - np.array(pts[j]), axis=-1)
                f = f + .0005 * np.exp(-((q - rs[j] * 1.15) / .0014) ** 2)
        f = smin(f, back, .0065)
        fingers = f if fingers is None else smin(fingers, f, .0016)
    # wrist strap
    w = np.array(wrist); up = np.array(kn[1]) - w; up = up / np.linalg.norm(up)
    c = w + up * .020; h = (P - c) @ up
    strap = np.maximum(fingers - .0014, np.abs(h) - .0062)
    fingers = np.minimum(fingers, strap)
    # seams: where the thumb and each finger are sewn onto the hand
    th = chain(P, *thumb)
    seam = np.abs(th - cone(P, np.array(wrist) * .5 + np.array(kn[0]) * .5, kn[0], .019, .013)) - .0002
    for k in kn:
        seam = np.minimum(seam, np.abs(np.linalg.norm(P - np.array(k), axis=-1) - .0175))
    tag = dict(strap=h, seam=seam)
    return fingers, pads, wrist, elbow, sr, tag

def grip_block(P):
    """Rough gun volume: used only so the hands get contact shadows from it."""
    y, z = P[..., 1], P[..., 2]
    q = np.stack([np.abs(P[..., 0]) - .014, np.abs(y + .052) - .055, np.abs(z - zc(y)) - .023], -1)
    g = np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(q.max(-1), 0)
    q = np.stack([np.abs(P[..., 0]) - .013, np.abs(y - .010) - .020, np.abs(z + .015) - .092], -1)
    return np.minimum(g, np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(q.max(-1), 0))

def field(P, side, parts=False):
    h, pads, w, e, sr, tag = hand(P, side)
    s, along = sleeve(P, w, e, sr[0], sr[1], 1.1 if side == 'R' else 3.7)
    if parts: return h, pads, s, along, tag['strap'], tag['seam']
    return np.minimum(np.minimum(h, pads + .0004), s)

def evalf(fn, V, n=200000):
    return np.concatenate([fn(V[i:i + n]) for i in range(0, len(V), n)])

def build(side, vox=.00155):
    lo = np.array([-.05, -.235, -.03]) if side == 'R' else np.array([-.25, -.27, -.05])
    hi = np.array([.15, .02, .42]) if side == 'R' else np.array([.07, .02, .38])
    ax = [np.arange(lo[i], hi[i], vox) for i in range(3)]
    vol = np.empty([len(a) for a in ax], np.float32)
    for i, x in enumerate(ax[0]):
        Y, Z = np.meshgrid(ax[1], ax[2], indexing='ij')
        vol[i] = field(np.stack([np.full_like(Y, x), Y, Z], -1), side)
    V, T, _, _ = marching_cubes(vol, 0, spacing=(vox,) * 3)
    V = V + lo
    target = 30000
    V, T = fast_simplification.simplify(V.astype(np.float32), T.astype(np.int32), target_reduction=max(0, 1 - target / len(T)))
    V = V.astype(np.float64)
    f = lambda p: field(p, side)
    e = .0007
    N = np.stack([evalf(f, V + np.eye(3)[i] * e) - evalf(f, V - np.eye(3)[i] * e) for i in range(3)], -1)
    N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-9
    other = 'L' if side == 'R' else 'R'
    solid = lambda p: np.minimum(np.minimum(field(p, side), field(p, other)), grip_block(p))
    occ = 0
    for h, wt in ((.004, .34), (.010, .30), (.022, .24), (.045, .20)):
        occ = occ + wt * np.clip(1 - evalf(solid, V + N * h) / h, 0, 1)
    ao = np.clip(1 - 1.05 * occ, .10, 1)
    h, pads, s, along, strap, seam = [np.concatenate(x) for x in zip(*[field(V[i:i + 200000], side, True) for i in range(0, len(V), 200000)])]
    # the shader paints glove, strap, cuff and sleeve from these distances, so the edges stay crisp
    mask = np.stack([strap, np.minimum(h, pads) - s, along, ao, h - pads - .0004, seam], -1).astype(np.float32)
    if T.size and np.einsum('ij,ij->i', np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]]), N[T[:, 0]]).mean() < 0: T = T[:, ::-1]
    # box-projected UVs for the cloth grain
    a = np.abs(N).argmax(1); uv = np.empty((len(V), 2))
    for k, (i, j) in enumerate(((2, 1), (0, 2), (0, 1))): uv[a == k] = V[a == k][:, (i, j)]
    print(side, len(V), 'vertices', len(T), 'triangles')
    return trimesh.Trimesh(V, T, vertex_normals=N, process=False, visual=trimesh.visual.TextureVisuals(uv=uv * 18)), mask


if __name__ == '__main__':
    import os, struct, json
    here = os.path.dirname(os.path.abspath(__file__))
    pad4 = lambda b: b + b'\0' * (-len(b) % 4)
    blob = b''; meta = []
    for side in 'RL':
        m, mask = build(side); V = np.asarray(m.vertices, np.float32); T = np.asarray(m.faces, np.uint32)
        assert len(V) < 65536
        N = np.c_[np.round(np.asarray(m.vertex_normals) * 127), np.zeros(len(V))].astype(np.int8)
        # distances in 1/100 mm, shadowing in 1/10000
        K = np.clip(mask * np.array([1e5, 1e5, 1e5, 1e4, 1e5, 1e5]), -32000, 32000).astype(np.int16)
        segs = dict(position=V.tobytes(), normal=N.tobytes(), mask=K.tobytes(), uv=np.asarray(m.visual.uv, np.float32).tobytes(), index=pad4(T.astype(np.uint16).tobytes()))
        e = {'n': len(V), 'i': int(T.size)}
        for k, b in segs.items(): e[k] = len(blob); blob += b
        meta.append(e)
    head = json.dumps(meta).encode(); head += b' ' * (-len(head) % 4)
    out = os.path.join(here, '..', 'public', 'models', 'arms.bin')
    open(out, 'wb').write(struct.pack('<I', len(head)) + head + blob)
    print('wrote', os.path.getsize(out) // 1024, 'KB')
