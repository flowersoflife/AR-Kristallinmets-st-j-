"""Rakennukset, aseet ja esineet."""
import numpy as np
from sdf import *
from pack import Part
from nature import SNOW, Hidden, crystal, snowcap
from sheet import Sheet, cone_roof, gable_roof, gores, grid

WOOD = '#a9744a'
WOOD2 = '#8a5c39'
STONE = '#a7a9b0'


def join(*s):
    r = None
    for q in s:
        r = q if r is None else r | q
    return r


def bricks(s, small=False, axis=False):
    """Muurattu pinta: saumat piirtää varjostin."""
    return s.paint(lambda P: P[:, 0] * 0 + 1, mat='bricks_small' if small else 'bricks_round' if axis else 'bricks')


def planks(s, up=False):
    return s.paint(lambda P: P[:, 0] * 0 + 1, mat='boards_v' if up else 'boards_h')


def window(x, y, z, w=0.085, h=0.1, yaw=0):
    """Lämmin ikkuna ristikolla."""
    glass = box((w, h, 0.02), (0, 0, 0), 0.006, '#ffb443', 'glow')
    frame = box((w + 0.035, h + 0.035, 0.022), (0, 0, 0.002), 0.008, '#fbefdc', 'wood').cut(box((w, h, 0.1), (0, 0, 0), 0.004, '#fbefdc', 'wood'))
    bars = box((0.01, h, 0.02), (0, 0, 0.008), 0.003, '#fbefdc', 'wood') | box((w, 0.01, 0.02), (0, 0, 0.008), 0.003, '#fbefdc', 'wood')
    f = lambda s: s.rot(0, yaw, 0).move(x, y, z)
    return [(f(glass), 40, 20), (f(frame | bars), 220, 50, 40)]


def door(x, y, z, w=0.12, h=0.2):
    d = planks(box((w, h, 0.03), (0, h / 2, 0), 0.01, '#8f5330', 'wood').add(ball((w / 2, w / 2, 0.015), (0, h, 0), '#8f5330', 'wood'), k=0.005), True)
    f = torus(w / 2 + 0.014, 0.016, (0, h, 0), '#fbefdc', 'wood', (90, 0, 0)).intersect(plane((0, -1, 0), -h)) | box((0.03, h, 0.034), (-w / 2 - 0.014, h / 2, 0), 0.008, '#fbefdc', 'wood') | box((0.03, h, 0.034), (w / 2 + 0.014, h / 2, 0), 0.008, '#fbefdc', 'wood')
    k = ball(0.012, (w * 0.3, h * 0.55, 0.02), '#f5c04a', 'gold')
    return [(d.move(x, y, z), 160, 40, 40), (f.move(x, y, z), 180, 50, 45), (k.move(x, y, z), 24, 14)]


def gable(w, d, h, y, c):
    """Päätykolmio katon alla."""
    n = np.hypot(h, d / 2)
    f = lambda sz: plane((0, d / 2, sz * h), (y + h) * (d / 2) / n - 0.012)
    return box((w, h + 0.02, d), (0, y + h / 2, 0), 0.004, c, 'plaster').intersect(f(1)).intersect(f(-1))


def chimney(x, y0, y1, z, w=0.11):
    return [(bricks(box((w, y1 - y0, w), (x, (y0 + y1) / 2, z), 0.008, '#c97b5a', 'stone'), True), 44, 24, 40), (box((w * 1.25, 0.035, w * 1.25), (x, y1, z), 0.01, '#b9b4ae', 'stone'), 30, 16, 40), (ball((w * 0.6, 0.035, w * 0.6), (x, y1 + 0.022, z), SNOW, 'snow'), 50, 20)]


def frame(w, d, y0, y1, t=0.036):
    """Ristikkorungon tummat palkit."""
    q = [box((t, y1 - y0, t), (sx * (w / 2 - t * 0.2), (y0 + y1) / 2, sz * (d / 2 - t * 0.2)), 0.006, '#7a4a2a', 'wood') for sx in (-1, 1) for sz in (-1, 1)]
    q += [box((w + t * 0.6, t, t), (0, y, sz * (d / 2 - t * 0.1)), 0.006, '#7a4a2a', 'wood') for y in (y0 + t / 2, y1 - t / 2) for sz in (-1, 1)]
    q += [box((t, t, d + t * 0.6), (sx * (w / 2 - t * 0.1), y, 0), 0.006, '#7a4a2a', 'wood') for y in (y0 + t / 2, y1 - t / 2) for sx in (-1, 1)]
    return (join(*q), 260, 80, 40)


def house(level):
    """Kylän talo: tasot 1–3. Katto saa joukkueen värin."""
    L = []
    if level == 1:
        L += [(planks(box((0.56, 0.34, 0.44), (0, 0.17, 0), 0.012, '#d9a878', 'wood')), 44, 24, 40), (gable(0.53, 0.43, 0.27, 0.33, '#f3dcb8'), 24, 24, 40), gable_roof(0.56, 0.44, 0.27, 0.33, rows=3, cols=6)]
        L += door(-0.1, 0, 0.225) + window(0.14, 0.18, 0.228) + window(0.285, 0.19, 0, yaw=90) + window(-0.285, 0.19, 0, yaw=-90) + chimney(0.14, 0.45, 0.74, -0.08, 0.1)
    elif level == 2:
        L += [(bricks(box((0.66, 0.2, 0.52), (0, 0.1, 0), 0.014, '#b9b4ae', 'stone')), 44, 24, 40), (box((0.6, 0.36, 0.46), (0, 0.37, 0), 0.006, '#f7dfb6', 'plaster'), 20, 20, 40), frame(0.62, 0.48, 0.2, 0.55), (gable(0.585, 0.48, 0.34, 0.54, '#f7e3bf'), 24, 24, 40), gable_roof(0.62, 0.5, 0.34, 0.54, 0.08, rows=4, cols=7)]
        L += door(-0.13, 0, 0.268, 0.13, 0.22) + window(0.14, 0.37, 0.236) + window(0.305, 0.38, 0.0, yaw=90) + window(-0.305, 0.38, 0.0, yaw=-90) + window(0.294, 0.67, 0, 0.07, 0.08, 90) + chimney(0.17, 0.7, 1.04, -0.1, 0.12)
    else:
        L += [(bricks(box((0.78, 0.3, 0.6), (0, 0.15, 0), 0.016, '#b9b4ae', 'stone')), 44, 24, 40), (box((0.7, 0.42, 0.52), (0, 0.5, 0), 0.006, '#fae3bb', 'plaster'), 20, 20, 40), frame(0.72, 0.54, 0.3, 0.71, 0.04), (gable(0.685, 0.54, 0.4, 0.7, '#f7e3bf'), 24, 24, 40), gable_roof(0.72, 0.56, 0.4, 0.7, 0.09, rows=5, cols=8)]
        L += [(bricks(lathe([(0.155, 0.0), (0.145, 1.02)], (0.33, 0, 0.24), '#c4bfb8', 'stone', round=0.01), axis=False), 90, 50, 45), cone_roof(0.24, 0.5, 1.0, 5, 11, 0.33, 0.24), (ball(0.03, (0.33, 1.51, 0.24), '#f5c04a', 'gold'), 50, 16)]
        L += door(-0.13, 0, 0.308, 0.15, 0.25) + window(0.08, 0.52, 0.266) + window(-0.25, 0.52, 0.266) + window(0.33, 0.72, 0.39, 0.07, 0.11) + window(-0.355, 0.5, 0.0, yaw=-90) + window(-0.342, 0.85, 0, 0.09, 0.1, -90) + chimney(-0.18, 0.85, 1.3, -0.12, 0.13)
    return {'': Part(L)}


def tower(level):
    """Vartiotorni: tasot 1–3."""
    h = [0.62, 0.86, 1.1][level - 1]
    r = [0.2, 0.23, 0.26][level - 1]
    s = bricks(lathe([(r * 1.18, 0.0), (r * 0.94, h * 0.3), (r * 0.88, h)], c='#c3c0bc', mat='stone', round=0.012), axis=True)
    deck = planks(lathe([(r * 1.3, h), (r * 1.34, h + 0.05)], c='#b57a4a', mat='wood', round=0.01), True)
    L = [(s, 170, 60, 45), (deck, 130, 40, 40)]
    n = 8
    L.append((join(*[box((0.1 * r / 0.2, 0.12, 0.05), (0, h + 0.11, r * 1.24), 0.01, '#d3d0cc', 'stone').rot(0, i * 360 / n, 0) for i in range(n)]), 360, 80, 40))
    if level >= 2:
        posts = join(*[cone((r * 0.95 * np.cos(a), h + 0.04, r * 0.95 * np.sin(a)), (r * 0.95 * np.cos(a), h + 0.38, r * 0.95 * np.sin(a)), 0.024, 0.022, '#8a5c39', 'wood') for a in np.arange(4) * np.pi / 2 + 0.78])
        L += [(posts, 120, 60), cone_roof(r * 1.5, 0.46, h + 0.33, 5, 15), (ball(0.034, (0, h + 0.81, 0), '#f5c04a', 'gold'), 50, 16)]
    if level == 3:
        L += window(0, h * 0.55, r * 0.95, 0.06, 0.13) + window(0, h * 0.55, -r * 0.95, 0.06, 0.13, 180)
        L += [(join(torus(r * 0.95, 0.018, (0, h * 0.32, 0), '#f0c257', 'gold'), torus(r * 0.9, 0.018, (0, h * 0.94, 0), '#f0c257', 'gold')), 260, 60)]
    else:
        L += window(0, h * 0.6, r * 0.93, 0.045, 0.1)
    return {'': Part(L)}


def mill():
    """Tuulimylly: runko ja erikseen pyörivät siivet."""
    s = lathe([(0.3, 0.0), (0.22, 0.42), (0.17, 0.78)], c='#fbf0df', mat='plaster', round=0.015)
    foot = bricks(lathe([(0.32, 0.0), (0.3, 0.13)], c='#b9b4ae', mat='stone', round=0.012), axis=True)
    axle = cone((0, 0.88, 0.05), (0, 0.88, 0.29), 0.03, 0.026, WOOD2, 'wood')
    body = Part([(s, 170, 50, 45), (foot, 130, 50, 45), cone_roof(0.255, 0.34, 0.74, 4, 13), (axle, 50, 24), (ball(0.028, (0, 1.09, 0), '#f5c04a', 'gold'), 40, 14)] + door(0, 0, 0.29, 0.13, 0.2) + window(0, 0.52, 0.205, 0.07, 0.09))
    bl = []
    for i in range(4):
        spar = box((0.026, 0.52, 0.022), (0, 0.3, 0), 0.005, '#7a4a2a', 'wood').rot(0, 0, i * 90)
        lat = join(*[box((0.13, 0.016, 0.016), (0.06, 0.12 + 0.085 * j, 0.004), 0.004, '#7a4a2a', 'wood') for j in range(6)], box((0.016, 0.44, 0.016), (0.12, 0.34, 0.004), 0.004, '#7a4a2a', 'wood')).rot(0, 0, i * 90)
        cloth = box((0.115, 0.42, 0.014), (0.062, 0.34, -0.01), 0.004, '#fff6e4', 'cloth').rot(0, 0, i * 90)
        bl += [(spar | lat, 260, 90, 40), (cloth, 24, 70, 40)]
    bl.append((ball((0.05, 0.05, 0.035), (0, 0, 0.01), '#f5c04a', 'gold'), 60, 20))
    b = Part([(l[0].move(0, 0.88, 0.3), *l[1:]) for l in bl], (0, 0.88, 0.3))
    return {'body': body, 'blades': b}


def flag():
    pole = Part([(cone((0, 0, 0), (0, 0.62, 0), 0.014, 0.012, '#c9955c', 'wood'), 40, 60), (ball(0.026, (0, 0.635, 0), '#f5c04a', 'gold'), 40, 14)])
    u, v = np.meshgrid(np.linspace(0, 1, 9), np.linspace(0, 1, 4))
    P = np.stack([0.02 + 0.3 * u, 0.6 - 0.18 * v * (1 - 0.35 * np.abs(u - 0.0)) - 0.02 * u + 0.09 * u * (v - 0.5) * -0.6, 0.035 * np.sin(u * 6.2) * u], -1)
    C = np.ones(P.shape) * (0.9 + 0.1 * np.sin(u * 6.2))[..., None]
    return {'pole': pole, 'cloth': Part([grid(P, C, 'cloth', tint=1.0)], (0.0, 0.52, 0))}


def glider():
    """Paperiliidokki ja sen roikkopuu."""
    L = []
    # Siipi: u kulkee keskeltä kärkeen, v etureunasta taakse. Kangas pullistuu ja takareuna on kaareva.
    def wing(sx, u0, u1, tint, c):
        u, v = np.meshgrid(np.linspace(u0, u1, 4), np.linspace(0, 1, 6), indexing='ij')
        lead = np.stack([u * 0.56, 0.03 + 0.1 * u, 0.36 - 0.5 * u ** 1.15], -1)
        back = np.stack([u * 0.5, 0.1 + 0.03 * u, -0.26 + 0.05 * u + 0.07 * np.sin(u * np.pi * 3) ** 2], -1)
        P = lead + (back - lead) * v[..., None]
        P[..., 1] += 0.075 * np.sin(np.pi * v) * np.sin(np.pi * np.clip(u, 0.04, 1)) ** 0.7
        P[..., 0] *= sx
        k = 1.0 - 0.16 * v + 0.07 * np.sin(np.pi * v)
        return grid(P, np.clip(rgb(c) * k[..., None], 0, 1), 'paper', tint=tint, up=(0, 1, 0))
    for sx in (1, -1):
        L += [wing(sx, 0.0, 0.36, 1.0, '#ffffff'), wing(sx, 0.36, 0.56, 0.0, '#fff1d2'), wing(sx, 0.56, 1.0, 1.0, '#ffffff')]
        # Liehuva nauha siiven kärjessä.
        t = np.linspace(0, 1, 6)[:, None]
        w = np.array([[-1.0, 1.0]])
        R = np.stack([sx * (0.53 + 0.02 * t) + 0.016 * w * (1 - 0.5 * t), 0.12 + 0.035 * np.sin(t * 7) * t + 0 * w, -0.17 - 0.2 * t + 0 * w], -1)
        L.append(grid(R, np.ones(R.shape) * rgb('#ffd24a'), 'cloth'))
    spar = tube(bezier((0, 0.03, 0.37), (0.26, 0.055, 0.2), (0.56, 0.13, -0.14), 6), [0.014, 0.013, 0.013, 0.012, 0.011, 0.01], '#7a4a2a', 'wood').mirror() | cone((0, 0.022, 0.4), (0, 0.085, -0.3), 0.013, 0.011, '#7a4a2a', 'wood') | cone((-0.3, 0.075, 0.06), (0.3, 0.075, 0.06), 0.009, 0.009, '#7a4a2a', 'wood')
    fin = ball((0.008, 0.075, 0.09), (0, 0.13, -0.27), '#ffd24a', 'paper')
    bar = cone((-0.13, -0.13, -0.02), (0.13, -0.13, -0.02), 0.012, 0.012, WOOD, 'wood') | cone((-0.11, -0.13, -0.02), (0, 0.06, 0), 0.007, 0.007, '#6b4630', 'wood') | cone((0.11, -0.13, -0.02), (0, 0.06, 0), 0.007, 0.007, '#6b4630', 'wood')
    L += [(spar, 220, 90), (fin, 70, 50), (bar, 120, 60)]
    return {'': Part(L)}


def balloon():
    t = np.linspace(0, 1, 11)
    ang = np.pi * (0.0 + 0.86 * t)
    prof = np.stack([0.35 * np.sin(ang) ** 0.9, 0.72 + 0.37 * np.cos(ang)], 1)
    prof = np.vstack([prof, [[0.095, 0.31]]])
    env = gores(prof, 10, ['#ffffff', '#fff6e0'], [1.0, 0.0])
    ring_ = torus(0.352, 0.013, (0, 0.72, 0), '#f5c04a', 'gold') | torus(0.095, 0.014, (0, 0.305, 0), '#c98f4a', 'leather')
    bask = planks(lathe([(0.075, 0.0), (0.105, 0.13)], c='#c98f55', mat='wood', round=0.012), True).cut(lathe([(0.055, 0.05), (0.085, 0.2)], c='#5a3a22', mat='wood'), 0.004)
    rim = torus(0.106, 0.014, (0, 0.142, 0), '#8a5c39', 'wood')
    ropes = join(*[cone((0.1 * np.cos(a), 0.14, 0.1 * np.sin(a)), (0.09 * np.cos(a), 0.31, 0.09 * np.sin(a)), 0.006, 0.006, '#efe0c0', 'cloth') for a in np.arange(4) * np.pi / 2 + 0.4])
    fire = ball((0.03, 0.05, 0.03), (0, 0.27, 0), '#ffb84a', 'glow')
    return {'': Hidden([env, (ring_, 260, 70), (bask, 220, 50, 45), (rim, 110, 40), (ropes, 60, 50), (fire, 40, 16)], ball((0.33, 0.35, 0.33), (0, 0.72, 0)))}


def hearth():
    """Kotiliesi: puolustettava tulisija. Liekki on oma palansa."""
    base = bricks(box((0.86, 0.16, 0.66), (0, 0.08, 0), 0.02, '#aaa6a2', 'stone'))
    body = box((0.72, 0.62, 0.52), (0, 0.45, -0.02), 0.04, '#fdf3e4', 'plaster')
    arch = ball((0.23, 0.25, 0.3), (0, 0.3, 0.3), '#2b1a14', 'matte').add(box((0.46, 0.2, 0.6), (0, 0.25, 0.3), 0.01, '#2b1a14', 'matte'), k=0.01)
    body = body.cut(arch, 0.01)
    rim = torus(0.245, 0.035, (0, 0.3, 0.255), '#d2694a', 'stone', (90, 0, 0)).intersect(plane((0, -1, 0), -0.3)) | box((0.07, 0.16, 0.07), (-0.245, 0.225, 0.255), 0.012, '#d2694a', 'stone') | box((0.07, 0.16, 0.07), (0.245, 0.225, 0.255), 0.012, '#d2694a', 'stone')
    rim = rim.tone(lambda P: 0.78 + 0.22 * smooth(0.0, 0.05, np.abs(np.modf((np.arctan2(P[:, 1] - 0.3, P[:, 0]) * 2.6) + 20)[0] - 0.5)))
    shelf = box((0.84, 0.055, 0.6), (0, 0.775, 0.0), 0.018, '#a06b41', 'wood').grain(0.3, 12)
    chim = box((0.36, 0.5, 0.32), (0, 1.04, -0.06), 0.025, '#fdf3e4', 'plaster')
    top = bricks(box((0.44, 0.09, 0.4), (0, 1.3, -0.06), 0.012, '#d2694a', 'stone'), True)
    logs = cone((-0.15, 0.2, 0.2), (0.14, 0.215, 0.12), 0.045, 0.04, '#6b4028', 'wood') | cone((0.15, 0.2, 0.22), (-0.1, 0.22, 0.08), 0.042, 0.04, '#7a4a2e', 'wood') | cone((0, 0.27, 0.22), (0.02, 0.28, 0.02), 0.038, 0.034, '#6b4028', 'wood')
    embers = ball((0.19, 0.05, 0.16), (0, 0.165, 0.14), '#ff7a2a', 'glow').bump(lambda P: 0.02 * noise(P, 30))
    heart = S(lambda P: _heart((P - np.array([0, 0.665, 0.25])) / 0.055) * 0.055, ball(1, c='#ff5a4a', mat='glow').look)
    kettle = ball((0.075, 0.065, 0.075), (0.27, 0.865, 0.06), '#c77b4a', 'metal') | cone((0.33, 0.87, 0.06), (0.385, 0.92, 0.06), 0.02, 0.011, '#c77b4a', 'metal') | torus(0.05, 0.007, (0.27, 0.93, 0.06), '#3a2a20', 'metal', (90, 0, 0)) | ball(0.014, (0.27, 0.935, 0.06), '#3a2a20', 'metal')
    candle = cone((-0.28, 0.8, 0.08), (-0.28, 0.9, 0.08), 0.022, 0.02, '#fff3d6', 'skin')
    cfl = ball((0.013, 0.026, 0.013), (-0.28, 0.945, 0.08), '#ffd27a', 'glow')
    return {'body': Part([(base, 44, 24, 40), (body, 420, 80, 45), (rim, 340, 80, 45), (shelf, 60, 30, 40), (chim, 90, 30, 45), (top, 44, 20, 40), (logs, 200, 40), (embers, 120, 30), (heart, 120, 40), (kettle, 300, 60), (candle, 30, 20), (cfl, 24, 12)]), 'flame': Part([(flame(), 260, 70)], (0, 0.18, 0.14))}


def _heart(P):
    x, y, z = np.abs(P[:, 0]), P[:, 1] + 0.1, P[:, 2]
    a = (x * x + y * y - 1)
    q = np.hypot(x - 0.42, y - 0.35)
    top = np.maximum(q - 0.56, 0)
    low = (x * 0.78 + -y * 0.62) - 0.63
    d2 = np.minimum(q - 0.56, np.maximum(low, y - 0.45))
    return np.maximum(d2, np.abs(z) - 0.35) * 0.85


def flame():
    s = ball((0.11, 0.13, 0.09), (0, 0.28, 0.14), '#ff8a2a', 'glow').add(cone((0.0, 0.34, 0.14), (0.02, 0.5, 0.13), 0.075, 0.006, '#ff8a2a', 'glow'), cone((0.06, 0.3, 0.15), (0.1, 0.42, 0.14), 0.05, 0.004, '#ff8a2a', 'glow'), cone((-0.06, 0.3, 0.15), (-0.1, 0.4, 0.15), 0.05, 0.004, '#ff8a2a', 'glow'), k=0.05)
    return s.paint(lambda P: smooth(0.13, 0.04, np.linalg.norm((P - np.array([0, 0.24, 0.2])) * np.array([1, 0.8, 1]), axis=1)), '#ffe98a').paint(lambda P: smooth(0.4, 0.5, P[:, 1]), '#ff5a1f')


def cannon():
    """Lumitykki: jalusta ja kääntyvä putki."""
    wheels = join(*[torus(0.13, 0.026, (sx * 0.17, 0.14, 0), '#6b4630', 'wood', (0, 0, 90)) for sx in (-1, 1)])
    spokes = join(*[cone((sx * 0.17, 0.14, 0), (sx * 0.17, 0.14 + 0.12 * np.cos(a), 0.12 * np.sin(a)), 0.014, 0.011, '#c9955c', 'wood') for sx in (-1, 1) for a in np.arange(6) * np.pi / 3])
    hub = cone((-0.21, 0.14, 0), (0.21, 0.14, 0), 0.028, 0.028, '#5a626b', 'metal')
    bed = box((0.2, 0.1, 0.36), (0, 0.17, -0.06), 0.025, WOOD, 'wood').grain(0.3, 12) | box((0.14, 0.06, 0.26), (0, 0.08, -0.24), 0.02, WOOD, 'wood', (18, 0, 0))
    base = Part([(wheels, 420, 70), (spokes, 200, 60), (hub, 60, 40), (bed, 200, 50, 40)])
    tube_ = lathe([(0.1, -0.2), (0.125, -0.1), (0.115, 0.12), (0.13, 0.28), (0.15, 0.3)], c='#5d9cc9', mat='metal', round=0.012).cut(lathe([(0.088, 0.05), (0.095, 0.4)], c='#22313d', mat='matte'), 0.01).rot(90, 0, 0).move(0, 0.3, 0.02)
    rings = join(*[torus(r, 0.017, (0, 0.3, z), '#f0c257', 'gold', (90, 0, 0)) for r, z in ((0.127, -0.08), (0.122, 0.13), (0.148, 0.32))])
    snow = ball((0.09, 0.09, 0.05), (0, 0.3, 0.3), SNOW, 'snow').bump(lambda P: 0.012 * noise(P, 30))
    fan = ball(0.045, (0, 0.3, -0.22), '#f0c257', 'gold')
    barrel = Part([(tube_, 420, 70, 50), (rings, 360, 80), (snow, 90, 24), (fan, 50, 16)], (0, 0.3, 0.0))
    return {'base': base, 'barrel': barrel}


def bell():
    """Kellotapuli ja heiluva kello."""
    posts = join(*[cone((x, 0, z), (x * 0.8, 0.72, z * 0.8), 0.034, 0.03, WOOD, 'wood') for x in (-0.2, 0.2) for z in (-0.14, 0.14)]) | box((0.42, 0.05, 0.05), (0, 0.7, 0), 0.012, WOOD2, 'wood') | box((0.05, 0.05, 0.3), (-0.17, 0.7, 0), 0.012, WOOD2, 'wood') | box((0.05, 0.05, 0.3), (0.17, 0.7, 0), 0.012, WOOD2, 'wood') | box((0.52, 0.05, 0.4), (0, 0.025, 0), 0.015, '#8a8f98', 'stone')
    r = gable_roof(0.36, 0.34, 0.17, 0.73, 0.05, 3, 5)
    b = lathe([(0.05, 0.6), (0.09, 0.56), (0.1, 0.42), (0.145, 0.34), (0.15, 0.325)], c='#f4bd45', mat='gold', round=0.008).cut(lathe([(0.03, 0.55), (0.08, 0.5), (0.085, 0.42), (0.13, 0.3), (0.13, 0.2)], c='#8a5a1a', mat='gold'), 0.004)
    b = b.add(torus(0.105, 0.009, (0, 0.44, 0), '#ffdf80', 'gold'), k=0.004)
    cl = cone((0, 0.5, 0), (0, 0.33, 0), 0.009, 0.009, '#5a4020', 'metal') | ball(0.03, (0, 0.315, 0), '#5a4020', 'metal')
    return {'frame': Part([(posts, 460, 80, 40), r]), 'bell': Part([(b, 420, 60), (cl, 90, 40)], (0, 0.66, 0))}


def perch():
    """Jousitontun puinen vartiolava."""
    d = planks(lathe([(0.27, 0.0), (0.27, 0.05)], c='#c18b58', mat='wood', round=0.01), True)
    rail = torus(0.25, 0.016, (0, 0.17, 0), WOOD2, 'wood').cut_keep(box((0.26, 0.2, 0.3), (0, 0.17, 0.28), 0.01)) | join(*[cone((0.25 * np.sin(a), 0.04, 0.25 * np.cos(a)), (0.25 * np.sin(a), 0.19, 0.25 * np.cos(a)), 0.018, 0.016, WOOD2, 'wood') for a in np.radians([35, 90, 145, 215, 270, 325])])
    return {'': Part([(d, 220, 60, 40), (rail, 300, 80)])}


def brick(seed=0):
    s = box((0.25, 0.085, 0.12), (0, 0, 0), 0.012, ['#8a4433', '#7c3a2b', '#97503d'][seed], 'stone')
    rnd = np.random.RandomState(seed)
    for _ in range(4):
        n = rnd.randn(3)
        n /= np.linalg.norm(n)
        s = s.intersect(plane(n, 0.105 + 0.02 * rnd.rand()), 0.006)
    # Laastia jää saumapinnoille, ja lohkeamat paljastavat vaaleamman ytimen.
    s = s.bump(lambda P: 0.007 * (fbm(P, 22, seed) - 0.5) - 0.012 * smooth(0.66, 0.8, noise(P, 15, seed + 4)))
    s = s.paint(lambda P: 0.85 * smooth(0.03, 0.041, np.abs(P[:, 1])) * smooth(0.38, 0.56, fbm(P, 13, seed + 9)), '#b9aea2').paint(lambda P: 0.5 * smooth(0.6, 0.76, noise(P, 15, seed + 4)), '#d08a68')
    return {'': Part([(s.grain(0.4, 26, seed), 190, 56, 38)])}


def pile():
    rnd = np.random.RandomState(2)
    s = None
    for i, (x, y, z, a) in enumerate(((-0.13, 0.05, 0.02, 8), (0.14, 0.05, 0.0, -12), (0.0, 0.05, -0.15, 30), (0.01, 0.14, 0.0, 20), (-0.03, 0.05, 0.17, -30))):
        q = box((0.25, 0.085, 0.12), (x, y, z), 0.012, ['#8a4433', '#7c3a2b', '#97503d'][i % 3], 'stone', (0, a, 0)).grain(0.35, 14, i)
        s = q if s is None else s | q
    return {'': Part([(s, 300, 70, 38)])}


def snowball():
    # Puristettu pallo: painaumia, muruja ja sinertävä alapuoli, jotta muoto erottuu valkoisenakin.
    s = ball(0.1, (0, 0, 0), SNOW, 'snow').bump(lambda P: 0.016 * (fbm(P, 16, 3) - 0.5) - 0.01 * smooth(0.6, 0.8, noise(P, 20, 8)))
    s = s.paint(lambda P: 0.8 * smooth(0.03, -0.09, P[:, 1] + 0.35 * P[:, 0]), '#a9c2ea').paint(lambda P: 0.5 * smooth(0.58, 0.8, noise(P, 20, 8)), '#b9d0f2')
    return {'': Part([(s, 260, 40)])}


def spark():
    """Kipinä: pelin raha."""
    s = S(lambda P: (np.abs(P[:, 0]) ** 0.62 + np.abs(P[:, 1]) ** 0.62 + (np.abs(P[:, 2]) * 1.6) ** 0.62 - 0.11 ** 0.62) * 0.09, ball(1, c='#ffd24a', mat='glow').look)
    return {'': Part([(s.grow(0.006), 160, 60)])}


def catapult():
    """Heitin: runko, pyörät ja varsi. Heittosuunta +z."""
    side = join(*[box((0.05, 0.08, 0.72), (sx * 0.16, 0.13, 0), 0.014, WOOD, 'wood') | cone((sx * 0.16, 0.15, -0.16), (sx * 0.16, 0.5, 0.06), 0.03, 0.028, WOOD2, 'wood') | cone((sx * 0.16, 0.15, 0.26), (sx * 0.16, 0.5, 0.06), 0.03, 0.028, WOOD2, 'wood') for sx in (-1, 1)]).grain(0.3, 12)
    cross = join(*[cone((-0.18, y, z), (0.18, y, z), 0.026, 0.026, WOOD2, 'wood') for y, z in ((0.13, -0.3), (0.13, 0.3), (0.52, 0.06), (0.18, 0.0))])
    pad = ball((0.1, 0.045, 0.045), (0, 0.555, 0.03), '#b0402f', 'cloth')
    wheel = join(*[lathe([(0.105, -0.022), (0.105, 0.022)], c='#8a5c39', mat='wood', rx=(0, 0, 90), at=(sx * 0.22, 0.105, z), round=0.01) for sx in (-1, 1) for z in (-0.26, 0.26)])
    rim = join(*[torus(0.107, 0.014, (sx * 0.22, 0.105, z), '#5a626b', 'metal', (0, 0, 90)) for sx in (-1, 1) for z in (-0.26, 0.26)])
    hub = join(*[ball(0.03, (sx * 0.25, 0.105, z), '#f0c257', 'gold') for sx in (-1, 1) for z in (-0.26, 0.26)])
    rope = torus(0.045, 0.03, (0, 0.18, 0.0), '#e6d3a5', 'cloth', (0, 0, 90)).bump(lambda P: 0.004 * np.sin(np.arctan2(P[:, 1] - 0.18, P[:, 2]) * 20))
    base = Part([(side, 420, 80, 40), (cross, 200, 60), (pad, 80, 24), (wheel, 260, 80, 40), (rim, 420, 90), (hub, 100, 60), (rope, 160, 36)])
    arm = cone((0, 0.18, 0.0), (0, 0.66, -0.22), 0.034, 0.024, '#b57f4e', 'wood').grain(0.3, 12)
    cup = ball((0.1, 0.07, 0.1), (0, 0.71, -0.235), WOOD2, 'wood', (-22, 0, 0)).cut(ball((0.085, 0.07, 0.085), (0, 0.755, -0.22), '#5a3a22', 'wood', (-22, 0, 0)), 0.006)
    band_ = join(*[torus(0.034, 0.011, (0, 0.18 + 0.48 * t, -0.22 * t), '#f0c257', 'gold', (-24, 0, 0)) for t in (0.35, 0.8)])
    return {'base': base, 'arm': Part([(arm, 120, 50), (cup, 220, 40), (band_, 120, 60)], (0, 0.18, 0.0))}


def big(s):
    """Merkitsee palan isoksi yksiköksi, jotta varjostimen kuvio on oikean kokoinen."""
    base = s.look

    def look(P):
        c, m, t = base(P)
        m = m.copy()
        m[:, 3] = 0.0255
        return c, m, t
    return S(s.d, look)


def block(kind):
    """Linnan rakennuspalat. Yksikkö = 1 → pelissä 5 cm."""
    if kind == 'kivi':
        return {'': Part([(big(bricks(box((1, 1, 1), (0, 0, 0), 0.05, '#bcb9b8', 'stone'))), 44, 24, 40)])}
    if kind == 'kivi2':
        return {'': Part([(big(bricks(box((2, 1, 1), (0, 0, 0), 0.05, '#b0adb0', 'stone'))), 44, 40, 40)])}
    if kind == 'puu':
        s = big(planks(box((4, 0.5, 1), (0, 0, 0), 0.04, '#c99258', 'wood'), True))
        nails = join(*[ball(0.07, (x, 0.25, z), '#7a838c', 'metal') for x in (-1.75, 1.75) for z in (-0.3, 0.3)])
        return {'': Part([(s, 44, 60, 40), (nails, 100, 80)])}
    if kind == 'palkki':
        s = big(planks(box((0.6, 2, 0.6), (0, 0, 0), 0.05, '#b98250', 'wood'), True))
        b = join(*[box((0.68, 0.16, 0.68), (0, y, 0), 0.03, '#7a838c', 'metal') for y in (-0.62, 0.62)])
        return {'': Part([(s, 44, 40, 40), (b, 90, 50, 40)])}
    if kind == 'katto':
        return {'': Hidden([cone_roof(0.78, 1.15, -0.5, 4, 8, flare=0.05), (ball(0.12, (0, 0.68, 0), '#f5c04a', 'gold'), 40, 14)], cone((0, -0.45, 0), (0, 0.5, 0), 0.6, 0.05))}
    s = box((1, 1, 1), (0, 0, 0), 0.07, '#9fd4f2', 'ice').bump(lambda P: 0.04 * (fbm(P, 2.4, 5) - 0.5)).paint(lambda P: smooth(0.5, 0.75, fbm(P, 2.2, 9)), '#eaf8ff')
    return {'': Part([(s, 180, 40, 38)])}


def gem():
    """Sydänkristalli: sävytettävä kiderypäs."""
    m = (0.06, 0.0, 0.3, 0.9)
    def pt(x, z, rx, rz, r, h, d):
        s = prism(6, r, h, (0, h / 2, 0), '#d5d5d5', m, round=0.003, taper=1.0).intersect(S(lambda P: ((P[:, 1] - h) * 0.55 + np.hypot(P[:, 0], P[:, 2]) * 0.84) * 0.9, None))
        return s.paint(lambda P: smooth(0.1 * h, 0.9 * h, P[:, 1]), '#ffffff').paint(lambda P: P[:, 0] * 0 + 1, tint=1.0).rot(rx, 0, rz).move(x, 0, z)
    s = join(pt(0, 0, 0, 0, 0.1, 0.52, 0), pt(0.09, 0.02, 6, -20, 0.06, 0.34, 0), pt(-0.08, 0.04, 9, 20, 0.055, 0.3, 0), pt(0.0, -0.09, -20, 4, 0.055, 0.32, 0))
    base = lathe([(0.17, 0.0), (0.15, 0.05)], c='#f0c257', mat='gold', round=0.01)
    return {'': Part([(s, 260, 80, 28), (base, 90, 40)])}


def pedestal():
    """Valon verkon jalusta ja sen päällä leijuva prisma."""
    b = lathe([(0.17, 0.0), (0.17, 0.05), (0.12, 0.08), (0.085, 0.16), (0.08, 0.26), (0.13, 0.31), (0.13, 0.34)], c='#d6d3dc', mat='plaster', round=0.008)
    ringg = torus(0.13, 0.016, (0, 0.335, 0), '#f0c257', 'gold') | torus(0.17, 0.014, (0, 0.045, 0), '#f0c257', 'gold')
    claw = join(*[tube(bezier((0.12 * np.cos(a), 0.34, 0.12 * np.sin(a)), (0.17 * np.cos(a), 0.42, 0.17 * np.sin(a)), (0.11 * np.cos(a), 0.5, 0.11 * np.sin(a)), 5), [0.016, 0.014, 0.012, 0.009, 0.004], '#f0c257', 'gold') for a in np.arange(3) * 2.094])
    s = prism(6, 0.095, 0.17, (0, 0.6, 0), '#ffffff', (0.05, 0.0, 0.55, 0.9), round=0.004, taper=0.05, tint=1.0) | prism(6, 0.095, 0.15, (0, 0.44, 0), '#ffffff', (0.05, 0.0, 0.55, 0.9), (180, 0, 0), round=0.004, taper=0.05, tint=1.0)
    return {'base': Part([(b, 340, 60, 50), (ringg, 260, 60), (claw, 260, 70)]), 'gem': Part([(s, 90, 50, 24)], (0, 0.52, 0))}


def totem():
    """Varjototeemi: sammuttaa prisman."""
    stone, dark, glow = '#4a4168', '#231d35', '#d77bff'
    # Jalusta ja kaksi päällekkäistä kasvoa, joiden suut ja silmät hehkuvat.
    base = box((0.32, 0.07, 0.3), (0, 0.035, 0), 0.016, '#39324f', 'stone')
    low = box((0.25, 0.21, 0.23), (0, 0.175, 0), 0.04, stone, 'stone').add(box((0.29, 0.045, 0.27), (0, 0.27, 0), 0.016, stone, 'stone'), k=0.015)
    top = box((0.23, 0.27, 0.22), (0, 0.42, 0), 0.05, stone, 'stone').add(ball((0.05, 0.06, 0.07), (0, 0.41, 0.115), stone, 'stone'), k=0.03).add(tube([(-0.105, 0.51, 0.095), (0, 0.475, 0.125), (0.105, 0.51, 0.095)], [0.02, 0.026, 0.02], stone, 'stone', 0.01), k=0.02)
    s = (base | low).add(top, k=0.01)
    holes = ball((0.043, 0.024, 0.04), (0.058, 0.452, 0.115), dark, 'stone', (0, 0, 22)).mirror() | ball((0.034, 0.03, 0.04), (0.055, 0.205, 0.12), dark, 'stone').mirror() | box((0.13, 0.032, 0.08), (0, 0.33, 0.11), 0.012, dark, 'stone') | box((0.1, 0.026, 0.08), (0, 0.13, 0.11), 0.01, dark, 'stone')
    s = s.cut(holes, 0.008).bump(lambda P: 0.008 * (fbm(P, 14) - 0.5)).grain(0.35, 11).shade(0.0, 0.5, 0.72, 1.12)
    fire = ball((0.032, 0.016, 0.014), (0.058, 0.452, 0.098), glow, 'glow', (0, 0, 22)).mirror() | ball((0.022, 0.019, 0.014), (0.055, 0.205, 0.102), glow, 'glow').mirror() | box((0.115, 0.02, 0.02), (0, 0.33, 0.082), 0.006, glow, 'glow') | box((0.085, 0.015, 0.02), (0, 0.13, 0.09), 0.005, glow, 'glow')
    teeth = join(*[box((0.014, 0.034, 0.016), (x, 0.33, 0.103), 0.004, stone, 'stone') for x in (-0.034, 0.0, 0.034)])
    horns = tube(bezier((0.085, 0.53, 0), (0.2, 0.56, 0.0), (0.18, 0.72, 0.02), 5), [0.042, 0.036, 0.028, 0.018, 0.005], '#d8cdb8', 'matte').mirror()
    return {'': Part([(s, 900, 100, 40), (fire, 260, 80), (teeth, 60, 60), (horns, 180, 60)])}


def cheese():
    s = lathe([(0.3, 0.0), (0.32, 0.03), (0.32, 0.17), (0.3, 0.2)], c='#ffc53a', mat='skin', round=0.02)
    wedge = S(lambda P: np.maximum(P[:, 2] * -0.86 + np.abs(P[:, 0]) * 1.0, -P[:, 2]) * 0.75, ball(1, c='#ffe08a', mat='skin').look)
    s = s.cut(wedge, 0.006)
    for x, y, z, r in ((0.1, 0.13, 0.115, 0.04), (0.2, 0.07, 0.24, 0.035), (-0.13, 0.08, 0.16, 0.045), (-0.02, 0.23, -0.12, 0.05), (0.16, 0.225, -0.05, 0.035), (-0.18, 0.225, -0.02, 0.04), (-0.3, 0.1, -0.12, 0.045), (0.28, 0.12, -0.18, 0.04), (0.0, 0.1, -0.34, 0.045)):
        s = s.cut(ball(r, (x, y, z), '#f0a92a', 'skin'), 0.008)
    return {'': Part([(s, 620, 80, 50)])}


def cookie():
    b = ball((0.075, 0.075, 0.03), (0, 0.33, 0), '#b8743a', 'skin').add(cone((0, 0.1, 0), (0, 0.24, 0), 0.075, 0.07, '#b8743a', 'skin').scale((1, 1, 0.42)), cone((0.03, 0.2, 0), (0.16, 0.23, 0), 0.036, 0.036, '#b8743a', 'skin').mirror().scale((1, 1, 0.7)), cone((0.04, 0.12, 0), (0.08, 0.02, 0), 0.042, 0.04, '#b8743a', 'skin').mirror().scale((1, 1, 0.65)), k=0.02).grain(0.2, 18)
    ice = torus(0.028, 0.006, (0, 0.322, 0.026), '#fff8ee', 'gloss', (90, 0, 0)).intersect(plane((0, 1, 0), 0.32)) | ball(0.01, (0.025, 0.35, 0.029), '#fff8ee', 'gloss').mirror() | ball(0.013, (0, 0.2, 0.034), '#e0452f', 'gloss') | ball(0.013, (0, 0.15, 0.036), '#5aa84c', 'gloss') | torus(0.03, 0.006, (0.15, 0.228, 0), '#fff8ee', 'gloss', (0, 0, 90)).mirror() | torus(0.036, 0.006, (0.075, 0.045, 0), '#fff8ee', 'gloss', (0, 0, 20)).mirror()
    return {'': Part([(b, 420, 70), (ice, 460, 90)])}


def jam():
    glass = lathe([(0.12, 0.0), (0.13, 0.03), (0.13, 0.19), (0.1, 0.225)], c='#d8274a', mat=(0.05, 0.0, 0.12, 0.6), round=0.012)
    lid = lathe([(0.12, 0.228), (0.12, 0.28)], c='#e0452f', mat='cloth', round=0.014)
    frill = lathe([(0.155, 0.195), (0.125, 0.235)], c='#fff3df', mat='cloth', round=0.006).bump(lambda P: 0.012 * np.sin(np.arctan2(P[:, 0], P[:, 2]) * 14))
    tie = torus(0.125, 0.009, (0, 0.236, 0), '#f5c04a', 'cloth')
    u, v = np.meshgrid(np.linspace(-0.62, 0.62, 7), np.linspace(0, 1, 3))
    P = np.stack([0.146 * np.sin(u), 0.155 - 0.095 * v, 0.146 * np.cos(u)], -1)
    lab = grid(P, np.ones(P.shape) * np.array([1.0, 0.96, 0.86]), 'paper', False, up=(0, 0, 1))
    berry = ball((0.022, 0.024, 0.01), (0, 0.105, 0.148), '#d8274a', 'gloss') | ball((0.012, 0.007, 0.008), (0.006, 0.133, 0.147), '#5aa84c', 'leaf')
    return {'': Part([(glass, 220, 44), (lid, 130, 40), (frill, 300, 60), (tie, 120, 40), lab, (berry, 70, 24)])}


def yarn():
    s = ball(0.15, (0, 0.15, 0), '#ffffff', 'cloth', tint=1.0)
    s = s.bump(lambda P: 0.012 * np.abs(np.sin((P[:, 0] * 0.8 + P[:, 1] * 0.6 + 0.3 * np.sin(P[:, 2] * 9)) * 62))).tone(lambda P: 0.75 + 0.3 * np.abs(np.sin((P[:, 0] * 0.8 + P[:, 1] * 0.6 + 0.3 * np.sin(P[:, 2] * 9)) * 62)))
    t = tube(bezier((0.12, 0.05, 0.06), (0.3, 0.0, 0.1), (0.36, 0.012, -0.08), 8), [0.012] * 8, '#ffffff', 'cloth', tint=1.0)
    return {'': Part([(s, 520, 60), (t, 90, 60)])}


def nest():
    """Hiirenkolo: ovi jalkalistassa."""
    w = ball((0.3, 0.36, 0.05), (0, 0.06, 0), '#f3dcb8', 'wood').add(box((0.6, 0.12, 0.09), (0, 0.06, 0), 0.02, '#f3dcb8', 'wood'), k=0.01).intersect(plane((0, -1, 0), 0.0))
    hole = ball((0.2, 0.27, 0.12), (0, 0.05, 0.05), '#2a1a12', 'matte')
    w = w.cut(hole, 0.01).grain(0.2, 14)
    glow = ball((0.17, 0.22, 0.012), (0, 0.05, -0.008), '#ff9f2e', 'glow').intersect(plane((0, -1, 0), 0.0))
    sign = planks(box((0.26, 0.1, 0.022), (0, 0.47, 0.02), 0.01, '#b57f4e', 'wood', (0, 0, -4))) | S(lambda P: _heart((P - np.array([0, 0.475, 0.035])) / 0.032) * 0.032, ball(1, c='#e0452f', mat='gloss').look)
    lamp = ball((0.03, 0.036, 0.03), (0.3, 0.33, 0.07), '#ffd27a', 'glow') | torus(0.03, 0.006, (0.3, 0.367, 0.07), '#5a4020', 'metal') | cone((0.3, 0.38, 0.07), (0.27, 0.41, 0.0), 0.006, 0.006, '#5a4020', 'metal')
    return {'': Part([(w, 420, 80, 45), (glow, 60, 40), (sign, 240, 60, 40), (lamp, 160, 60)])}


def lantern():
    f = lathe([(0.075, 0.0), (0.08, 0.02)], c='#6a4a2a', mat='metal', round=0.006) | lathe([(0.085, 0.2), (0.05, 0.245), (0.012, 0.26)], c='#6a4a2a', mat='metal', round=0.006) | torus(0.03, 0.007, (0, 0.285, 0), '#f0c257', 'gold', (90, 0, 0)) | join(*[cone((0.068 * np.cos(a), 0.02, 0.068 * np.sin(a)), (0.068 * np.cos(a), 0.2, 0.068 * np.sin(a)), 0.007, 0.007, '#6a4a2a', 'metal') for a in np.arange(4) * np.pi / 2 + 0.78])
    g = ball((0.058, 0.082, 0.058), (0, 0.11, 0), '#ffb443', 'glow')
    return {'': Part([(f, 380, 70, 45), (g, 90, 24)])}


def crown():
    s = S(lambda P: np.maximum(np.maximum(np.abs(np.hypot(P[:, 0], P[:, 2]) - 0.16) - 0.013, -P[:, 1]), P[:, 1] - 0.085 - 0.055 * np.abs(np.sin(np.arctan2(P[:, 0], P[:, 2]) * 2.5)) ** 0.7) * 0.7, ball(1, c='#ffc93c', mat='gold').look)
    g = join(*[ball(0.02, (0.16 * np.sin(a), 0.155, 0.16 * np.cos(a)), '#e0452f', 'gloss') for a in (np.arange(5) + 0.5) * np.pi / 2.5]) | join(*[ball((0.018, 0.018, 0.018), (0.174 * np.sin(a), 0.04, 0.174 * np.cos(a)), '#5fb4f2', 'gloss') for a in np.arange(5) * np.pi / 2.5])
    return {'': Part([(s, 460, 80), (g, 260, 80)])}


def star(R, d, c, mat, at=(0, 0, 0), yaw=0):
    """Viisisakarainen tähti, jonka sakarat viistoutuvat reunoille päin (paksuus d keskellä)."""
    k = 2 * np.pi / 5
    inner = R * 0.47
    tip, dip = np.array([0.0, R]), np.array([inner * np.sin(k / 2), inner * np.cos(k / 2)])
    e = dip - tip
    n = np.array([-e[1], e[0]]) / np.hypot(*e)
    if n @ tip < 0:
        n = -n

    def dist(P):
        a, r = np.arctan2(P[:, 0], P[:, 1]), np.hypot(P[:, 0], P[:, 1])
        t = np.abs((a + k / 2) % k - k / 2)
        edge = (r * np.sin(t) - tip[0]) * n[0] + (r * np.cos(t) - tip[1]) * n[1]
        return np.maximum(edge, np.abs(P[:, 2]) - 0.25 * d - 0.75 * d * np.clip(-edge / (R * 0.4), 0, 1)) * 0.6
    return S(dist, ball(1, c=c, mat=mat).look).rot(0, yaw, 0).move(*at)


def plinth():
    """Palkinnon jalusta: sorvattua tummaa puuta, kultarenkaat ja kolme tähteä etureunassa."""
    wood = (0.32, 0.0, 0.0, 0.02)
    b = lathe([(0.32, 0.0), (0.32, 0.035), (0.29, 0.055), (0.268, 0.07), (0.262, 0.2), (0.285, 0.222), (0.285, 0.248), (0.25, 0.262)], c='#4c2618', mat=wood, round=0.008).grain(0.2, 9)
    ring_ = torus(0.322, 0.019, (0, 0.021, 0), '#f0c257', 'gold') | torus(0.285, 0.017, (0, 0.238, 0), '#f0c257', 'gold')
    top = lathe([(0.235, 0.25), (0.235, 0.268)], c='#7a1f2c', mat='cloth', round=0.004)
    out = {'body': Part([(b, 520, 90, 42), (ring_, 620, 110), (top, 120, 50)])}
    for i, a in enumerate((-0.52, 0.0, 0.52)):
        at = (0.272 * np.sin(a), 0.133, 0.272 * np.cos(a))
        out[f's{i + 1}'] = Part([(star(0.074, 0.03, '#ffc93c', 'gold', at, np.degrees(a)), 60, 44, 12)], at)
    return out


def bomb():
    s = ball(0.11, (0, 0.0, 0), '#3a3f52', (0.25, 0.3, 0, 0)) | lathe([(0.035, 0.09), (0.035, 0.125)], c='#6a727b', mat='metal', round=0.005)
    f = tube(bezier((0, 0.12, 0), (0.0, 0.2, 0.0), (0.07, 0.21, 0.0), 5), [0.012, 0.011, 0.01, 0.01, 0.01], '#e6d3a5', 'cloth')
    return {'': Part([(s, 260, 44), (f, 50, 24), (ball(0.022, (0.075, 0.212, 0), '#ffb84a', 'glow'), 30, 12)])}


def boulder():
    s = ball(0.11, (0, 0, 0), '#9a9ca6', 'stone')
    rnd = np.random.RandomState(5)
    for _ in range(12):
        n = rnd.randn(3)
        s = s.intersect(plane(n, 0.088 + 0.018 * rnd.rand()), 0.006)
    s = s.bump(lambda P: 0.005 * (fbm(P, 24) - 0.5) - 0.007 * smooth(0.03, 0.0, np.abs(fbm(P, 9, 6) - 0.5))).paint(lambda P: 0.7 * smooth(0.035, 0.0, np.abs(fbm(P, 9, 6) - 0.5)), '#565a66').paint(lambda P: 0.6 * smooth(0.55, 0.75, fbm(P, 12, 3)), '#b9b6ae')
    return {'': Part([(s.grain(0.3, 22), 300, 52, 30)])}


def fireball():
    s = ball(0.09, (0, 0, 0), '#ff8a2a', 'glow').bump(lambda P: 0.03 * (fbm(P, 11) - 0.4)).paint(lambda P: smooth(0.45, 0.7, fbm(P, 11)), '#ffe98a')
    return {'': Part([(s, 220, 40)])}


def build(pk):
    for i in (1, 2, 3):
        pk.model(f'talo{i}', lambda i=i: house(i))
        pk.model(f'torni{i}', lambda i=i: tower(i))
    pk.model('mylly', mill)
    pk.model('lippu', flag)
    pk.model('liidokki', glider)
    pk.model('pallo', balloon)
    pk.model('liesi', hearth)
    pk.model('tykki', cannon)
    pk.model('kello', bell)
    pk.model('lava', perch)
    for i in range(3):
        pk.model(f'tiili{i}', lambda i=i: brick(i))
    pk.model('tiilikasa', pile)
    pk.model('lumipallo', snowball)
    pk.model('kipina', spark)
    pk.model('heitin', catapult)
    for k in ('kivi', 'kivi2', 'puu', 'palkki', 'katto', 'jaa'):
        pk.model('b_' + k, lambda k=k: block(k), None, 1.2)
    pk.model('kristalli', gem)
    pk.model('prisma', pedestal)
    pk.model('toteemi', totem)
    pk.model('juusto', cheese)
    pk.model('keksi', cookie)
    pk.model('hillo', jam)
    pk.model('lanka', yarn)
    pk.model('kolo', nest)
    pk.model('lyhty', lantern)
    pk.model('kruunu', crown)
    pk.model('jalusta', plinth)
    pk.model('pommi', bomb)
    pk.model('jarkale', boulder)
    pk.model('tulipallo', fireball)
