"""Hahmot: kotitontut, hiidet, halla ja peikot. Korkeus noin 1, katse +z-suuntaan."""
import numpy as np
from sdf import *
from pack import Part

RIG = {'head': 'body', 'hat': 'head', 'armL': 'body', 'armR': 'body', 'legL': '', 'legR': '', 'body': ''}


def folds(n, amp, y0, y1, ph=0.0):
    """Pystypoimut: aaltoilu akselin ympäri, voimistuu alaspäin."""
    return lambda P: amp * smooth(y1, y0, P[:, 1]) * np.sin(np.arctan2(P[:, 0], P[:, 2]) * n + ph)


def shine(x, y, z, r):
    return ball(r, (x, y, z), '#ffffff', (0.2, 0, 0.7, 0))


def band(s, y0, y1, grow, c, mat, tint=0.0, tilt=0.0):
    """Vaakakaistale muodon pinnalta hieman koholla: helma, vyö, hihansuu."""
    f = cone((0, 0, 0), (0, 1, 0), 1, 1, c, mat, tint)
    slab = S(lambda P: np.maximum(y0 - (P[:, 1] + tilt * P[:, 2]), (P[:, 1] + tilt * P[:, 2]) - y1), f.look)
    g = s.grow(grow)
    return S(lambda P: np.maximum(slab.d(P), g.d(P)), f.look)


def tonttu(beard='#f6f1e6', skin='#f0b08a', tunic='#7a6350', girl=False):
    p = {}
    body = lathe([(0.15, 0.2), (0.275, 0.215), (0.255, 0.34), (0.22, 0.46), (0.17, 0.58), (0.1, 0.64)], c=tunic, mat='cloth', round=0.02)
    body = body.bump(folds(9, 0.012, 0.2, 0.42)).grain(0.16, 14)
    hem = band(body, 0.19, 0.262, 0.008, '#ffffff', 'cloth', 1.0)
    trim = band(body, 0.262, 0.279, 0.012, '#fff4dc', 'cloth')
    belt = torus(0.252, 0.022, (0, 0.375, 0), '#4a2c1b', 'leather', sy=1.35)
    buckle = box((0.1, 0.082, 0.03), (0, 0.375, 0.272), 0.012, '#f5c04a', 'gold').cut(box((0.055, 0.04, 0.08), (0, 0.375, 0.284), 0.006, '#4a2c1b', 'leather'))
    scarf = torus(0.118, 0.046, (0, 0.625, 0), '#ffffff', 'cloth', tint=1.0, sy=0.9).bump(lambda P: 0.004 * np.sin(np.arctan2(P[:, 0], P[:, 2]) * 22 + P[:, 1] * 60))
    p['body'] = Part([(body, 620, 80), (hem, 420, 100), (trim, 260, 120), (belt, 240, 90), (buckle, 90, 34, 40), (scarf, 260, 70)], (0, 0.22, 0))
    head = ball((0.205, 0.19, 0.19), (0, 0.745, 0), skin, 'skin')
    head = head.add(ball((0.05, 0.065, 0.03), (0.2, 0.735, -0.01), skin, 'skin', (0, 0, -15)).mirror(), k=0.03)
    cheeks = lambda P: 0.8 * np.exp(-((np.abs(P[:, 0]) - 0.115) ** 2 + (P[:, 1] - 0.7) ** 2) / 0.0024) * (P[:, 2] > 0)
    head = head.paint(cheeks, '#ec6a52')
    head = head.add(ball((0.06, 0.052, 0.058), (0, 0.722, 0.2), '#ee9270', 'skin'), k=0.03)
    white = ball((0.044, 0.056, 0.03), (0.078, 0.778, 0.162), '#ffffff', 'gloss').mirror()
    pupil = ball((0.029, 0.038, 0.022), (0.073, 0.774, 0.181), '#1b1512', 'gloss').mirror()
    spark = (shine(0.083, 0.79, 0.199, 0.0105) | shine(-0.063, 0.79, 0.199, 0.0105))
    layers = [(head, 760, 84), (white, 160, 60), (pupil, 160, 60), (spark, 60, 60)]
    if girl:
        braid = tube(bezier((0.17, 0.76, 0.03), (0.27, 0.66, 0.1), (0.21, 0.42, 0.16), 7), [0.052, 0.058, 0.048, 0.058, 0.048, 0.054, 0.03], beard, 'hair', 0.004).bump(lambda P: 0.004 * np.sin(P[:, 1] * 120 + P[:, 0] * 60)).mirror()
        bows = ball((0.042, 0.03, 0.042), (0.212, 0.425, 0.158), '#ffffff', 'cloth', tint=1.0).mirror()
        tips = ball((0.032, 0.055, 0.032), (0.21, 0.375, 0.162), beard, 'hair').mirror()
        fringe = ball((0.205, 0.105, 0.195), (0, 0.868, 0.02), beard, 'hair').bump(lambda P: 0.008 * np.sin(P[:, 0] * 90))
        smile = torus(0.05, 0.009, (0, 0.69, 0.176), '#9c3f30', 'skin', (90, 0, 0)).intersect(plane((0, 1, 0), 0.668))
        brows = cone((0.05, 0.846, 0.176), (0.108, 0.85, 0.16), 0.01, 0.007, '#8f4f22', 'hair').mirror()
        layers += [(braid | tips, 760, 90), (bows, 160, 60), (fringe, 300, 60), (smile, 90, 50), (brows, 80, 60)]
    else:
        curls = lambda P: 0.012 * np.sin(P[:, 0] * 58 + 5 * np.sin(P[:, 1] * 14)) + 0.006 * np.sin(P[:, 1] * 42 + P[:, 0] * 30)
        br = ball((0.185, 0.14, 0.1), (0, 0.615, 0.1), beard, 'hair').add(ball((0.14, 0.15, 0.085), (0, 0.51, 0.145), beard, 'hair'), ball((0.08, 0.12, 0.06), (0.0, 0.42, 0.185), beard, 'hair'), ball((0.05, 0.1, 0.09), (0.172, 0.69, 0.05), beard, 'hair').mirror(), k=0.06)
        br = br.bump(curls).cut_keep(ball((0.135, 0.085, 0.2), (0, 0.765, 0.24)), 0.03).grain(0.1, 20)
        mus = cone((0.02, 0.683, 0.218), (0.13, 0.65, 0.175), 0.037, 0.014, beard, 'hair').add(ball(0.02, (0.142, 0.662, 0.17), beard, 'hair'), k=0.02).mirror().bump(lambda P: 0.004 * np.sin(P[:, 1] * 150 + P[:, 0] * 40))
        brows = cone((0.045, 0.846, 0.18), (0.118, 0.836, 0.158), 0.021, 0.013, beard, 'hair').mirror()
        layers += [(br, 980, 92), (mus, 320, 70), (brows, 150, 60)]
    p['head'] = Part(layers, (0, 0.62, 0))
    pts = bezier((0, 0.88, -0.02), (0.0, 1.15, 0.03), (0.1, 1.3, -0.18), 9)
    rad = [0.212, 0.188, 0.16, 0.132, 0.105, 0.082, 0.06, 0.042, 0.022]
    hat = tube(pts, rad, '#ffffff', 'cloth', 0.03, tint=1.0).bump(lambda P: 0.01 * np.sin(P[:, 1] * 46 + 2.4 * np.sin(np.arctan2(P[:, 0], P[:, 2]) * 2)))
    hat = hat.grain(0.12, 16).shade(0.88, 1.28, 0.8, 1.05).cut_keep(plane((0, 1, 0), 0.87), 0.01)
    rim = torus(0.192, 0.047, (0, 0.898, -0.022), '#fffaf0', 'cloth', (-7, 0, 0)).bump(lambda P: 0.016 * (noise(P, 32) - 0.5) + 0.006 * (noise(P, 70) - 0.5))
    bell = ball(0.045, (0.105, 1.305, -0.195), '#f9c74f', 'gold').cut(box((0.1, 0.009, 0.1), (0.105, 1.295, -0.195), 0.002, '#7a4a14', 'metal'))
    p['hat'] = Part([(hat, 820, 90), (rim, 560, 84), (bell, 130, 40)], (0, 0.86, 0))
    mitten = '#c2452f'
    for sx, n in ((1, 'L'), (-1, 'R')):
        arm = tube([(sx * 0.165, 0.575, 0), (sx * 0.27, 0.47, 0.02), (sx * 0.315, 0.36, 0.06)], [0.07, 0.066, 0.075], tunic, 'cloth', 0.03).grain(0.14, 14).bump(lambda P: 0.006 * np.sin(P[:, 1] * 70))
        cuff = torus(0.06, 0.027, (sx * 0.318, 0.348, 0.064), '#fffaf0', 'cloth', (22, 0, sx * 20), sy=0.85).bump(lambda P: 0.008 * (noise(P, 45) - 0.5))
        hand = ball((0.062, 0.075, 0.058), (sx * 0.33, 0.27, 0.088), mitten, 'cloth').add(cone((sx * 0.3, 0.285, 0.12), (sx * 0.275, 0.27, 0.158), 0.027, 0.024, mitten, 'cloth'), k=0.02)
        p['arm' + n] = Part([(arm, 240, 60), (cuff, 220, 50), (hand, 260, 50)], (sx * 0.17, 0.565, 0))
        leg = cone((sx * 0.1, 0.27, 0), (sx * 0.108, 0.13, 0), 0.072, 0.066, '#46536e', 'cloth')
        boot = cone((sx * 0.112, 0.155, -0.01), (sx * 0.115, 0.075, 0.0), 0.078, 0.074, '#5e3822', 'leather').add(ball((0.078, 0.066, 0.115), (sx * 0.12, 0.066, 0.06), '#5e3822', 'leather'), k=0.03)
        boot = boot.add(ball((0.035, 0.04, 0.035), (sx * 0.122, 0.1, 0.17), '#5e3822', 'leather'), k=0.035)
        boot = boot.intersect(plane((0, -1, 0), 0.0), 0.012).paint(lambda P: smooth(0.024, 0.018, P[:, 1]), '#2b1a10')
        top = torus(0.07, 0.023, (sx * 0.111, 0.165, -0.01), '#efe6d2', 'cloth')
        p['leg' + n] = Part([(leg, 100, 40), (boot, 320, 60), (top, 150, 46)], (sx * 0.1, 0.27, 0))
    return p


def hiisi(skin='#86a04f', cloth='#6a4c38', cap='#7d5530', eye_c='#ffc62e'):
    p = {}
    body = ball((0.215, 0.23, 0.185), (0, 0.36, 0), cloth, 'leather').add(ball((0.19, 0.15, 0.16), (0, 0.5, -0.03), cloth, 'leather'), k=0.08)
    body = body.add(lathe([(0.14, 0.17), (0.235, 0.19), (0.215, 0.33)], c=cloth, mat='leather', round=0.012), k=0.03)
    rag = lambda P: 0.03 * np.abs(((np.arctan2(P[:, 0], P[:, 2]) * 7 / np.pi) % 2) - 1)
    body = body.cut_keep(S(lambda P: (P[:, 1] - 0.185 - rag(P)) * 0.7, None), 0.004)
    body = body.bump(folds(7, 0.012, 0.18, 0.4)).grain(0.25, 11)
    rope = torus(0.232, 0.021, (0, 0.325, 0), '#c9a468', 'cloth', (4, 0, 3)).bump(lambda P: 0.006 * np.sin(np.arctan2(P[:, 0], P[:, 2]) * 34 + P[:, 1] * 60))
    pouch = ball((0.05, 0.06, 0.04), (0.13, 0.285, 0.17), '#a5794a', 'leather')
    lace = None
    for i in range(3):
        q = cone((-0.035, 0.42 + i * 0.045, 0.192 - i * 0.014), (0.035, 0.44 + i * 0.045, 0.19 - i * 0.015), 0.009, 0.009, '#d8bd88', 'cloth')
        lace = q if lace is None else lace | q
    p['body'] = Part([(body, 700, 84), (rope, 260, 90), (pouch, 100, 40), (lace, 110, 50)], (0, 0.24, 0))
    head = ball((0.2, 0.165, 0.18), (0, 0.67, 0.035), skin, 'skin').add(ball((0.165, 0.09, 0.14), (0, 0.585, 0.075), skin, 'skin'), k=0.06)
    ear = ball((0.17, 0.075, 0.03), (0.3, 0.72, -0.01), skin, 'skin', (0, 18, 18)).add(cone((0.36, 0.735, -0.03), (0.47, 0.79, -0.07), 0.035, 0.008, skin, 'skin'), k=0.05)
    ear = ear.cut(ball((0.13, 0.045, 0.025), (0.3, 0.722, 0.028), '#c07a5e', 'skin', (0, 18, 18)), 0.015)
    head = head.add(ear.mirror(), k=0.03)
    head = head.add(cone((0, 0.69, 0.2), (0, 0.635, 0.31), 0.04, 0.052, '#9cb05a', 'skin'), k=0.03)
    head = head.paint(lambda P: 0.6 * np.exp(-((P[:, 0]) ** 2 + (P[:, 1] - 0.63) ** 2 + (P[:, 2] - 0.33) ** 2) / 0.003), '#d06d5a')
    grin = lambda P: P - np.stack([0 * P[:, 0], 1.6 * P[:, 0] ** 2, 0 * P[:, 0]], 1)
    head = head.cut(box((0.23, 0.036, 0.1), (0, 0.552, 0.2), 0.012, '#3a1612', 'gloss').warp(grin), 0.006)
    head = head.add(*[ball(r, at, '#76904a', 'skin') for r, at in ((0.016, (0.13, 0.62, 0.17)), (0.012, (-0.15, 0.64, 0.15)))], k=0.012).grain(0.16, 13)
    teeth = cone((0.062, 0.55, 0.192), (0.068, 0.618, 0.21), 0.019, 0.006, '#fbf0cd', 'gloss').mirror() | cone((0.022, 0.553, 0.205), (0.022, 0.578, 0.212), 0.012, 0.006, '#fbf0cd', 'gloss').mirror()
    white = ball((0.047, 0.044, 0.03), (0.08, 0.712, 0.176), eye_c, (0.2, 0, 0.55, 0)).mirror()
    slit = ball((0.013, 0.03, 0.014), (0.077, 0.712, 0.2), '#1a0e06', 'gloss').mirror() | shine(0.089, 0.727, 0.203, 0.008) | shine(-0.065, 0.727, 0.203, 0.008)
    brow = tube([(0.02, 0.728, 0.21), (0.075, 0.76, 0.196), (0.14, 0.775, 0.15)], [0.02, 0.024, 0.014], '#6f8a42', 'skin', 0.01).mirror()
    p['head'] = Part([(head, 1250, 100), (teeth, 150, 60), (white, 170, 60), (slit, 120, 60), (brow, 200, 60)], (0, 0.55, 0))
    hat = ball((0.205, 0.15, 0.19), (0, 0.745, 0.01), cap, 'leather').intersect(plane((0, -1, -0.25), -0.752), 0.01).add(cone((0, 0.87, -0.02), (0.02, 0.95, -0.1), 0.05, 0.016, cap, 'leather'), k=0.05).grain(0.25, 12)
    rimc = torus(0.196, 0.018, (0, 0.757, 0.012), '#4a321d', 'leather', (14, 0, 0))
    riv = None
    for i in range(9):
        a = i / 9 * 2 * np.pi
        q = ball(0.016, (0.21 * np.sin(a), 0.762 - 0.05 * np.cos(a), 0.012 + 0.202 * np.cos(a)), '#e2cf9e', 'metal')
        riv = q if riv is None else riv | q
    p['hat'] = Part([(hat, 300, 60), (rimc, 200, 70), (riv, 270, 90)], (0, 0.72, 0))
    for sx, n in ((1, 'L'), (-1, 'R')):
        arm = tube([(sx * 0.17, 0.51, 0), (sx * 0.285, 0.4, 0.0), (sx * 0.31, 0.25, 0.07)], [0.055, 0.042, 0.044], skin, 'skin', 0.03)
        fist = ball((0.062, 0.06, 0.066), (sx * 0.318, 0.19, 0.095), skin, 'skin')
        for j in range(3):
            fist = fist.add(cone((sx * (0.285 + 0.032 * j), 0.17, 0.135), (sx * (0.29 + 0.03 * j), 0.14, 0.11), 0.021, 0.018, skin, 'skin'), k=0.012)
        wrap = torus(0.045, 0.019, (sx * 0.305, 0.285, 0.055), '#5b3a1f', 'leather', (24, 0, 0), sy=1.7)
        p['arm' + n] = Part([(arm.add(fist, k=0.02).grain(0.18, 13), 430, 76), (wrap, 130, 44)], (sx * 0.17, 0.5, 0))
        leg = cone((sx * 0.1, 0.24, 0), (sx * 0.112, 0.1, 0), 0.068, 0.056, '#54443a', 'cloth')
        foot = cone((sx * 0.114, 0.13, 0), (sx * 0.118, 0.05, 0), 0.042, 0.042, skin, 'skin').add(ball((0.07, 0.042, 0.115), (sx * 0.125, 0.04, 0.05), skin, 'skin'), k=0.02)
        for j in range(3):
            foot = foot.add(ball((0.024, 0.024, 0.03), (sx * (0.085 + 0.04 * j), 0.026, 0.155 - 0.012 * abs(j - 1)), skin, 'skin'), k=0.012)
        p['leg' + n] = Part([(leg, 90, 36), (foot.intersect(plane((0, -1, 0), 0.0), 0.008).grain(0.15, 13), 320, 64)], (sx * 0.1, 0.24, 0))
    return p


def halla():
    """Hallanen: pieni pakkashenki, joka on nopea ja särkyvä."""
    p = {}
    ice, deep = '#a9dcf5', '#4d8fd0'
    body = ball((0.2, 0.22, 0.18), (0, 0.33, 0), ice, 'ice').add(ball((0.23, 0.21, 0.2), (0, 0.55, 0.01), ice, 'ice'), k=0.09)
    body = body.paint(lambda P: smooth(0.46, 0.14, P[:, 1]), deep)
    spikes = None
    rnd = np.random.RandomState(4)
    for i in range(15):
        a = i * 2.399
        t = (i + 0.5) / 15
        d = np.array([np.sin(a) * (0.35 + 0.65 * t), 1.25 - 0.95 * t, np.cos(a) * (0.35 + 0.65 * t) - 0.35])
        d /= np.linalg.norm(d)
        b = np.array([0, 0.57, 0]) + d * np.array([0.17, 0.16, 0.15])
        q = cone(b, b + d * (0.17 + 0.1 * rnd.rand()) + np.array([0, 0.03, 0]), 0.055, 0.004, '#eefaff', 'ice')
        spikes = q if spikes is None else spikes.add(q, k=0.01)
    spikes = spikes.paint(lambda P: smooth(0.24, 0.17, np.linalg.norm(P - np.array([0, 0.56, 0]), axis=1)), '#7fc4ee')
    body = body.cut(ball((0.082, 0.036, 0.05), (0, 0.472, 0.2), '#17345c', 'gloss'), 0.006)
    fangs = None
    for x in (-0.05, -0.018, 0.018, 0.05):
        q = cone((x, 0.506, 0.196), (x, 0.468, 0.2), 0.014, 0.003, '#ffffff', 'gloss')
        fangs = q if fangs is None else fangs | q
    white = ball((0.06, 0.07, 0.036), (0.082, 0.575, 0.178), '#ffffff', 'gloss').mirror()
    pupil = ball((0.036, 0.046, 0.026), (0.076, 0.568, 0.203), '#17508f', 'gloss').mirror()
    dot = ball((0.018, 0.024, 0.014), (0.074, 0.566, 0.224), '#0a1c33', 'gloss').mirror() | shine(0.09, 0.588, 0.226, 0.012) | shine(-0.06, 0.588, 0.226, 0.012)
    brow = cone((0.026, 0.632, 0.216), (0.142, 0.672, 0.17), 0.017, 0.011, '#3d80c6', 'ice').mirror()
    p['body'] = Part([(body, 700, 90), (spikes, 760, 90), (fangs, 100, 50), (white, 160, 60), (pupil, 130, 60), (dot, 120, 60), (brow, 90, 60)], (0, 0.2, 0))
    for sx, n in ((1, 'L'), (-1, 'R')):
        arm = tube([(sx * 0.18, 0.42, 0.02), (sx * 0.27, 0.35, 0.05), (sx * 0.3, 0.26, 0.09)], [0.045, 0.034, 0.03], ice, 'ice', 0.02)
        for j in (-1, 0, 1):
            arm = arm.add(cone((sx * 0.303, 0.25, 0.095), (sx * (0.31 + 0.035 * j), 0.17, 0.13 + 0.01 * j), 0.024, 0.003, '#e8f8ff', 'ice'), k=0.01)
        p['arm' + n] = Part([(arm, 300, 70)], (sx * 0.18, 0.42, 0.02))
        leg = cone((sx * 0.085, 0.18, 0), (sx * 0.095, 0.05, 0.01), 0.05, 0.034, deep, 'ice').add(cone((sx * 0.097, 0.03, 0.0), (sx * 0.105, 0.02, 0.11), 0.034, 0.012, ice, 'ice'), k=0.02)
        p['leg' + n] = Part([(leg, 180, 60)], (sx * 0.085, 0.17, 0))
    return p


def peikko(skin='#7b8d95', moss='#6f9440'):
    p = {}
    leaf = lambda P: mix(rgb(moss)[None] * 0.7, rgb('#a3c452')[None], noise(P, 20)[:, None])
    body = ball((0.4, 0.4, 0.31), (0, 0.62, 0), skin, 'skin').add(ball((0.46, 0.27, 0.3), (0, 0.93, -0.04), skin, 'skin'), ball((0.27, 0.2, 0.2), (0, 0.5, 0.17), '#a3b0a6', 'skin'), k=0.14)
    body = body.bump(lambda P: 0.014 * (fbm(P, 9, 3) - 0.5)).grain(0.16, 6)
    pants = lathe([(0.2, 0.3), (0.42, 0.33), (0.42, 0.56)], c='#7d5836', mat='leather', round=0.045).bump(folds(8, 0.012, 0.3, 0.6)).grain(0.3, 7)
    belt = torus(0.42, 0.034, (0, 0.585, 0.0), '#4a3019', 'leather', (3, 0, 0), sy=1.5)
    skull = ball((0.08, 0.078, 0.05), (0, 0.585, 0.435), '#efe2bd', 'matte').add(box((0.07, 0.05, 0.05), (0, 0.525, 0.445), 0.015, '#efe2bd', 'matte'), k=0.02).cut(ball((0.022, 0.026, 0.04), (0.03, 0.592, 0.47), '#2a1c12').mirror(), 0.004)
    fur = ball((0.47, 0.22, 0.34), (0, 1.03, -0.07), moss, 'leaf').cut_keep(ball((0.34, 0.4, 0.3), (0, 0.86, 0.32)), 0.05)
    fur = fur.bump(lambda P: 0.045 * (noise(P, 13) - 0.3) + 0.02 * noise(P, 34)).paint(lambda P: P[:, 1] * 0 + 1, leaf)
    stems = caps = None
    for x, y, z, r in ((0.27, 1.3, -0.08, 0.075), (0.38, 1.2, 0.0, 0.05), (-0.31, 1.27, -0.12, 0.062)):
        q = cone((x, y - 0.12, z), (x, y, z), 0.022, 0.018, '#f6ead0', 'matte')
        c = ball((r, r * 0.66, r), (x, y + 0.005, z), '#d8432f', 'gloss').cut(ball((r * 1.2, r * 0.6, r * 1.2), (x, y - r * 0.55, z), '#f6ead0'))
        for k in range(5):
            a = k * 1.9
            c = c.paint(lambda P, a=a, r=r, x=x, y=y, z=z: (np.linalg.norm(P - np.array([x + r * 0.6 * np.cos(a), y + r * 0.42, z + r * 0.6 * np.sin(a)]), axis=1) < r * 0.24).astype(float), '#fff6e6')
        stems = q if stems is None else stems | q
        caps = c if caps is None else caps | c
    p['body'] = Part([(body, 900, 90), (pants, 520, 90), (belt, 260, 90), (skull, 160, 40), (fur, 900, 90), (stems, 90, 50), (caps, 420, 90)], (0, 0.4, 0))
    head = ball((0.225, 0.2, 0.2), (0, 1.17, 0.2), skin, 'skin').add(ball((0.215, 0.12, 0.16), (0, 1.075, 0.25), skin, 'skin'), k=0.07)
    head = head.add(ball((0.09, 0.075, 0.1), (0, 1.145, 0.42), '#98a7ae', 'skin'), k=0.05)
    head = head.add(ball((0.075, 0.05, 0.025), (0.25, 1.2, 0.17), skin, 'skin', (0, 15, 15)).mirror(), k=0.03)
    head = head.cut(box((0.27, 0.026, 0.14), (0, 1.045, 0.36), 0.01, '#2b1512', 'gloss'), 0.008).bump(lambda P: 0.008 * (fbm(P, 12) - 0.5)).grain(0.16, 8)
    tusk = cone((0.1, 1.035, 0.375), (0.118, 1.135, 0.405), 0.032, 0.01, '#fbf0cd', 'gloss').mirror()
    white = ball((0.042, 0.04, 0.03), (0.092, 1.212, 0.372), '#ffd84a', (0.2, 0, 0.6, 0)).mirror()
    slit = ball((0.014, 0.024, 0.014), (0.088, 1.21, 0.397), '#1a0e06', 'gloss').mirror() | shine(0.1, 1.222, 0.399, 0.008) | shine(-0.076, 1.222, 0.399, 0.008)
    brow = tube([(-0.17, 1.256, 0.345), (0, 1.262, 0.402), (0.17, 1.256, 0.345)], [0.03, 0.038, 0.03], '#5f6e75', 'skin', 0.03)
    hair = ball((0.235, 0.13, 0.215), (0, 1.32, 0.17), moss, 'leaf').bump(lambda P: 0.04 * (noise(P, 14) - 0.3) + 0.018 * noise(P, 36)).paint(lambda P: P[:, 1] * 0 + 1, leaf)
    p['head'] = Part([(head, 900, 90), (tusk, 130, 50), (white, 130, 50), (slit, 110, 50), (brow, 160, 50), (hair, 620, 80)], (0, 1.05, 0.1))
    for sx, n in ((1, 'L'), (-1, 'R')):
        arm = tube([(sx * 0.4, 0.98, 0.0), (sx * 0.56, 0.72, 0.02), (sx * 0.58, 0.44, 0.12)], [0.14, 0.11, 0.12], skin, 'skin', 0.07).bump(lambda P: 0.014 * (fbm(P, 9, 5) - 0.5))
        fist = ball((0.14, 0.13, 0.14), (sx * 0.59, 0.33, 0.16), '#8c9ba1', 'skin')
        for j in range(3):
            fist = fist.add(cone((sx * (0.51 + 0.075 * j), 0.3, 0.27), (sx * (0.52 + 0.07 * j), 0.22, 0.2), 0.05, 0.042, '#8c9ba1', 'skin'), k=0.03)
        wrap = torus(0.115, 0.033, (sx * 0.58, 0.485, 0.11), '#5d3d20', 'leather', (18, 0, 0), sy=1.6)
        p['arm' + n] = Part([(arm.add(fist, k=0.05).grain(0.18, 7), 620, 80), (wrap, 160, 50)], (sx * 0.4, 0.96, 0))
        leg = cone((sx * 0.19, 0.4, 0), (sx * 0.21, 0.2, 0), 0.16, 0.14, '#7d5836', 'leather')
        foot = cone((sx * 0.2, 0.25, 0), (sx * 0.21, 0.1, 0), 0.11, 0.11, skin, 'skin').add(ball((0.15, 0.09, 0.2), (sx * 0.22, 0.08, 0.07), skin, 'skin'), k=0.03)
        for j in range(3):
            foot = foot.add(ball((0.05, 0.05, 0.06), (sx * (0.135 + 0.085 * j), 0.05, 0.25 - 0.015 * abs(j - 1)), skin, 'skin'), k=0.02)
        p['leg' + n] = Part([(leg, 110, 40), (foot.intersect(plane((0, -1, 0), 0.0), 0.01).grain(0.2, 7), 380, 60)], (sx * 0.19, 0.38, 0))
    return p


def kiipija():
    """Kiipijä: huppupäinen, pitkäkätinen ja koukkukyntinen."""
    p = {}
    robe, dark = '#5c4c80', '#1c1626'
    body = lathe([(0.12, 0.14), (0.21, 0.16), (0.2, 0.32), (0.16, 0.46), (0.08, 0.56)], c=robe, mat='cloth', round=0.018).bump(folds(6, 0.02, 0.14, 0.45)).grain(0.25, 12)
    hem = band(body, 0.1, 0.19, 0.007, '#d9a441', 'cloth')
    rope = torus(0.19, 0.02, (0, 0.38, 0), '#d9b26a', 'cloth').bump(lambda P: 0.005 * np.sin(np.arctan2(P[:, 0], P[:, 2]) * 30))
    p['body'] = Part([(body, 420, 70), (hem, 260, 90), (rope, 200, 70)], (0, 0.2, 0))
    hood = ball((0.2, 0.19, 0.19), (0, 0.66, 0.0), robe, 'cloth').add(cone((0, 0.77, -0.06), (0.02, 0.86, -0.26), 0.12, 0.012, robe, 'cloth'), k=0.08).bump(lambda P: 0.008 * np.sin(P[:, 1] * 40 + P[:, 2] * 25))
    hole = ball((0.14, 0.145, 0.15), (0, 0.645, 0.15), dark, 'matte')
    hood = hood.cut(hole, 0.02).grain(0.2, 12)
    lip = torus(0.135, 0.016, (0, 0.648, 0.128), '#d9a441', 'cloth', (90, 0, 0))
    eyes = ball((0.036, 0.028, 0.02), (0.062, 0.668, 0.1), '#8dffcf', (0.3, 0, 1.0, 0), (0, 0, 18)).mirror()
    nose = ball((0.032, 0.036, 0.055), (0, 0.615, 0.13), '#7f8d64', 'skin')
    p['head'] = Part([(hood, 760, 84), (lip, 240, 80), (eyes, 120, 50), (nose, 60, 30)], (0, 0.54, 0))
    for sx, n in ((1, 'L'), (-1, 'R')):
        arm = tube([(sx * 0.14, 0.46, 0), (sx * 0.33, 0.37, 0.0), (sx * 0.4, 0.13, 0.08)], [0.055, 0.042, 0.04], robe, 'cloth', 0.03).grain(0.2, 12)
        hand = ball((0.042, 0.05, 0.042), (sx * 0.405, 0.09, 0.09), '#7f8d64', 'skin')
        claws = None
        for j in (-1, 0, 1):
            q = tube(bezier((sx * (0.405 + 0.025 * j), 0.07, 0.1), (sx * (0.42 + 0.04 * j), 0.0, 0.18), (sx * (0.4 + 0.03 * j), -0.03, 0.1), 5), [0.018, 0.015, 0.012, 0.008, 0.003], '#efe3b8', 'gloss', 0.004)
            claws = q if claws is None else claws | q
        p['arm' + n] = Part([(arm, 240, 60), (hand, 90, 30), (claws, 200, 60)], (sx * 0.14, 0.46, 0))
        leg = cone((sx * 0.085, 0.2, 0), (sx * 0.1, 0.05, 0.0), 0.05, 0.034, '#7f8d64', 'skin').add(ball((0.045, 0.03, 0.09), (sx * 0.105, 0.028, 0.045), '#7f8d64', 'skin'), k=0.015)
        p['leg' + n] = Part([(leg, 200, 50)], (sx * 0.085, 0.2, 0))
    return p


def bow():
    pts = bezier((0, 0.27, 0.0), (0, 0.0, 0.2), (0, -0.27, 0.0), 9)
    s = tube(pts, [0.012, 0.016, 0.02, 0.022, 0.026, 0.022, 0.02, 0.016, 0.012], '#a06a36', 'wood', 0.01).grain(0.3, 20)
    grip = tube(pts[3:6], [0.029, 0.031, 0.029], '#e4c27a', 'leather', 0.01)
    string = cone((0, 0.268, 0.002), (0, -0.268, 0.002), 0.0055, 0.0055, '#fdf6e4', 'cloth')
    return {'': Part([(s, 260, 80), (grip, 90, 30), (string, 40, 90)], (0, 0, 0.1))}


def arrow():
    s = cone((0, 0, -0.2), (0, 0, 0.2), 0.008, 0.008, '#c79a5c', 'wood')
    tip = cone((0, 0, 0.2), (0, 0, 0.27), 0.022, 0.002, '#dfe6ee', 'metal')
    fins = box((0.07, 0.004, 0.08), (0, 0, -0.19), 0.001, '#ffffff', 'paper', tint=1.0) | box((0.004, 0.07, 0.08), (0, 0, -0.19), 0.001, '#ffffff', 'paper', tint=1.0)
    return {'': Part([(s, 40, 60), (tip, 50, 24), (fins, 60, 40)])}


def club():
    s = cone((0, -0.1, 0), (0, 0.34, 0), 0.026, 0.075, '#94673d', 'wood').bump(lambda P: 0.012 * (fbm(P, 9) - 0.5)).grain(0.35, 12)
    nails = None
    for i in range(7):
        a = i * 2.4
        y = 0.2 + 0.024 * i
        q = cone((0.055 * np.cos(a), y, 0.055 * np.sin(a)), (0.122 * np.cos(a), y + 0.01, 0.122 * np.sin(a)), 0.017, 0.002, '#e2e7ec', 'metal')
        nails = q if nails is None else nails | q
    wrap = torus(0.033, 0.013, (0, -0.02, 0), '#4b3019', 'leather') | torus(0.035, 0.013, (0, 0.02, 0), '#4b3019', 'leather')
    return {'': Part([(s, 220, 60), (nails, 180, 60), (wrap, 120, 40)])}


def shield():
    """Vanha ovi peikon kilpenä."""
    layers = []
    for i in range(5):
        x = (i - 2) * 0.115
        h = 0.82 - 0.05 * abs(i - 2) ** 1.5
        q = box((0.107, h, 0.05), (x, 0, 0), 0.014, ['#a06d40', '#8d5f38', '#a87846', '#92643b', '#9c6f45'][i], 'wood').bump(lambda P: 0.004 * np.sin(P[:, 0] * 160 + 3 * np.sin(P[:, 1] * 6))).grain(0.3, 10, i)
        layers.append((q, 120, 60, 40))
    for y in (-0.26, 0.26):
        layers.append((box((0.6, 0.075, 0.03), (0, y, 0.035), 0.01, '#76808a', 'metal'), 60, 50, 40))
        riv = None
        for x in (-0.23, -0.115, 0, 0.115, 0.23):
            q = ball((0.018, 0.018, 0.014), (x, y, 0.052), '#d0d8e0', 'metal')
            riv = q if riv is None else riv | q
        layers.append((riv, 110, 80))
    layers.append((torus(0.05, 0.013, (0.16, -0.02, 0.06), '#e6bb58', 'gold', (90, 0, 0)), 140, 40))
    return {'': Part(layers)}


def trowel():
    blade = box((0.13, 0.17, 0.012), (0, 0.17, 0), 0.004, '#dfe6ee', 'metal').intersect(plane((0.72, 0.69, 0), 0.2)).intersect(plane((-0.72, 0.69, 0), 0.2))
    neck = cone((0, 0.09, 0), (0, 0.02, 0.0), 0.01, 0.01, '#aab2ba', 'metal')
    grip = cone((0, 0.02, 0), (0, -0.07, 0), 0.022, 0.026, '#a35c30', 'wood')
    return {'': Part([(blade, 90, 60, 35), (neck, 30, 24), (grip, 70, 24)])}


def build(pk):
    pk.model('tonttu', tonttu, dict(rig=RIG, h=0.9))
    pk.model('tytto', lambda: tonttu(beard='#d9833c', tunic='#3f7a70', girl=True), dict(rig=RIG, h=0.9))
    pk.model('hiisi', hiisi, dict(rig=RIG, h=0.85))
    pk.model('halla', halla, dict(rig=RIG, h=0.75))
    pk.model('peikko', peikko, dict(rig=RIG, h=1.35))
    pk.model('kiipija', kiipija, dict(rig=RIG, h=0.8))
    for n, f in (('bow', bow), ('arrow', arrow), ('club', club), ('shield', shield), ('trowel', trowel)):
        pk.model(n, f)
