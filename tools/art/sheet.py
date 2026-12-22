"""Ohuet pinnat suoraan verkkona: terälehdet, ruohot, oksat ja kankaat."""
import math
import numpy as np
from sdf import MATS, rgb, rot, mix, noise


class Sheet:
    """Valmis verkko, jolla on omat värit. proxy = karkea muoto muiden varjostusta varten (voi puuttua)."""

    def __init__(self, V, T, N, C, M, t):
        self.V, self.T, self.N, self.C, self.M, self.t = V, T, N, C, M, t

    def _map(self, V, N):
        return Sheet(V, self.T, N, self.C, self.M, self.t)

    def rot(self, x=0, y=0, z=0):
        R = rot(x, y, z)
        return self._map(self.V @ R.T, self.N @ R.T)

    def move(self, x=0, y=0, z=0):
        return self._map(self.V + np.array([x, y, z], float), self.N)

    def scale(self, s):
        s = np.array([s, s, s] if np.isscalar(s) else s, float)
        N = self.N / s
        return self._map(self.V * s, N / np.linalg.norm(N, axis=1, keepdims=True))

    def tone(self, f):
        g = f(self.V)
        self.C = np.clip(self.C * (g[:, None] if g.ndim == 1 else g), 0, 1)
        return self

    def join(self, *o):
        a = [self, *o]
        n = np.cumsum([0] + [len(s.V) for s in a])
        return Sheet(np.vstack([s.V for s in a]), np.vstack([s.T + n[i] for i, s in enumerate(a)]), np.vstack([s.N for s in a]), np.vstack([s.C for s in a]), np.vstack([s.M for s in a]), np.concatenate([s.t for s in a]))


def grid(P, C, mat, both=True, closed=False, tint=0.0, up=None):
    """Ruudukkopinta: P (rivit, sarakkeet, 3), C (rivit, sarakkeet, 3)."""
    r, c = P.shape[:2]
    V = P.reshape(-1, 3)
    idx = np.arange(r * c).reshape(r, c)
    T = []
    for i in range(r - 1):
        for j in range(c if closed else c - 1):
            k = (j + 1) % c
            T += [[idx[i, j], idx[i, k], idx[i + 1, k]], [idx[i, j], idx[i + 1, k], idx[i + 1, j]]]
    T = np.array(T)
    a, b, d = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    fn = np.cross(b - a, d - a)
    ok = np.linalg.norm(fn, axis=1) > 1e-12
    T, fn = T[ok], fn[ok]
    N = np.zeros_like(V)
    for k in range(3):
        np.add.at(N, T[:, k], fn)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
    if up is not None and (N @ np.array(up, float)).mean() < 0:
        N, T = -N, T[:, ::-1]
    m = np.tile(np.array(MATS[mat] if isinstance(mat, str) else mat, float), (len(V), 1))
    s = Sheet(V, T, N, C.reshape(-1, 3), m, np.full(len(V), float(tint)) if np.isscalar(tint) else tint.reshape(-1))
    if both:
        s = s.join(Sheet(V - N * 0.0015, T[:, ::-1], -N, s.C * 0.82, m, s.t))
    return s


def petal(l, w, c0, c1, lift=0.35, curl=0.5, cup=0.25, tip=1.0, n=6, m=4, mat='leaf', tint=0.0, both=True):
    """Terälehti z-suuntaan: nousee (lift), kääntyy päästä (curl) ja on kourumainen (cup)."""
    t = np.linspace(0, 1, n)[:, None]
    u = np.linspace(-1, 1, m)[None, :]
    prof = w * (np.sin(np.pi * np.clip(t, 0, 1) ** 0.8) ** 0.75 * (1 - 0.15 * t)) * tip + w * 0.12 * (1 - t)
    x = u * prof
    a = lift * np.pi / 2 + (-curl * np.pi / 2) * t ** 1.5
    dz = np.cos(a) * l / (n - 1)
    dy = np.sin(a) * l / (n - 1)
    z = np.cumsum(np.vstack([np.zeros((1, 1)), dz[:-1]]), 0) * np.ones_like(u)
    y = np.cumsum(np.vstack([np.zeros((1, 1)), dy[:-1]]), 0) + cup * w * (u ** 2) * np.sin(np.pi * t)
    P = np.stack([x, y, z], -1)
    k = (t * np.ones_like(u))[..., None]
    C = mix(rgb(c0), rgb(c1), k) * (1 - 0.13 * (1 - np.abs(u[..., None])) * (1 - k))
    return grid(P, C, mat, both, tint=tint, up=(0, 1, 0))


def around(s, n, ph=0.0, tilt=0.0, y=0.0, out=0.0):
    r = [s.rot(tilt, 0, 0).move(0, 0, out).rot(0, 360 / n * i + ph, 0).move(0, y, 0) for i in range(n)]
    return r[0].join(*r[1:])


def blade(h, w, lean, c0, c1, n=4, mat='leaf'):
    t = np.linspace(0, 1, n)[:, None]
    u = np.array([[-1.0, 1.0]])
    P = np.stack([u * w * (1 - t) ** 0.7, h * t * np.ones_like(u) * (1 - 0.18 * lean * t), lean * h * t ** 2 * np.ones_like(u)], -1)
    C = mix(rgb(c0), rgb(c1), (t * np.ones_like(u))[..., None])
    s = grid(P, C, mat, True, up=(0, 0, -1))
    # Ruohon normaalit osoittavat ylös, jolloin valo osuu tasaisesti koko nurmeen.
    s.N = s.N * 0.35 + np.array([0, 1, 0]) * 0.8
    s.N /= np.linalg.norm(s.N, axis=1, keepdims=True)
    return s


def skirt(y, r, h, n, c0, c1, droop=0.22, jag=0.24, ph=0.0, mat='leaf', lift=0.0, seed=0, inner=0.1):
    """Kuusen oksakerros: hameen reuna on sahalaitainen ja roikkuu."""
    m = n * 4
    a = np.arange(m) / m * 2 * np.pi + ph
    saw = np.array([0.0, 0.55, 1.0, 0.55])[np.arange(m) % 4]
    rnd = np.random.RandomState(seed)
    long = np.repeat(0.9 + 0.2 * rnd.rand(n), 4)
    rows, cols = [], []
    for k, (rr, yy) in enumerate(((0.0, 1.0), (0.42, 0.5), (0.8, 0.13), (1.0, 0.0))):
        e = 1 + (jag * (saw - 0.6) * long) * (rr ** 2)
        R = (inner * r * (1 - rr) * (0 if k == 0 else 1) + r * rr) * e * (long ** (rr))
        Y = y + h * yy - droop * r * rr ** 2 * (0.45 + 0.75 * saw) + lift
        rows.append(np.stack([R * np.sin(a), Y * np.ones(m), R * np.cos(a)], -1))
        cols.append(mix(rgb(c0), rgb(c1), (rr * (0.35 + 0.65 * saw))[:, None]))
    # Alapuoli, joka sulkee muodon varjoon.
    rows.append(rows[-1] * np.array([0.35, 1, 0.35]) + np.array([0, h * 0.06, 0]))
    cols.append(np.tile(rgb(c0) * 0.45, (m, 1)))
    s = grid(np.stack(rows), np.stack(cols), mat, False, True)
    if (s.N[: m * 4] * s.V[: m * 4] * np.array([1, 0, 1])).sum() < 0:
        s.N, s.T = -s.N, s.T[:, ::-1]
    return s


def slab(size, c, mat='wood', tint=0.0, bevel=0.0, taper=1.0):
    """Suorakulmainen pala, jolla on terävät särmät. taper = etureunan leveys."""
    x, y, z = np.array(size, float) / 2
    F = [((-x, y, -z), (-x * taper, y, z), (x * taper, y, z), (x, y, -z)), ((-x, -y, z), (x, -y, z), (x, -y, -z), (-x, -y, -z)),
         ((-x * taper, y, z), (-x * taper, -y, z), (x * taper, -y, z), (x * taper, y, z)), ((x, y, -z), (x, -y, -z), (-x, -y, -z), (-x, y, -z)),
         ((x * taper, y, z), (x * taper, -y, z), (x, -y, -z), (x, y, -z)), ((-x, y, -z), (-x, -y, -z), (-x * taper, -y, z), (-x * taper, y, z))]
    V, T, N = [], [], []
    for q in F:
        q = np.array(q)
        n = np.cross(q[1] - q[0], q[3] - q[0])
        n /= np.linalg.norm(n)
        i = len(V)
        V += q.tolist()
        N += [n] * 4
        T += [[i, i + 1, i + 2], [i, i + 2, i + 3]]
    n = len(V)
    return Sheet(np.array(V), np.array(T), np.array(N), np.tile(rgb(c), (n, 1)), np.tile(np.array(MATS[mat] if isinstance(mat, str) else mat, float), (n, 1)), np.full(n, float(tint)))


def shingle(w, l, t, k, tint=1.0, c='#ffffff'):
    s = slab((w, t, l), c, 'wood', tint, taper=0.86)
    s.C = np.clip(s.C * k, 0, 1)
    return s


def gable_roof(w, d, h, y, over=0.07, rows=4, cols=8, tint=1.0, c='#ffffff', seed=0):
    """Harjakatto irtopaanuista, harja x-suuntaan."""
    rnd = np.random.RandomState(seed + 3)
    ang = math.degrees(math.atan2(h, d / 2))
    L = math.hypot(h, d / 2) + over
    W = w + 2 * over
    out = []
    for side in (0, 180):
        for r in range(rows):
            s0 = L * r / rows
            n = cols + (r % 2)
            cw = W / cols
            for i in range(n):
                x = -W / 2 + cw * (i + (0.5 if r % 2 == 0 else 0.0))
                ww = cw * 0.95
                if r % 2 and i in (0, n - 1):
                    ww *= 0.5
                    x += cw * (0.25 if i == 0 else -0.25)
                k = 0.84 + 0.24 * rnd.rand()
                q = shingle(ww, L / rows * 1.22, 0.026, k, tint, c).rot(-4 + 2.5 * rnd.rand(), 0, 0).move(0, 0.018 + 0.004 * rnd.rand(), s0 + L / rows * 0.56)
                q = q.rot(ang, 0, 0).move(x, y + h, 0)
                out.append(q.rot(0, side, 0))
        ridge = slab((W, 0.05, 0.05), '#d9d9d9' if tint else c, 'wood', tint).rot(45, 0, 0).move(0, y + h + 0.012, 0)
    # Aluskatto sulkee raot.
    for side in (0, 180):
        out.append(slab((W * 0.97, 0.02, L), '#5a3a26', 'wood').move(0, -0.004, L / 2).rot(ang, 0, 0).move(0, y + h, 0).rot(0, side, 0))
    out.append(ridge)
    return out[0].join(*out[1:])


def cone_roof(r, h, y, rows=5, n=14, x=0, z=0, tint=1.0, c='#ffffff', seed=0, flare=0.18):
    """Kartiokatto irtopaanuista; alareuna levenee kuin noidan hatussa."""
    rnd = np.random.RandomState(seed + 9)
    out = []
    prof = lambda t: (r * ((1 - t) * (1 - flare) + flare * (1 - t) ** 3.2), y + h * t)
    for k in range(rows):
        t0, t1 = k / rows, min(1.0, (k + 1.28) / rows)
        r0, y0 = prof(t0)
        r1, y1 = prof(t1)
        m = max(6, round(n * (0.35 + 0.65 * r0 / r)))
        for i in range(m):
            a = 360 / m * (i + 0.5 * (k % 2))
            w0, w1 = 2 * r0 * math.tan(math.pi / m) * 0.985, 2 * max(r1, 0.004) * math.tan(math.pi / m) * 0.985
            l = math.hypot(r0 - r1, y1 - y0)
            s = slab((w1, 0.022, l), c, 'wood', tint, taper=w0 / max(w1, 1e-4))
            s.C = np.clip(s.C * (0.84 + 0.24 * rnd.rand()), 0, 1)
            e = math.degrees(math.atan2(y1 - y0, r0 - r1))
            s = s.rot(e - 3 + 2 * rnd.rand(), 0, 0).move(0, (y0 + y1) / 2, (r0 + r1) / 2 + 0.008)
            out.append(s.rot(0, a, 0))
    return out[0].join(*out[1:]).move(x, 0, z)


def gores(prof, n, c, tints, mat='cloth', dent=0.05):
    """Pallon kangas lohkoina: prof = [(säde, korkeus)], joka toinen lohko saa sävyn."""
    pr = np.array(prof, float)
    out = []
    for i in range(n):
        a = np.linspace(0, 1, 4)
        A = (i + a) * 2 * np.pi / n
        b = 1 - dent * (2 * a - 1) ** 2
        P = np.stack([pr[:, :1] * np.sin(A) * b, np.repeat(pr[:, 1:], 4, 1), pr[:, :1] * np.cos(A) * b], -1)
        s = grid(P, np.ones(P.shape) * rgb(c[i % len(c)]), mat, False, tint=tints[i % len(tints)])
        if ((s.N * s.V)[:, [0, 2]]).sum() < 0:
            s.N, s.T = -s.N, s.T[:, ::-1]
        out.append(s)
    return out[0].join(*out[1:])
