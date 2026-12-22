"""Tarrakuvakkeet: rajaa, lisää vaalean ja tumman reunan ja tallentaa webp:nä (public/home/icons)."""
import sys, os, glob
from PIL import Image, ImageFilter, ImageChops

OUT = os.path.join(os.path.dirname(__file__), '../../public/home/icons')
SIZE = 232
def grow(a, r):
    # Pyöreä laajennus sumennuksen ja kynnyksen avulla.
    b = a.filter(ImageFilter.GaussianBlur(r * 0.62))
    return b.point(lambda v: max(0, min(255, int((v - 22) * 9))))
def sticker(im):
    im = im.convert('RGBA')
    box = im.getchannel('A').point(lambda v: 255 if v > 14 else 0).getbbox()
    im = im.crop(box)
    k = (SIZE * 2 - 44) / max(im.size)
    im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
    cv = Image.new('RGBA', (SIZE * 2, SIZE * 2))
    cv.alpha_composite(im, ((cv.width - im.width) // 2, (cv.height - im.height) // 2))
    a = cv.getchannel('A')
    ink = grow(a, 11)
    out = Image.new('RGBA', cv.size, (36, 24, 44, 0)); out.putalpha(ink)
    out.alpha_composite(cv)
    return out.resize((SIZE, SIZE), Image.LANCZOS)
os.makedirs(OUT, exist_ok=True)
names = sys.argv[2:]
for f in sorted(glob.glob(sys.argv[1] + '/*.png')):
    n = os.path.basename(f)[:-4]
    if names and n not in names: continue
    sticker(Image.open(f)).save(f'{OUT}/{n}.webp', quality=86, method=6)
