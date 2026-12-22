"""Pienoismallien veistäminen etäisyysfunktioilla.

Muoto = etäisyys (N,) + väri (N,3, sRGB 0-1) + materiaali (N,4: karheus, metalli, hehku, pehmeys) + sävytys (N,).
Muodot sulautuvat pehmeästi toisiinsa kuin savi. Pinnasta tehdään verkko, joka kevennetään Blenderillä.
"""
import math
import numpy as np

MATS = {
    # karheus, metalli, hehku, pehmeys (kankaan nukka / ihon läpikuultavuus)
    'cloth': (0.92, 0.0, 0.0, 0.75),
    'skin': (0.55, 0.0, 0.0, 0.55),
    'hair': (0.7, 0.0, 0.0, 0.6),
    'leather': (0.55, 0.0, 0.0, 0.1),
    'wood': (0.75, 0.0, 0.0, 0.05),
    'stone': (0.9, 0.0, 0.0, 0.0),
    'metal': (0.3, 1.0, 0.0, 0.0),
    'gold': (0.22, 1.0, 0.0, 0.0),
    'gloss': (0.12, 0.0, 0.0, 0.05),
    'ice': (0.12, 0.0, 0.12, 0.9),
    'snow': (0.8, 0.0, 0.03, 0.9),
    'glow': (0.5, 0.0, 1.0, 0.0),
    'leaf': (0.6, 0.0, 0.0, 0.7),
    'paper': (0.9, 0.0, 0.0, 0.4),
    'matte': (0.95, 0.0, 0.0, 0.0),
    # Kuviolliset pinnat: varjostin piirtää saumat, kuvion numero on metallikanavassa kymmenesosina.
    'bricks_round': (0.88, 0.1, 0.0, 0.0),
    'bricks': (0.88, 0.2, 0.0, 0.0),
    'boards_h': (0.75, 0.3, 0.0, 0.05),
    'boards_v': (0.75, 0.4, 0.0, 0.05),
    'bricks_small': (0.85, 0.5, 0.0, 0.0),
    'plaster': (0.92, 0.6, 0.0, 0.1),
}


def rgb(c):
    if isinstance(c, str):
        c = c.lstrip('#')
        if len(c) == 3:
            c = ''.join(q * 2 for q in c)
        return np.array([int(c[i:i + 2], 16) / 255 for i in (0, 2, 4)])
    return np.asarray(c, float)


def mix(a, b, t):
    return a + (b - a) * t


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def _hash(i, j, k):
    n = (i * 374761393 + j * 668265263 + k * 2147483647) & 0xffffffff
    n = ((n ^ (n >> 13)) * 1274126177) & 0xffffffff
    return ((n ^ (n >> 16)) & 0xffff) / 65535.0


def noise(p, f=1.0, seed=0):
    q = np.asarray(p, float) * f + seed * 17.13
    i = np.floor(q).astype(np.int64)
    t = q - i
    t = t * t * (3 - 2 * t)
    r = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                w = (t[:, 0] if a else 1 - t[:, 0]) * (t[:, 1] if b else 1 - t[:, 1]) * (t[:, 2] if c else 1 - t[:, 2])
                r = r + w * _hash(i[:, 0] + a, i[:, 1] + b, i[:, 2] + c)
    return r


def fbm(p, f=1.0, seed=0, oct=3):
    r, a, s = 0, 0.5, 0
    for o in range(oct):
        r = r + a * noise(p, f * 2 ** o, seed + o)
        s += a
        a *= 0.5
    return r / s


def rot(x=0, y=0, z=0):
    """Kierto asteina: ensin z, sitten x, sitten y."""
    x, y, z = map(math.radians, (x, y, z))
    X = np.array([[1, 0, 0], [0, math.cos(x), -math.sin(x)], [0, math.sin(x), math.cos(x)]])
    Y = np.array([[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]])
    Z = np.array([[math.cos(z), -math.sin(z), 0], [math.sin(z), math.cos(z), 0], [0, 0, 1]])
    return Y @ X @ Z


class S:
    """Muoto. d(P) antaa etäisyyden, look(P) värin, materiaalin ja sävytyksen."""

    def __init__(self, d, look):
        self.d = d
        self.look = look

    def add(self, *others, k=0.0, ck=None):
        s = self
        for o in others:
            s = _union(s, o, k, ck)
        return s

    def __or__(self, o):
        return _union(self, o, 0.0, None)

    def cut(self, o, k=0.0):
        a, b = self, o

        def d(P):
            x, y = a.d(P), -b.d(P)
            if k <= 0:
                return np.maximum(x, y)
            h = np.clip(0.5 + 0.5 * (x - y) / k, 0, 1)
            return mix(y, x, h) + k * h * (1 - h)

        def look(P):
            c, m, t = a.look(P)
            c2, m2, t2 = b.look(P)
            w = smooth(-0.004, 0.004, -b.d(P) - a.d(P))[:, None]
            return mix(c, c2, w), mix(m, m2, w), mix(t, t2, w[:, 0])
        return S(d, look)

    def cut_keep(self, o, k=0.0):
        """Kaiverrus, joka pitää alkuperäisen värin."""
        a = self
        c = a.cut(o, k)
        return S(c.d, a.look)

    def intersect(self, o, k=0.0):
        a, b = self, o

        def d(P):
            x, y = a.d(P), b.d(P)
            if k <= 0:
                return np.maximum(x, y)
            h = np.clip(0.5 + 0.5 * (x - y) / k, 0, 1)
            return mix(y, x, h) + k * h * (1 - h)
        return S(d, a.look)

    def move(self, x=0, y=0, z=0):
        v = np.array([x, y, z], float)
        return S(lambda P: self.d(P - v), lambda P: self.look(P - v))

    def rot(self, x=0, y=0, z=0, about=(0, 0, 0)):
        R = rot(x, y, z)
        c = np.array(about, float)
        f = lambda P: (P - c) @ R + c
        return S(lambda P: self.d(f(P)), lambda P: self.look(f(P)))

    def scale(self, s):
        s = np.array([s, s, s] if np.isscalar(s) else s, float)
        m = s.min()
        return S(lambda P: self.d(P / s) * m, lambda P: self.look(P / s))

    def mirror(self, k=0.0):
        """Peilikuva x-akselin suhteen."""
        def f(P):
            Q = P.copy()
            Q[:, 0] = np.abs(Q[:, 0]) if k <= 0 else np.sqrt(Q[:, 0] ** 2 + k * k)
            return Q
        return S(lambda P: self.d(f(P)), lambda P: self.look(f(P)))

    def warp(self, f, lip=1.0):
        return S(lambda P: self.d(f(P)) * lip, lambda P: self.look(f(P)))

    def bump(self, f):
        """Kohouma: f(P) metreinä ulospäin."""
        return S(lambda P: self.d(P) - f(P), self.look)

    def grow(self, r):
        return S(lambda P: self.d(P) - r, self.look)

    def shell(self, t):
        return S(lambda P: np.abs(self.d(P)) - t, self.look)

    def paint(self, mask, c=None, mat=None, tint=None):
        """Maalaa värin kohtiin, joissa mask(P) on 1."""
        base = self.look

        def look(P):
            col, m, t = base(P)
            w = np.clip(mask(P), 0, 1)[:, None]
            if c is not None:
                cc = c(P) if callable(c) else rgb(c)[None, :]
                col = mix(col, cc, w)
            if mat is not None:
                m = mix(m, np.array(MATS[mat] if isinstance(mat, str) else mat)[None, :], w)
            if tint is not None:
                t = mix(t, tint, w[:, 0])
            return col, m, t
        return S(self.d, look)

    def tone(self, f):
        """Kertoo värin: f(P) -> (N,) tai (N,3)."""
        base = self.look

        def look(P):
            col, m, t = base(P)
            g = f(P)
            return np.clip(col * (g[:, None] if g.ndim == 1 else g), 0, 1), m, t
        return S(self.d, look)

    def grain(self, amount=0.12, f=9.0, seed=0):
        return self.tone(lambda P: 1 + amount * (fbm(P, f, seed) - 0.5) * 2)

    def shade(self, y0, y1, lo=0.75, hi=1.08):
        """Pystysuuntainen liukuväri: alhaalta tummempi."""
        return self.tone(lambda P: mix(lo, hi, smooth(y0, y1, P[:, 1])))


def _union(a, b, k, ck):
    def d(P):
        x, y = a.d(P), b.d(P)
        if k <= 0:
            return np.minimum(x, y)
        h = np.clip(0.5 + 0.5 * (y - x) / k, 0, 1)
        return mix(y, x, h) - k * h * (1 - h)

    def look(P):
        x, y = a.d(P), b.d(P)
        q = (k * 0.35 if ck is None else ck) + 1e-4
        h = smooth(-q, q, y - x)[:, None]
        ca, ma, ta = a.look(P)
        cb, mb, tb = b.look(P)
        return mix(cb, ca, h), mix(mb, ma, h), mix(tb, ta, h[:, 0])
    return S(d, look)


def _flat(c, mat, tint):
    c = rgb(c)
    m = np.array(MATS[mat] if isinstance(mat, str) else mat, float)

    def look(P):
        n = len(P)
        return np.tile(c, (n, 1)), np.tile(m, (n, 1)), np.full(n, float(tint))
    return look


def _place(d, at, r):
    v = np.array(at, float)
    if r is None:
        return lambda P: d(P - v)
    R = rot(*r)
    return lambda P: d((P - v) @ R)


def ball(r, at=(0, 0, 0), c='#fff', mat='matte', rx=None, tint=0):
    """Pallo tai ellipsoidi (r = luku tai (x, y, z))."""
    s = np.array([r, r, r] if np.isscalar(r) else r, float)

    def d(P):
        k0 = np.linalg.norm(P / s, axis=1)
        k1 = np.linalg.norm(P / (s * s), axis=1)
        return np.where(k1 > 1e-9, k0 * (k0 - 1) / np.maximum(k1, 1e-9), -s.min())
    return S(_place(d, at, rx), _flat(c, mat, tint))


def box(size, at=(0, 0, 0), round=0.02, c='#fff', mat='matte', rx=None, tint=0):
    h = np.array(size, float) / 2 - round

    def d(P):
        q = np.abs(P) - h
        return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(axis=1), 0) - round
    return S(_place(d, at, rx), _flat(c, mat, tint))


def cone(a, b, ra, rb, c='#fff', mat='matte', tint=0):
    """Pyöreäpäinen kapseli, jonka säde muuttuu pisteestä a pisteeseen b."""
    a, b = np.array(a, float), np.array(b, float)
    ba = b - a
    l2 = ba @ ba

    def d(P):
        pa = P - a
        h = np.clip(pa @ ba / l2, 0, 1)
        return (np.linalg.norm(pa - h[:, None] * ba, axis=1) - mix(ra, rb, h)) * 0.95
    return S(d, _flat(c, mat, tint))


def tube(pts, radii, c='#fff', mat='matte', k=0.02, tint=0):
    """Ketju kapseleita pisteiden kautta."""
    s = None
    for i in range(len(pts) - 1):
        q = cone(pts[i], pts[i + 1], radii[i], radii[i + 1], c, mat, tint)
        s = q if s is None else _union(s, q, k, None)
    return s


def bezier(a, b, c, n=8):
    a, b, c = (np.array(v, float) for v in (a, b, c))
    t = np.linspace(0, 1, n)[:, None]
    return ((1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c).tolist()


def lathe(profile, at=(0, 0, 0), c='#fff', mat='matte', rx=None, round=0.0, tint=0):
    """Pyörähdyskappale: profile = [(säde, korkeus), ...] suljettuna akseliin."""
    pr = np.array(profile, float)
    pts = np.vstack([[0, pr[0, 1]], pr, [0, pr[-1, 1]]])

    def d(P):
        q = np.stack([np.hypot(P[:, 0], P[:, 2]), P[:, 1]], 1)
        best = np.full(len(P), 1e9)
        sgn = np.ones(len(P))
        n = len(pts)
        for i in range(n):
            a, b = pts[i], pts[(i + 1) % n]
            e = b - a
            w = q - a
            t = np.clip((w @ e) / max(e @ e, 1e-12), 0, 1)
            if not (a[0] == 0 and b[0] == 0):
                best = np.minimum(best, ((w - t[:, None] * e) ** 2).sum(1))
            c1 = q[:, 1] >= a[1]
            c2 = q[:, 1] < b[1]
            c3 = e[0] * w[:, 1] > e[1] * w[:, 0]
            sgn = np.where((c1 & c2 & c3) | (~c1 & ~c2 & ~c3), -sgn, sgn)
        return sgn * np.sqrt(best) - round
    return S(_place(d, at, rx), _flat(c, mat, tint))


def torus(R, r, at=(0, 0, 0), c='#fff', mat='matte', rx=None, tint=0, sy=1.0):
    def d(P):
        q = np.hypot(P[:, 0], P[:, 2]) - R
        return np.hypot(q, P[:, 1] / sy) - r
    return S(_place(d, at, rx), _flat(c, mat, tint))


def prism(n, r, h, at=(0, 0, 0), c='#fff', mat='matte', rx=None, round=0.01, taper=1.0, tint=0):
    """Säännöllinen n-kulmio, korkeus h; taper = yläpään koko suhteessa alapäähän."""
    ang = np.arange(n) * 2 * np.pi / n
    N = np.stack([np.cos(ang), np.sin(ang)], 1)
    ap = r * math.cos(math.pi / n)

    def d(P):
        t = np.clip(P[:, 1] / h + 0.5, -0.2, 1.2)
        k = mix(1.0, taper, t)
        side = (P[:, [0, 2]] @ N.T).max(1) - ap * k + round
        y = np.abs(P[:, 1]) - h / 2 + round
        o = np.hypot(np.maximum(side, 0), np.maximum(y, 0)) + np.minimum(np.maximum(side, y), 0) - round
        return o * 0.9
    return S(_place(d, at, rx), _flat(c, mat, tint))


def plane(n, off, c='#fff', mat='matte'):
    n = np.array(n, float)
    n /= np.linalg.norm(n)
    return S(lambda P: P @ n - off, _flat(c, mat, 0))


def union(*s, k=0.0, ck=None):
    r = s[0]
    for q in s[1:]:
        r = _union(r, q, k, ck)
    return r


# ---------------------------------------------------------------- verkko

def bounds(s, lo, hi, n=40):
    """Tiivis raja-alue karkeasta ruudukosta."""
    lo, hi = np.array(lo, float), np.array(hi, float)
    ax = [np.linspace(lo[i], hi[i], n) for i in range(3)]
    G = np.stack(np.meshgrid(*ax, indexing='ij'), -1).reshape(-1, 3)
    d = s.d(G)
    step = (hi - lo) / (n - 1)
    inside = G[d < np.linalg.norm(step) * 0.6]
    if not len(inside):
        raise ValueError('tyhjä muoto')
    return np.maximum(inside.min(0) - step, lo), np.minimum(inside.max(0) + step, hi)


def polygonize(s, lo=(-1.5, -0.5, -1.5), hi=(1.5, 2.5, 1.5), cells=90):
    """Surface nets + pisteiden siirto tarkasti pinnalle. Palauttaa kärjet ja nelikulmiot."""
    lo, hi = bounds(s, lo, hi)
    size = hi - lo
    h = size.max() / cells
    n = np.ceil(size / h).astype(int) + 3
    ax = [lo[i] - h + np.arange(n[i]) * h for i in range(3)]
    D = np.empty(n)
    for i in range(0, n[0], 16):
        G = np.stack(np.meshgrid(ax[0][i:i + 16], ax[1], ax[2], indexing='ij'), -1)
        D[i:i + 16] = s.d(G.reshape(-1, 3)).reshape(G.shape[:3])
    neg = D < 0
    corner = [(a, b, c) for a in (0, 1) for b in (0, 1) for c in (0, 1)]
    cut = lambda A, o: A[o[0]:n[0] - 1 + o[0], o[1]:n[1] - 1 + o[1], o[2]:n[2] - 1 + o[2]]
    cnt = sum(cut(neg, o).astype(int) for o in corner)
    act = (cnt > 0) & (cnt < 8)
    idx = np.argwhere(act)
    ids = np.full(act.shape, -1)
    ids[act] = np.arange(len(idx))
    acc = np.zeros((len(idx), 3))
    num = np.zeros(len(idx))
    for o in corner:
        for a in range(3):
            if o[a]:
                continue
            q = list(o)
            q[a] = 1
            d0 = cut(D, o)[act]
            d1 = cut(D, q)[act]
            m = (d0 < 0) != (d1 < 0)
            t = np.where(m, d0 / np.where(m, d0 - d1, 1), 0)
            p = np.array(o, float)[None, :].repeat(len(idx), 0)
            p[:, a] += t
            acc += p * m[:, None]
            num += m
    V = lo - h + (idx + acc / num[:, None]) * h
    F = []
    for a in range(3):
        b, c = (a + 1) % 3, (a + 2) % 3
        sl0 = [slice(1, n[i] - 1) for i in range(3)]
        sl1 = list(sl0)
        sl1[a] = slice(2, n[a])
        A, B = neg[tuple(sl0)], neg[tuple(sl1)]
        e = np.argwhere(A != B) + 1
        flip = neg[tuple(e.T)]

        def cell(db, dc):
            q = e.copy()
            q[:, b] -= db
            q[:, c] -= dc
            return ids[tuple(q.T)]
        q = np.stack([cell(0, 0), cell(1, 0), cell(1, 1), cell(0, 1)], 1)
        q[~flip] = q[~flip][:, ::-1]
        # Ulkopuolelta katsottuna vastapäivään.
        F.append(q)
    F = np.vstack(F)
    F = F[(F >= 0).all(1)]
    V = project(s, V, h)
    return V, F, h


def grad(s, V, e=1e-3):
    g = np.stack([s.d(V + np.eye(3)[i] * e) - s.d(V - np.eye(3)[i] * e) for i in range(3)], 1)
    return g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)


def project(s, V, h, it=3):
    V = V.copy()
    V0 = V.copy()
    for _ in range(it):
        V -= grad(s, V, h * 0.2) * np.clip(s.d(V), -h, h)[:, None] * 0.8
    far = np.linalg.norm(V - V0, axis=1) > h * 1.2
    V[far] = V0[far]
    return V


_DIRS = None


def occlusion(s, V, N, reach=0.35, rays=26):
    """Ympäristön varjostus: kuinka paljon taivasta kärki näkee."""
    global _DIRS
    if _DIRS is None:
        i = np.arange(rays) + 0.5
        ph = np.arccos(1 - 2 * i / rays)
        th = np.pi * (1 + 5 ** 0.5) * i
        _DIRS = np.stack([np.cos(th) * np.sin(ph), np.cos(ph), np.sin(th) * np.sin(ph)], 1)
    tot = np.zeros(len(V))
    wt = np.zeros(len(V))
    for D in _DIRS:
        c = N @ D
        up = 0.65 + 0.35 * D[1]
        w = np.maximum(c, 0) * up
        m = c > 0.05
        if not m.any():
            continue
        vis = np.ones(m.sum())
        P = V[m] + N[m] * 0.012
        t = 0.02
        while t < reach:
            d = s.d(P + D * t)
            vis = np.minimum(vis, np.clip(0.5 + 6.0 * d / t, 0, 1))
            t *= 1.7
        tot[m] += w[m] * vis
        wt[m] += w[m]
    return tot / np.maximum(wt, 1e-6)
