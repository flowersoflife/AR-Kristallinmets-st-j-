"""Kokoaa mallit yhteen pakattuun tiedostoon peliä varten (Blender keventää verkot)."""
import gzip
import json
import math
import multiprocessing
import os
import pickle
import time

import bpy
import numpy as np

import sdf
from sheet import Sheet


def _mesh(V, F):
    me = bpy.data.meshes.new('m')
    me.from_pydata(V.tolist(), [], [list(map(int, f)) for f in F])
    ob = bpy.data.objects.new('m', me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _tris(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    e = ob.evaluated_get(dg)
    me = e.to_mesh()
    me.calc_loop_triangles()
    V = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', V)
    T = np.empty(len(me.loop_triangles) * 3, dtype=np.int32)
    me.loop_triangles.foreach_get('vertices', T)
    V, T = V.reshape(-1, 3).copy(), T.reshape(-1, 3).copy()
    e.to_mesh_clear()
    return V, T


def _free(ob):
    me = ob.data
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)


def reduce(V, F, tris):
    ob = _mesh(V, F)
    n = sum(len(f) - 2 for f in F)
    if n > tris:
        m = ob.modifiers.new('d', 'DECIMATE')
        m.ratio = tris / n
        m.use_collapse_triangulate = True
    V, T = _tris(ob)
    _free(ob)
    return V, T


class Part:
    """Yksi jäykkä pala: kerrokset malliavaruudessa ja nivelpiste, jonka ympäri pala kääntyy.

    Kerros = (muoto, kolmiot, ruudut[, särmän kulma]). Eri kerrokset ovat omia pintojaan, joten värien raja pysyy terävänä.
    """

    def __init__(self, layers, pivot=(0, 0, 0), tris=600, cells=90, sharp=None):
        if isinstance(layers, sdf.S):
            layers = [(layers, tris, cells, sharp)]
        self.layers = [l if isinstance(l, Sheet) or len(l) == 4 else l + (None,) for l in layers]
        self.pivot = np.array(pivot, float)
        solid = [l[0] for l in self.layers if not isinstance(l, Sheet)]
        self.s = sdf.union(*solid) if solid else None


LO, HI = (-1.9, -0.7, -1.9), (1.9, 2.9, 1.9)


def build_part(p, scene, reach=0.35, ao=0.85):
    out = [build_layer(l, scene, p.pivot, reach, ao) for l in p.layers]
    n = np.cumsum([0] + [len(o[0]) for o in out])
    T = np.vstack([o[1] + n[i] for i, o in enumerate(out)])
    return tuple([np.concatenate([o[0] for o in out]), T] + [np.concatenate([o[k] for o in out]) for k in range(2, 7)])


def build_layer(l, scene, pivot, reach, ao):
    if isinstance(l, Sheet):
        a = sdf.occlusion(scene, l.V + l.N * 0.004, l.N, reach) if scene else np.ones(len(l.V))
        return l.V - pivot, l.T, l.N, l.C, l.M, l.t, 1 - ao * 0.8 * (1 - a)
    s, tris, cells, sharp = l
    # Liian harva ruudukko hukkaa ohuet osat: tihennetään, kunnes pinta löytyy.
    for k in (1, 1.6, 2.4, 3.4):
        try:
            V, F, h = sdf.polygonize(s, LO, HI, round(cells * k))
        except ValueError:
            continue
        if len(F) >= 6:
            break
    else:
        raise ValueError(f'tyhjä kerros ({tris} kolmiota, {cells} ruutua)')
    V, T = reduce(V, F, tris)
    V = sdf.project(s, V, h, 2)
    N = sdf.grad(s, V, h * 0.35)
    # Terävät särmät: kulman molemmin puolin omat normaalit.
    if sharp:
        V, T, N = split(V, T, N, sharp)
    C, M, t = s.look(V + N * 0.0005)
    a = sdf.occlusion(scene, V, N, reach)
    a = 1 - ao * (1 - a)
    return V - pivot, T, N, C, M, t, a


def split(V, T, N, deg):
    """Kolmion oma normaali kärkeen, jos pinnan normaali poikkeaa siitä yli deg astetta."""
    fn = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
    ar = np.linalg.norm(fn, axis=1, keepdims=True)
    fn = fn / np.maximum(ar, 1e-12)
    cos = math.cos(math.radians(deg))
    # Ryhmitellään kärjen kolmiot suuntien mukaan.
    out_v, out_n, out_t = [], [], T.copy()
    byv = [[] for _ in range(len(V))]
    for f, tri in enumerate(T):
        for k, v in enumerate(tri):
            byv[v].append((f, k))
    for v, lst in enumerate(byv):
        groups = []
        for f, k in lst:
            for g in groups:
                if g[0] @ fn[f] / np.linalg.norm(g[0]) > cos:
                    g[0] = g[0] + fn[f] * ar[f]
                    g[1].append((f, k))
                    break
            else:
                groups.append([fn[f] * ar[f], [(f, k)]])
        for n, fs in groups:
            i = len(out_v)
            out_v.append(V[v])
            out_n.append(n / max(np.linalg.norm(n), 1e-12) if len(groups) > 1 else N[v])
            for f, k in fs:
                out_t[f, k] = i
    return np.array(out_v), out_t, np.array(out_n)


_TASKS = []


def _work(i):
    name, make, _, reach, ao = _TASKS[i]
    t0 = time.time()
    parts = make()
    scene = None
    for p in parts.values():
        if p.s:
            scene = p.s if scene is None else scene | p.s
    out = []
    for k, p in parts.items():
        out.append((k, build_part(p, scene, reach, ao), p.pivot.tolist()))
    print(f'{name}: {sum(len(o[1][1]) for o in out)} kolmiota, {time.time() - t0:.1f} s', flush=True)
    return name, out


class Pack:
    def __init__(self):
        self.parts = {}
        self.pos, self.nor, self.col, self.mat, self.idx = [], [], [], [], []
        self.nv = self.ni = 0
        self.info = {}
        self.tasks = []

    def put(self, name, V, T, N, C, M, t, a, pivot=(0, 0, 0)):
        lo, hi = V.min(0), V.max(0)
        span = np.maximum(hi - lo, 1e-6)
        q = np.round((V - lo) / span * 65535).astype('<u2')
        n = np.clip(np.round(N * 127), -127, 127).astype('i1')
        c = np.clip(np.round(np.concatenate([C * a[:, None] ** 0.9, t[:, None]], 1) * 255), 0, 255).astype('u1')
        m = np.clip(np.round(np.concatenate([M[:, :3], M[:, 3:4]], 1) * 255), 0, 255).astype('u1')
        self.parts[name] = dict(v=self.nv, nv=len(V), i=self.ni, ni=int(T.size), lo=[round(float(x), 5) for x in lo], span=[round(float(x), 5) for x in span], pivot=[round(float(x), 4) for x in pivot])
        self.pos.append(q)
        self.nor.append(np.concatenate([n, np.zeros((len(n), 1), 'i1')], 1))
        self.col.append(c)
        self.mat.append(m)
        self.idx.append(T.astype('<u2').reshape(-1))
        self.nv += len(V)
        self.ni += T.size

    def model(self, name, parts, info=None, reach=0.35, ao=0.85):
        """Kirjaa mallin rakennettavaksi. parts on funktio, jotta työ jakautuu ytimille."""
        self.tasks.append((name, parts, info, reach, ao))

    def run(self, only, cache):
        """Rakentaa pyydetyt mallit rinnakkain ja lukee muut välimuistista."""
        os.makedirs(cache, exist_ok=True)
        path = lambda n: os.path.join(cache, n + '.pkl')
        todo = [i for i, t in enumerate(self.tasks) if (only and t[0] in only) or not os.path.exists(path(t[0])) or not only]
        global _TASKS
        _TASKS = self.tasks
        with multiprocessing.get_context('fork').Pool(4) as pool:
            for name, res in pool.imap_unordered(_work, todo):
                with open(path(name), 'wb') as f:
                    pickle.dump(res, f)
        for name, _, info, _, _ in self.tasks:
            with open(path(name), 'rb') as f:
                for k, arr, pivot in pickle.load(f):
                    self.put(f'{name}.{k}' if k else name, *arr, pivot)
            if info:
                self.info[name] = info

    def save(self, path):
        head = json.dumps(dict(parts=self.parts, info=self.info, nv=self.nv, ni=int(self.ni)), separators=(',', ':')).encode()
        head += b' ' * (-len(head) % 4)
        body = [np.uint32(len(head)).astype('<u4').tobytes(), head]
        for arr in (self.pos, self.nor, self.col, self.mat, self.idx):
            b = np.concatenate(arr).tobytes()
            body.append(b + b'\0' * (-len(b) % 4))
        raw = b''.join(body)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as f:
            f.write(gzip.compress(raw, 9, mtime=0))
        print(f'{path}: {len(raw) / 1e6:.2f} Mt, pakattuna {os.path.getsize(path) / 1e6:.2f} Mt, {self.ni // 3} kolmiota, {len(self.parts)} palaa')
