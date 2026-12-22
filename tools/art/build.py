"""Rakentaa pelien mallit: python build.py [malli ...]. Nimetyt rakennetaan uudelleen, muut luetaan välimuistista.
Tulos public/home/toys.bin."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402

bpy.ops.wm.read_factory_settings(use_empty=True)
import folk  # noqa: E402
from pack import Pack  # noqa: E402

MODS = [folk]
for name in ('nature', 'props', 'beasts'):
    try:
        MODS.append(__import__(name))
    except ModuleNotFoundError as e:
        if e.name != name:
            raise

out = os.environ.get('OUT', os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/home/toys.bin'))
pk = Pack()
for m in MODS:
    m.build(pk)
pk.run(set(sys.argv[1:]), os.environ.get('CACHE', '/tmp/toycache'))
pk.save(out)
