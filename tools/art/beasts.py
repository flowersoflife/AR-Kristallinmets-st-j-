"""Eläimet ja jättiläinen."""
import numpy as np
from sdf import *
from pack import Part
from folk import shine
from sheet import grid

CAT_RIG = {'body': '', 'head': 'body', 'legFL': 'body', 'legFR': 'body', 'legBL': 'body', 'legBR': 'body', 'tail1': 'body', 'tail2': 'tail1', 'tail3': 'tail2', 'tail4': 'tail3'}


def cat(fur='#8f8a86', dark='#5d5855', light='#f3eee6', eye_c='#ffc62e'):
    """Vartiokissa: kävelee neljällä jalalla, lyhty kaulassa. Selkä noin 0,62 korkealla, nenä +z."""
    p = {}
    stripes = lambda P: smooth(0.25, 0.75, np.sin(P[:, 2] * 25 + 2.2 * np.abs(P[:, 0]) * 6 + 1.0)) * smooth(0.42, 0.56, P[:, 1])
    body = ball((0.2, 0.2, 0.3), (0, 0.47, 0.12), fur, 'cloth').add(ball((0.215, 0.215, 0.27), (0, 0.46, -0.2), fur, 'cloth'), ball((0.17, 0.17, 0.2), (0, 0.55, 0.3), fur, 'cloth'), k=0.12)
    body = body.paint(stripes, dark).paint(lambda P: smooth(0.36, 0.29, P[:, 1]) + smooth(0.42, 0.5, P[:, 2]) * smooth(0.6, 0.45, P[:, 1]), light).bump(lambda P: 0.008 * (noise(P, 26) - 0.5)).grain(0.1, 20)
    collar = torus(0.142, 0.024, (0, 0.62, 0.36), '#c2342b', 'leather', (62, 0, 0))
    lamp = ball((0.05, 0.06, 0.05), (0, 0.465, 0.5), '#ffb443', 'glow')
    cage = torus(0.052, 0.008, (0, 0.465, 0.5), '#f0c257', 'gold') | torus(0.03, 0.01, (0, 0.522, 0.5), '#f0c257', 'gold') | torus(0.034, 0.01, (0, 0.41, 0.5), '#f0c257', 'gold') | torus(0.056, 0.006, (0, 0.465, 0.5), '#f0c257', 'gold', (90, 0, 0)) | torus(0.056, 0.006, (0, 0.465, 0.5), '#f0c257', 'gold', (0, 0, 90))
    p['body'] = Part([(body, 1100, 90), (collar, 240, 50), (lamp, 80, 20), (cage, 300, 40)], (0, 0.46, 0.0))
    head = ball((0.205, 0.175, 0.17), (0, 0.8, 0.45), fur, 'cloth').add(ball((0.1, 0.07, 0.075), (0, 0.745, 0.58), light, 'cloth'), k=0.05)
    ear = cone((0.12, 0.9, 0.42), (0.165, 1.06, 0.4), 0.075, 0.012, fur, 'cloth').add(cone((0.06, 0.92, 0.42), (0.16, 1.05, 0.4), 0.04, 0.01, fur, 'cloth'), k=0.05).cut(cone((0.125, 0.92, 0.475), (0.162, 1.03, 0.445), 0.042, 0.006, '#e79a8c', 'skin'), 0.012)
    head = head.add(ear.mirror(), k=0.03)
    head = head.paint(lambda P: smooth(0.2, 0.7, np.sin(P[:, 0] * 75)) * smooth(0.87, 0.92, P[:, 1]) * smooth(0.02, 0.06, P[:, 2] - 0.42) * smooth(0.09, 0.07, np.abs(P[:, 0])), dark)
    head = head.paint(lambda P: smooth(0.13, 0.09, np.hypot(P[:, 0] * 0.9, P[:, 1] - 0.7)) * smooth(0.5, 0.54, P[:, 2]), light).bump(lambda P: 0.006 * (noise(P, 28) - 0.5)).grain(0.08, 20)
    white = ball((0.05, 0.048, 0.03), (0.082, 0.825, 0.59), eye_c, (0.15, 0, 0.6, 0), (0, 14, 12)).mirror()
    slit = ball((0.014, 0.04, 0.012), (0.08, 0.825, 0.617), '#140d08', 'gloss').mirror() | shine(0.094, 0.843, 0.622, 0.009) | shine(-0.066, 0.843, 0.622, 0.009)
    lid = ball((0.062, 0.03, 0.035), (0.084, 0.868, 0.582), dark, 'cloth', (0, 14, 20)).mirror()
    nose = ball((0.024, 0.016, 0.014), (0, 0.772, 0.655), '#e07a72', 'gloss')
    mouth = torus(0.022, 0.0055, (0.021, 0.752, 0.644), '#5a2f2a', 'skin', (90, 0, 0)).intersect(plane((0, 1, 0), 0.75)).mirror()
    wh = None
    for sx in (-1, 1):
        for j in (-1, 0, 1):
            q = cone((sx * 0.06, 0.752 + 0.012 * j, 0.63), (sx * 0.25, 0.755 + 0.045 * j, 0.6), 0.0042, 0.002, '#ffffff', 'cloth')
            wh = q if wh is None else wh | q
    p['head'] = Part([(head, 1100, 90), (white, 180, 60), (slit, 110, 50), (lid, 140, 50), (nose, 50, 20), (mouth, 90, 40), (wh, 70, 110)], (0, 0.68, 0.33))
    for sx, sn in ((1, 'L'), (-1, 'R')):
        for z, zn, top in ((0.24, 'F', 0.42), (-0.26, 'B', 0.42)):
            leg = cone((sx * 0.115, top, z), (sx * 0.12, 0.1, z + (0.0 if zn == 'F' else -0.02)), 0.085 if zn == 'B' else 0.072, 0.052, fur, 'cloth')
            leg = leg.paint(lambda P: smooth(0.2, 0.7, np.sin(P[:, 1] * 60)) * smooth(0.16, 0.2, P[:, 1]), dark)
            paw = ball((0.062, 0.045, 0.082), (sx * 0.12, 0.042, z + 0.025), light, 'cloth').add(cone((sx * 0.12, 0.13, z), (sx * 0.12, 0.05, z), 0.053, 0.05, light, 'cloth'), k=0.02)
            toes = None
            for j in (-1, 1):
                q = cone((sx * 0.12 + 0.02 * j, 0.045, z + 0.09), (sx * 0.12 + 0.02 * j, 0.022, z + 0.1), 0.0055, 0.004, dark, 'cloth')
                toes = q if toes is None else toes | q
            p[f'leg{zn}{sn}'] = Part([(leg, 180, 50), (paw, 190, 40), (toes, 40, 40)], (sx * 0.115, 0.42, z))
    pts = [(0, 0.55, -0.42), (0, 0.6, -0.58), (0, 0.72, -0.68), (0, 0.87, -0.7), (0, 1.0, -0.63)]
    for i in range(4):
        a, b = pts[i], pts[i + 1]
        r0, r1 = 0.05 - 0.004 * i, 0.046 - 0.004 * i
        q = cone(a, b, r0, r1, dark if i in (1, 3) else fur, 'cloth')
        p[f'tail{i + 1}'] = Part([(q, 90, 30)], a)
    return p


def magpie():
    """Harakka: varastaa saaliin kilpaa pelaajan kanssa."""
    p = {}
    ink, white = '#1c2233', '#fbfaf5'
    body = ball((0.12, 0.13, 0.2), (0, 0.3, 0), ink, 'gloss').add(ball((0.1, 0.1, 0.1), (0, 0.42, 0.15), ink, 'gloss'), k=0.08)
    body = body.paint(lambda P: smooth(0.31, 0.27, P[:, 1] - 0.15 * P[:, 2]) * smooth(0.17, 0.12, P[:, 2]), white).paint(lambda P: smooth(0.06, 0.1, np.abs(P[:, 0])) * smooth(0.05, 0.0, np.abs(P[:, 1] - 0.36)) * smooth(0.1, 0.05, np.abs(P[:, 2] - 0.02)), white)
    beak = cone((0, 0.415, 0.24), (0, 0.4, 0.34), 0.026, 0.004, '#3a4256', 'gloss')
    eyes = ball((0.018, 0.02, 0.014), (0.062, 0.445, 0.215), '#ffffff', 'gloss').mirror() | ball((0.011, 0.013, 0.01), (0.066, 0.445, 0.224), '#120d0a', 'gloss').mirror()
    legs = cone((0.045, 0.2, 0), (0.05, 0.02, 0.01), 0.009, 0.008, '#3a4256', 'gloss').mirror() | cone((0.05, 0.012, 0), (0.05, 0.01, 0.06), 0.008, 0.005, '#3a4256', 'gloss').mirror()
    p['body'] = Part([(body, 420, 70), (beak, 60, 24), (eyes, 160, 60), (legs, 100, 60)], (0, 0.28, 0))
    for sx, n in ((1, 'L'), (-1, 'R')):
        w = ball((0.2, 0.02, 0.1), (sx * 0.26, 0.36, 0.0), white, 'cloth', (0, sx * 12, 0)).add(ball((0.13, 0.018, 0.075), (sx * 0.42, 0.36, -0.05), '#2b5fa8', 'gloss', (0, sx * 28, 0)), ball((0.08, 0.03, 0.09), (sx * 0.12, 0.36, 0.02), ink, 'gloss'), k=0.03)
        p['wing' + n] = Part([(w, 220, 70)], (sx * 0.09, 0.36, 0.0))
    t = ball((0.045, 0.014, 0.2), (0, 0.31, -0.32), '#1f7a6a', 'gloss').add(ball((0.032, 0.014, 0.14), (0.03, 0.31, -0.26), '#2b5fa8', 'gloss', (0, -6, 0)).mirror(), k=0.02)
    p['tail'] = Part([(t, 160, 60)], (0, 0.31, -0.15))
    return p


# Jättiläisen iho: sama väri luomissa, naamassa ja kädessä.
GIANT = '#7d9a94'


def hide(s):
    """Jättiläisen nahka: laikkuja, uurteita ja huokosia."""
    s = s.paint(lambda P: 0.75 * smooth(0.5, 0.72, fbm(P, 5, 7)), '#5f7f83').paint(lambda P: 0.6 * smooth(0.56, 0.75, fbm(P, 6, 21)), '#a9b79a')
    return s.bump(lambda P: 0.022 * (fbm(P, 9, 4) - 0.5) - 0.008 * smooth(0.62, 0.8, noise(P, 34, 2))).grain(0.16, 16)


def giant_eye():
    """Jättiläisen silmä, joka kurkistaa muurin raosta."""
    ballm = ball(0.5, (0, 0, 0), '#fdf3dc', (0.12, 0, 0.05, 0.2)).paint(lambda P: 0.5 * smooth(0.62, 0.9, fbm(P, 9, 2, 2) + 0.25 * np.hypot(P[:, 0], P[:, 1])), '#e0503a')
    iris = ball((0.235, 0.235, 0.1), (0, 0, 0.425), '#ffb01f', (0.1, 0, 0.45, 0)).paint(lambda P: smooth(0.16, 0.24, np.hypot(P[:, 0], P[:, 1])), '#8a3d0c').tone(lambda P: 0.82 + 0.25 * np.sin(np.arctan2(P[:, 0], P[:, 1]) * 26))
    pup = ball((0.075, 0.16, 0.05), (0, 0, 0.5), '#140a06', 'gloss')
    sp = shine(0.1, 0.13, 0.485, 0.042) | shine(-0.08, -0.09, 0.505, 0.02)
    eye = Part([(ballm, 620, 50), (iris, 420, 50), (pup, 120, 30), (sp, 60, 40)])
    def lid(sg):
        # Luomi on puolipallon kuori: v kulkee reunasta laelle, u ympäri.
        u, v = np.meshgrid(np.linspace(-np.pi, np.pi, 49), np.concatenate([[-0.07, -0.03, 0.0, 0.04], np.linspace(0.08, 1, 17)]))
        e = v * np.pi / 2
        k = np.clip(v, 0, 1)
        Q = np.stack([np.cos(e) * np.sin(u), sg * np.sin(e), np.cos(e) * np.cos(u)], -1)
        n = fbm(Q.reshape(-1, 3), 5, 9 + sg).reshape(u.shape)
        # Poimut seuraavat luomen reunaa ja häipyvät laelle; reuna on paksu ja punertava.
        fold = np.sin(v * 30 + 2.2 * n + 0.8 * np.sin(u * 2)) * (1 - k) ** 1.4
        r = 0.574 + 0.016 * fold + 0.02 * (n - 0.5) + 0.034 * np.exp(-((v + 0.0) / 0.045) ** 2)
        P = Q * r[..., None]
        c = rgb(GIANT) * (0.8 + 0.16 * fold + 0.5 * (n - 0.5) + 0.12 * k)[..., None]
        c = mix(c, rgb('#b5796a'), (0.75 * np.exp(-((v + 0.02) / 0.05) ** 2))[..., None])
        s = grid(P, np.clip(c, 0, 1), (0.72, 0.0, 0.0, 0.5), False)
        if (s.N * s.V).sum() < 0:
            s.N, s.T = -s.N, s.T[:, ::-1]
        return s
    return {'eye': eye, 'lidT': Part([lid(1)]), 'lidB': Part([lid(-1)])}


def giant_face():
    """Yksisilmäisen jättiläisen naama: silmä-malli istuu kuoppaan. Mallin yksikkö on 0,6 silmän mallin yksiköstä, silmän keskipiste (0, 1.1, 0.35)."""
    put = lambda s: s.scale(0.6).move(0, 1.1, 0.35)
    warm = '#b98775'
    skull = ball((1.3, 1.42, 1.0), (0, -0.05, -1.02), GIANT, 'skin').add(ball((0.62, 0.5, 0.5), (0.62, -0.62, -0.42), GIANT, 'skin').mirror(), ball((0.95, 0.5, 0.6), (0, -1.2, -0.6), GIANT, 'skin'), k=0.3)
    # Kulmakaaret ja poskipussit ympäröivät silmää; nenä on sen alla.
    ridge = tube(bezier((-1.12, 0.36, -0.42), (0, 1.16, 0.62), (1.12, 0.36, -0.42), 9), [0.2, 0.23, 0.25, 0.26, 0.265, 0.26, 0.25, 0.23, 0.2], GIANT, 'skin', 0.1)
    bag = tube(bezier((-0.78, -0.36, -0.2), (0, -1.02, 0.36), (0.78, -0.36, -0.2), 7), [0.13, 0.16, 0.17, 0.17, 0.17, 0.16, 0.13], '#6d8b8c', 'skin', 0.08)
    s = skull.add(ridge, k=0.18).add(bag, k=0.12)
    s = s.cut(ball(0.61, (0, 0, 0.0), '#4a6468', 'skin'), 0.1)
    nose = ball((0.33, 0.28, 0.34), (0, -0.88, 0.32), warm, 'skin').add(ball((0.19, 0.17, 0.2), (0.27, -0.93, 0.24), warm, 'skin').mirror(), k=0.09).cut(ball((0.085, 0.07, 0.09), (0.18, -1.06, 0.42), '#2c1a18').mirror(), 0.04)
    s = s.add(nose, k=0.16, ck=0.1)
    wart = join_warts(((0.72, 0.42, 0.02, 0.08), (0.86, -0.5, -0.05, 0.1), (-0.9, -0.3, -0.12, 0.075), (0.12, -0.72, 0.62, 0.055), (-0.6, 0.62, 0.16, 0.06)))
    s = s.add(wart, k=0.05)
    mouth = ball((0.66, 0.17, 0.42), (0, -1.36, 0.0), '#2b1512', 'gloss')
    s = hide(s).cut(mouth, 0.05)
    ear = ball((0.42, 0.34, 0.14), (1.42, 0.0, -0.95), GIANT, 'skin', (0, 30, 26)).cut(ball((0.28, 0.2, 0.12), (1.45, 0.0, -0.84), warm, 'skin', (0, 30, 26)), 0.05).mirror()
    leaf = lambda P: mix(rgb('#6f9440')[None] * 0.66, rgb('#a9c95a')[None], noise(P, 20)[:, None])
    moss = lambda q, a=0.05: q.bump(lambda P: a * (noise(P, 8) - 0.3) + 0.03 * noise(P, 22)).paint(lambda P: P[:, 1] * 0 + 1, lambda P: leaf(P * 0.6))
    hair = moss(ball((1.22, 0.62, 0.98), (0, 1.02, -0.98), '#6f9440', 'leaf').cut_keep(ball((1.0, 0.62, 0.95), (0, 0.3, 0.0)), 0.12), 0.12)
    beard = moss(ball((0.92, 0.4, 0.5), (0, -1.98, -0.42), '#6f9440', 'leaf').add(ball((0.3, 0.5, 0.3), (0.92, -1.3, -0.62), '#6f9440', 'leaf').mirror(), k=0.2), 0.12)
    tusk = cone((0.44, -1.56, -0.12), (0.54, -1.08, 0.12), 0.105, 0.025, '#fbf0cd', 'gloss').mirror()
    teeth = None
    for x in (-0.24, -0.02, 0.21):
        q = box((0.15, 0.2, 0.1), (x, -1.52, -0.13), 0.035, '#efe2b4', 'gloss', (0, 0, x * 30))
        teeth = q if teeth is None else teeth | q
    out = {'face': Part([(put(s), 3000, 130), (put(ear), 260, 60), (put(hair), 1500, 110), (put(beard), 620, 80), (put(tusk), 150, 60), (put(teeth), 120, 60)], (0, 1.1, 0.35))}
    # Tuuheat kulmakarvat ovat oma pala, jotta ilme muuttuu.
    for sx, n in ((1, 'L'), (-1, 'R')):
        b = moss(tube(bezier((sx * 0.06, 0.74, 0.5), (sx * 0.5, 0.96, 0.36), (sx * 1.02, 0.56, -0.16), 6), [0.09, 0.13, 0.15, 0.14, 0.11, 0.06], '#6f9440', 'leaf', 0.06), 0.09)
        out['brow' + n] = Part([(put(b), 640, 100)], tuple(np.array([sx * 0.5, 0.8, 0.3]) * 0.6 + np.array([0, 1.1, 0.35])))
    stems = caps = None
    for x, y, z, r in ((0.7, 1.52, -0.62, 0.17), (0.92, 1.36, -0.5, 0.11), (-0.78, 1.5, -0.7, 0.14)):
        q = cone((x, y - 0.25, z), (x, y, z), 0.05, 0.04, '#f6ead0', 'matte')
        c = ball((r, r * 0.66, r), (x, y + 0.01, z), '#d8432f', 'gloss').cut(ball((r * 1.2, r * 0.6, r * 1.2), (x, y - r * 0.55, z), '#f6ead0'))
        for k in range(5):
            a = k * 1.9
            c = c.paint(lambda P, a=a, r=r, x=x, y=y, z=z: (np.linalg.norm(P - np.array([x + r * 0.6 * np.cos(a), y + r * 0.42, z + r * 0.6 * np.sin(a)]), axis=1) < r * 0.24).astype(float), '#fff6e6')
        stems = q if stems is None else stems | q
        caps = c if caps is None else caps | c
    out['face'].layers += [(put(stems), 80, 50, None), (put(caps), 380, 90, None)]
    return out


def giant_arm(seed=0):
    """Pala jättiläisen käsivartta z-suuntaan, keskipiste origossa, pituus 0,42. Palat limittyvät pitkäksi varreksi."""
    s = cone((0, 0, -0.17), (0, 0, 0.17), 0.185, 0.178, GIANT, 'skin').add(ball((0.2, 0.19, 0.13), (0.01, 0.01, 0.02), GIANT, 'skin'), k=0.06)
    # Ihopoimut palojen liitoskohdissa.
    s = s.bump(lambda P: 0.008 * np.sin(P[:, 2] * 52 + 2 * noise(P, 5, seed)) * smooth(0.05, 0.16, np.abs(P[:, 2])))
    L = [(hide(s), 420, 60)]
    if seed:
        m = ball((0.13, 0.05, 0.16), (0.04, 0.155, 0.0), '#6f9440', 'leaf', (0, 0, -14)).bump(lambda P: 0.045 * noise(P, 13) + 0.02 * noise(P, 30)).paint(lambda P: P[:, 1] * 0 + 1, lambda P: mix(rgb('#6f9440')[None] * 0.66, rgb('#a9c95a')[None], noise(P, 24)[:, None]))
        L.append((m, 260, 50))
    return {'': Part(L)}


def join_warts(pts):
    s = None
    for x, y, z, r in pts:
        q = ball(r, (x, y, z), '#93a58c', 'skin')
        s = q if s is None else s | q
    return s


HAND_RIG = {'palm': '', **{f'f{i}a': 'palm' for i in range(4)}, **{f'f{i}b': f'f{i}a' for i in range(4)}, 'ta': 'palm', 'tb': 'ta'}


def giant_hand():
    """Jättiläisen käsi: kämmen alaspäin, sormet +z-suuntaan."""
    skin, nail = GIANT, '#d9cfa6'
    b = hide
    p = {}
    palm = ball((0.27, 0.12, 0.26), (0, 0, 0.0), skin, 'skin').add(cone((0, 0.0, -0.2), (0, 0.02, -0.75), 0.16, 0.19, skin, 'skin'), k=0.12)
    moss = ball((0.17, 0.05, 0.2), (0.02, 0.14, -0.35), '#6f9440', 'leaf').bump(lambda P: 0.04 * noise(P, 14)).grain(0.4, 12)
    p['palm'] = Part([(b(palm), 620, 70), (moss, 220, 50)], (0, 0, -0.7))
    for i, (x, l, a) in enumerate(((-0.2, 0.26, -10), (-0.07, 0.31, -3), (0.07, 0.3, 4), (0.19, 0.24, 12))):
        c, s = np.cos(np.radians(a)), np.sin(np.radians(a))
        A = np.array([x, 0.02, 0.2])
        B = A + np.array([s, 0.0, c]) * l
        C = B + np.array([s, -0.1, c]) * l * 0.85
        p[f'f{i}a'] = Part([(b(cone(A, B, 0.075, 0.066, skin, 'skin').add(ball(0.074, tuple(B), skin, 'skin'), k=0.02)), 200, 40)], tuple(A))
        tip = b(cone(B, C, 0.064, 0.05, skin, 'skin'))
        n = ball((0.036, 0.018, 0.05), tuple(C + np.array([0, 0.04, 0.02])), nail, 'gloss')
        p[f'f{i}b'] = Part([(tip, 170, 36), (n, 50, 20)], tuple(B))
    A, B, C = np.array([0.24, -0.02, -0.02]), np.array([0.42, -0.03, 0.12]), np.array([0.46, -0.07, 0.3])
    p['ta'] = Part([(b(cone(A, B, 0.09, 0.072, skin, 'skin')), 170, 40)], tuple(A))
    p['tb'] = Part([(b(cone(B, C, 0.07, 0.054, skin, 'skin')), 150, 36), (ball((0.04, 0.02, 0.05), tuple(C + np.array([0.01, 0.045, 0.02])), nail, 'gloss'), 50, 20)], tuple(B))
    return p


def build(pk):
    pk.model('kissa', cat, dict(rig=CAT_RIG, h=1.0))
    pk.model('kissa2', lambda: cat('#e9964a', '#c26a26', '#fff3e2', '#9be35a'), dict(rig=CAT_RIG, h=1.0))
    pk.model('kissa3', lambda: cat('#3d4152', '#2a2d3b', '#e8e6ea', '#7fe0ff'), dict(rig=CAT_RIG, h=1.0))
    pk.model('harakka', magpie, dict(rig={'body': '', 'wingL': 'body', 'wingR': 'body', 'tail': 'body'}, h=0.5))
    pk.model('silma', giant_eye, dict(rig={'eye': '', 'lidT': '', 'lidB': ''}))
    pk.model('naama', giant_face, dict(rig={'face': '', 'browL': 'face', 'browR': 'face'}))
    pk.model('koura', giant_hand, dict(rig=HAND_RIG))
    pk.model('varsi1', lambda: giant_arm(0))
    pk.model('varsi2', lambda: giant_arm(3))
