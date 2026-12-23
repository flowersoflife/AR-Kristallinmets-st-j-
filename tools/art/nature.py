"""Luonto: puut, kivet, saari, kukat ja jääkiteet."""
import numpy as np
from sdf import *
from pack import Part
from sheet import around, blade, petal, skirt

SNOW = '#f4f8ff'


def snowcap(s, amount=0.03, ny=0.45, seed=0, c=SNOW):
    """Lumi muodon ylöspäin osoittaville pinnoille."""
    def d(P):
        e = 0.01
        g = s.d(P + np.array([0, e, 0])) - s.d(P - np.array([0, e, 0]))
        up = smooth(ny, 1.0, g / (2 * e))
        return s.d(P) - amount * up * (0.7 + 0.6 * noise(P, 9, seed)) + 0.004
    return S(d, ball(1, c=c, mat='snow').look)


def smax(x, y, k):
    h = np.clip(0.5 + 0.5 * (x - y) / k, 0, 1)
    return mix(y, x, h) + k * h * (1 - h)


def snowfield():
    """Kylän lumihanki: pehmeä reuna, kinoksia ja tallattu polku ovelle (+z). Säde noin 0,5."""
    def d(P):
        a = np.arctan2(P[:, 0], P[:, 2])
        q = np.hypot(P[:, 0], P[:, 2])
        r = 0.5 * (1 + 0.05 * np.sin(a * 3 + 0.5) + 0.035 * np.sin(a * 7 + 2) + 0.02 * np.sin(a * 11 + 1))
        flat = P * np.array([1.0, 0.0, 1.0])
        top = 0.07 - 0.03 * smooth(0.55, 1.05, q / r) + 0.034 * (fbm(flat, 5, 3) - 0.5) - 0.02 * path(P)
        return smax(smax((q - r) * 0.85, P[:, 1] - top, 0.055), -P[:, 1], 0.012)

    def path(P):
        x = P[:, 0] - 0.05 * np.sin(P[:, 2] * 9)
        return smooth(0.085, 0.045, np.abs(x)) * smooth(0.1, 0.2, P[:, 2])
    s = S(d, ball(1, c=SNOW, mat='snow').look)
    for x, z, rx, ry, rz in ((0.36, -0.2, 0.15, 0.085, 0.12), (-0.38, -0.12, 0.13, 0.075, 0.15), (-0.2, -0.38, 0.17, 0.07, 0.1), (0.4, 0.17, 0.09, 0.06, 0.1), (-0.33, 0.27, 0.1, 0.055, 0.09)):
        s = s.add(ball((rx, ry, rz), (x, 0.05, z), SNOW, 'snow'), k=0.05)
    dip = lambda P: smooth(0.56, 0.38, fbm(P * np.array([1.0, 0.0, 1.0]), 5, 3))
    s = s.paint(lambda P: 0.5 * dip(P), '#c2d3f0').paint(lambda P: 0.95 * path(P), '#93abd6').paint(lambda P: 0.8 * smooth(0.055, 0.0, P[:, 1]), '#a3bce6').grain(0.05, 14)
    return {'': Part([(s, 900, 120)])}


def spruce(h=2.0, r=0.62, tiers=6, seed=1, c0='#1d4a3a', c1='#4c9a6a'):
    trunk = cone((0, 0, 0), (0, h * 0.5, 0), 0.085, 0.05, '#7a5136', 'wood').bump(lambda P: 0.01 * np.sin(np.arctan2(P[:, 0], P[:, 2]) * 9))
    core = cone((0, h * 0.22, 0), (0, h * 0.92, 0), r * 0.62, 0.01, c0, 'leaf')
    L = [(trunk, 60, 40)]
    for i in range(tiers):
        t = i / tiers
        y = h * (0.13 + 0.74 * t)
        rr = r * (1 - t) ** 0.8 + 0.05
        hh = h * 0.27 * (1 - 0.35 * t)
        n = 9 - i
        L.append(skirt(y, rr, hh, n, c0, c1, ph=i * 0.9 + seed, seed=seed + i))
        L.append(skirt(y, rr * 0.93, hh * 1.03, n, '#dbe8fb', SNOW, ph=i * 0.9 + seed, seed=seed + i, mat='snow', lift=0.05, jag=0.4, droop=0.2))
    return {'': Hidden(L, core)}


class Hidden(Part):
    """Pala, jonka varjostuksessa on mukana näkymätön täyte."""

    def __init__(self, layers, fill, pivot=(0, 0, 0)):
        super().__init__(layers, pivot)
        self.s = fill if self.s is None else self.s | fill


def rock(seed=0, snow=True):
    s = ball((0.42, 0.3, 0.34), (0, 0.16, 0), '#8d929b', 'stone').add(ball((0.26, 0.22, 0.24), (0.26, 0.1, 0.12), '#8d929b', 'stone'), k=0.05)
    rnd = np.random.RandomState(seed)
    for _ in range(9):
        n = rnd.randn(3)
        n[1] = abs(n[1])
        s = s.intersect(plane(n, 0.3 + 0.12 * rnd.rand() + 0.12 * n[1] / np.linalg.norm(n)), 0.015)
    s = s.bump(lambda P: 0.012 * (fbm(P, 8, seed) - 0.5)).grain(0.3, 6).intersect(plane((0, -1, 0), 0.0))
    return {'': Part([(s, 300, 60, 32)] + ([(snowcap(s, 0.05, 0.4, seed), 260, 60)] if snow else []))}


def stump():
    """Kanto: kylän paikka lattialla."""
    def d(P):
        a = np.arctan2(P[:, 0], P[:, 2])
        q = np.hypot(P[:, 0], P[:, 2])
        root = 0.16 * smooth(0.28, 0.0, P[:, 1]) * (0.5 + 0.5 * np.cos(a * 5 + 0.6)) ** 1.5
        r = 0.5 + root + 0.014 * np.sin(a * 19) + 0.02 * np.sin(a * 7 + 1)
        return np.maximum((q - r) * 0.8, np.abs(P[:, 1] - 0.16) - 0.16)
    s = S(d, ball(1, c='#7a5438', mat='wood').look).grain(0.35, 10)
    top = lathe([(0.475, 0.31), (0.485, 0.335)], c='#d9ab74', mat='wood', round=0.012).tone(lambda P: 0.86 + 0.16 * np.sin(np.hypot(P[:, 0] * 1.05 + 0.02, P[:, 2]) * 95 + 2 * noise(P, 6)))
    moss = ball((0.2, 0.05, 0.16), (0.36, 0.31, 0.2), '#7ea648', 'leaf').add(ball((0.16, 0.09, 0.1), (0.5, 0.2, 0.22), '#6f9440', 'leaf'), k=0.05).bump(lambda P: 0.03 * noise(P, 18)).grain(0.4, 14)
    return {'': Part([(s, 620, 80, 40), (top, 420, 70), (moss, 260, 50)])}


def island():
    """Leijuva saari: ylimääräinen paikka huoneisiin, joissa on vähän huonekaluja."""
    s = S(lambda P: (np.hypot(P[:, 0], P[:, 2]) - 0.62 * np.clip(1 + P[:, 1] * 1.25, 0.02, 1) ** 0.75 * (1 + 0.12 * np.sin(np.arctan2(P[:, 0], P[:, 2]) * 5 + 1))) * 0.6, ball(1, c='#8a7462', mat='stone').look)
    s = s.intersect(plane((0, 1, 0), -0.02), 0.03).bump(lambda P: 0.07 * (fbm(P, 5, 2) - 0.5)).grain(0.35, 7).shade(-0.75, 0.0, 0.62, 1.05)
    grass = S(lambda P: np.maximum((np.hypot(P[:, 0], P[:, 2]) - 0.63 * (1 + 0.12 * np.sin(np.arctan2(P[:, 0], P[:, 2]) * 5 + 1)) - 0.02 * np.sin(np.arctan2(P[:, 0], P[:, 2]) * 23)) * 0.8, np.abs(P[:, 1] + 0.035 + 0.05 * np.hypot(P[:, 0], P[:, 2])) - 0.05), ball(1, c='#7fae4a', mat='leaf').look).grow(0.012).grain(0.3, 9)
    roots = None
    for i in range(5):
        a = i * 1.26 + 0.3
        q = tube(bezier((0.3 * np.cos(a), -0.35, 0.3 * np.sin(a)), (0.32 * np.cos(a), -0.6, 0.3 * np.sin(a)), (0.2 * np.cos(a + 0.5), -0.75, 0.2 * np.sin(a + 0.5)), 6), [0.03, 0.026, 0.02, 0.016, 0.01, 0.004], '#6b4a30', 'wood')
        roots = q if roots is None else roots | q
    return {'': Part([(s, 700, 80), (grass, 620, 80), (roots, 260, 70)])}


def heart_flower(stage=3):
    """Sydänkukka: kasvattaa kevättä ympärilleen. Kolme kasvuvaihetta."""
    g = '#4f9a4a'
    leaves = around(petal(0.36, 0.085, '#3c8a45', '#86cf5e', 0.42, 0.75, 0.4, n=7), 6, 0, 0, 0.02, 0.015)
    h = [0.3, 0.44, 0.56][stage - 1]
    stem = tube(bezier((0, 0, 0), (0.05, h * 0.5, 0.0), (0, h, 0.0), 6), [0.034, 0.028, 0.026, 0.025, 0.026, 0.034], g, 'leaf')
    L = [leaves, (stem, 90, 60)]
    if stage == 1:
        bud = ball((0.085, 0.12, 0.085), (0, h + 0.07, 0), '#ffffff', 'leaf', tint=1.0).bump(lambda P: 0.008 * np.sin(np.arctan2(P[:, 0], P[:, 2]) * 5 + P[:, 1] * 24)).shade(h, h + 0.18, 0.8, 1.1)
        return {'': Part(L + [(bud, 260, 50), around(petal(0.13, 0.05, '#3c8a45', '#7cc75a', 0.85, 0.1, 0.5), 5, 0, 0, h - 0.02, 0.02)])}
    k = 1.0 if stage == 2 else 1.3
    L += [around(petal(0.27 * k, 0.1 * k, '#a8a8a8', '#ffffff', 0.42, 0.62, 0.35, n=7, tint=1.0), 6, 0, 0, h, 0.012),
          around(petal(0.21 * k, 0.082 * k, '#c4c4c4', '#ffffff', 0.72, 0.6, 0.45, n=6, tint=0.8), 6, 30, 0, h + 0.012, 0.01),
          around(petal(0.13 * k, 0.05 * k, '#e4e4e4', '#ffffff', 0.95, 0.5, 0.5, n=5, tint=0.55), 5, 10, 0, h + 0.02, 0.008)]
    L.append((ball((0.042 * k, 0.05 * k, 0.042 * k), (0, h + 0.055 * k, 0), '#ffe27a', 'glow'), 90, 30))
    if stage == 3:
        for a in (40, 160, 280):
            c, s_ = np.cos(np.radians(a)), np.sin(np.radians(a))
            b = tube(bezier((0, 0.12, 0), (0.14 * c, 0.2, 0.14 * s_), (0.25 * c, 0.33, 0.25 * s_), 5), [0.018, 0.017, 0.016, 0.016, 0.018], g, 'leaf')
            L += [(b, 60, 50), (ball((0.05, 0.066, 0.05), (0.25 * c, 0.375, 0.25 * s_), '#ffffff', 'leaf', tint=0.9), 90, 30), around(petal(0.08, 0.03, '#3c8a45', '#7cc75a', 0.8, 0.1, 0.5, n=4, m=3), 4, 0, 0, 0.315, 0.012).move(0.25 * c, 0, 0.25 * s_)]
    return {'': Hidden(L, ball((0.09 * k, 0.05, 0.09 * k), (0, h, 0)))}


def crystal(pts, c0='#7cc0f0', c1='#f4fcff', mat='ice', n=6):
    """Rypäs kuusikulmaisia kiteitä: pts = [(x, z, kallistus-x, kallistus-z, säde, korkeus)]."""
    s = None
    for x, z, rx, rz, r, h in pts:
        q = prism(n, r, h, (0, h / 2, 0), c0, mat, round=0.004).intersect(S(lambda P, r=r, h=h: ((P[:, 1] - h) * 0.6 + np.hypot(P[:, 0], P[:, 2]) * 0.8 - 0.0) * 0.9, None))
        q = q.paint(lambda P, h=h: smooth(0.1 * h, 0.95 * h, P[:, 1]), c1).rot(rx, 0, rz).move(x, 0, z)
        s = q if s is None else s | q
    return s


def frost_heart(stage=3):
    P3 = [(0, 0, 0, 0, 0.095, 0.62), (0.1, 0.03, 8, -22, 0.062, 0.42), (-0.1, 0.05, 10, 20, 0.058, 0.38), (0.02, -0.11, -24, 4, 0.06, 0.4), (-0.03, 0.12, 28, 5, 0.052, 0.3), (0.14, -0.1, -20, -32, 0.045, 0.26), (-0.15, -0.08, -18, 34, 0.045, 0.25), (0.13, 0.13, 32, -28, 0.038, 0.2)]
    k = [0.55, 0.8, 1.05][stage - 1]
    n = [4, 6, 8][stage - 1]
    s = crystal([(x * k, z * k, a, b, r * (0.75 + 0.25 * k), h * k) for x, z, a, b, r, h in P3[:n]])
    s = s.paint(lambda P: P[:, 0] * 0 + 1, tint=0.85)
    base = ball((0.24 * k, 0.05, 0.24 * k), (0, 0, 0), SNOW, 'snow').bump(lambda P: 0.03 * noise(P, 12))
    core = ball(0.05 * k, (0, 0.16 * k, 0.1 * k), '#c4f1ff', 'glow')
    return {'': Part([(s, 150 + 60 * n, 100, 30), (base, 200, 50), (core, 60, 20)])}


def small(kind):
    g = '#5aa84c'
    if kind == 'grass':
        b = [blade(0.3 + 0.12 * ((i * 7) % 5) / 5, 0.03, 0.25 + 0.4 * ((i * 3) % 4) / 4, '#2f7a35', '#a4dc62').rot(0, i * 51.4 + 9, 0).move(0.035 * np.cos(i * 2.2), 0, 0.035 * np.sin(i * 2.2)) for i in range(7)]
        return {'': Part([b[0].join(*b[1:])])}
    stem = lambda h, r=0.011: blade(h, r, 0.0, '#3f8f42', '#6cb955', 2).join(blade(h, r, 0.0, '#3f8f42', '#6cb955', 2).rot(0, 90, 0))
    if kind == 'daisy':
        return {'': Part([stem(0.24), around(petal(0.1, 0.034, '#fff3d0', '#ffffff', 0.12, 0.25, 0.2, n=4, m=3), 8, 0, 0, 0.24, 0.02), (ball((0.036, 0.024, 0.036), (0, 0.252, 0), '#ffc93c', 'leaf'), 40, 20)])}
    if kind == 'tulip':
        p = petal(0.17, 0.07, '#b8b8b8', '#ffffff', 0.98, -0.02, 0.55, n=5, m=4, tint=1.0)
        lv = petal(0.24, 0.03, '#3c8a45', '#86cf5e', 0.85, 0.35, 0.4, n=5, m=3)
        return {'': Part([stem(0.23, 0.014), around(p, 3, 0, 0, 0.22, 0.028), around(p, 3, 60, 0, 0.218, 0.04), lv, lv.rot(0, 160, 0)])}
    if kind == 'bell':
        L = [stem(0.32)]
        for y, a in ((0.3, 0), (0.24, 130), (0.18, 250)):
            c, q = np.cos(np.radians(a)), np.sin(np.radians(a))
            L.append((lathe([(0.012, 0.0), (0.03, -0.012), (0.034, -0.045), (0.05, -0.07)], c='#8b97ff', mat='leaf', round=0.004).move(0.07 * c, y, 0.07 * q), 60, 24))
            L.append((cone((0, y - 0.02, 0), (0.07 * c, y + 0.012, 0.07 * q), 0.007, 0.006, g, 'leaf'), 12, 30))
        return {'': Part(L)}
    if kind == 'clover':
        return {'': Part([stem(0.13), around(petal(0.11, 0.055, '#3f9a45', '#7fd062', 0.1, 0.2, 0.2, n=4, m=3), 3, 0, 0, 0.13, 0.005)])}
    if kind == 'mushroom':
        c = ball((0.1, 0.07, 0.1), (0, 0.15, 0), '#e0452f', 'gloss').cut(ball((0.12, 0.06, 0.12), (0, 0.1, 0), '#fbeed6'))
        for k in range(6):
            a = k * 1.05
            c = c.paint(lambda P, a=a, k=k: (np.linalg.norm(P - np.array([0.06 * np.cos(a), 0.2 - 0.012 * (k % 2), 0.06 * np.sin(a)]), axis=1) < 0.017).astype(float), '#fff8ea')
        return {'': Part([(c, 200, 60), (cone((0, 0, 0), (0, 0.13, 0), 0.032, 0.024, '#fbeed6'), 30, 24)])}
    if kind == 'shard':
        return {'': Part([(crystal([(0, 0, 0, 0, 0.03, 0.24), (0.035, 0.01, 10, -26, 0.02, 0.15), (-0.03, 0.02, 14, 24, 0.019, 0.13)]), 72, 70, 30)])}
    if kind == 'frostfern':
        L = []
        for i in range(5):
            q = [blade(0.24, 0.014, 0.75, '#8fd0f4', '#ffffff', 4, 'ice')]
            for t in (0.4, 0.62, 0.82):
                for sg in (-1, 1):
                    q.append(blade(0.1 * (1.35 - t), 0.011, 0.3, '#a9dcf6', '#ffffff', 2, 'ice').rot(35, sg * 62, 0).move(0, 0.24 * t * (1 - 0.13 * t), 0.18 * t * t))
            L.append(q[0].join(*q[1:]).rot(0, i * 72, 0))
        return {'': Part(L)}
    if kind == 'drift':
        s = ball((0.1, 0.055, 0.09), (-0.02, 0.0, 0.0), SNOW, 'snow').add(ball((0.065, 0.045, 0.06), (0.07, 0.0, 0.03), SNOW, 'snow'), ball((0.05, 0.04, 0.05), (0.0, 0.0, -0.075), SNOW, 'snow'), ball((0.018, 0.018, 0.018), (0.12, 0.008, -0.05), SNOW, 'snow'), ball((0.014, 0.014, 0.014), (-0.115, 0.006, 0.06), SNOW, 'snow'), k=0.03)
        s = s.bump(lambda P: 0.012 * (noise(P, 26) - 0.4)).intersect(plane((0, -1, 0), 0.0)).paint(lambda P: 0.75 * smooth(0.028, 0.0, P[:, 1]), '#b4c9ea')
        return {'': Part([(s, 170, 60)])}
    raise KeyError(kind)


def seed(ice=False):
    if ice:
        return {'': Part([(crystal([(0, 0, 0, 0, 0.07, 0.2)]) | crystal([(0, 0, 180, 0, 0.07, 0.14)]), 60, 40, 30)])}
    return {'': Part([(ball((0.075, 0.1, 0.075), (0, 0, 0), '#ffcf5a', 'glow'), 100, 30), around(petal(0.22, 0.06, '#ff7fa8', '#ffd3e0', 0.9, 0.3, 0.4), 4, 0, 0, 0.05, 0.03)])}


def build(pk):
    pk.model('kuusi', lambda: spruce())
    pk.model('kuusi2', lambda: spruce(1.25, 0.46, 4, 3, '#25573f', '#5cab74'))
    pk.model('kivi1', lambda: rock(3))
    pk.model('kivi2', lambda: rock(8))
    pk.model('kanto', stump)
    pk.model('saari', island)
    for i in (1, 2, 3):
        pk.model(f'kukka{i}', lambda i=i: heart_flower(i))
        pk.model(f'jaa{i}', lambda i=i: frost_heart(i))
    for k in ('grass', 'daisy', 'tulip', 'bell', 'clover', 'mushroom', 'shard', 'frostfern', 'drift'):
        pk.model(k, lambda k=k: small(k), None, 0.12, 0.6)
    pk.model('hanki', snowfield)
    pk.model('siemen', lambda: seed(False))
    pk.model('jaasiemen', lambda: seed(True))
