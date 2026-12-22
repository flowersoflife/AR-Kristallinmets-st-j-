"""Tekee tulostettavat merkit A ja B (public/merkit.pdf). Aja repon juuressa: python3 tools/merkit.py

Merkit ovat sarjasta ARUCO_MIP_36h12 (numerot 0 ja 1), ja koon pitää olla sama kuin TAG_M tiedostossa src/bolt/marker/solve.ts.
"""
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

CODES = [0xD2B63A09D, 0x6001134E5]
SIDE = 170 * mm

W, H = A4
c = canvas.Canvas("public/merkit.pdf", pagesize=A4)
c.setTitle("Taikapallot: merkit A ja B")
for i, code in enumerate(CODES):
    x0, y0 = (W - SIDE) / 2, H - 37 * mm - SIDE
    cell = SIDE / 8
    c.setFont("Helvetica-Bold", 30)
    c.drawString(x0, H - 20 * mm, f"Merkki {'AB'[i]}")
    c.setFont("Helvetica", 12)
    c.drawRightString(x0 + SIDE, H - 19 * mm, "Taikapallot")
    c.setFillGray(0)
    c.rect(x0, y0, SIDE, SIDE, stroke=0, fill=1)
    c.setFillGray(1)
    bits = f"{code:036b}"
    for r in range(6):
        # Vierekkäiset valkoiset ruudut yhtenä palana, ettei väliin jää hiusviivoja.
        k = 0
        while k < 6:
            n = 0
            while k + n < 6 and bits[r * 6 + k + n] == "1":
                n += 1
            if n:
                c.rect(x0 + (k + 1) * cell, y0 + SIDE - (r + 2) * cell, n * cell, cell * (1.002 if r < 5 else 1), stroke=0, fill=1)
            k += max(n, 1)
    c.setFillGray(0)
    y = y0 - 20 * mm
    for line in [
        "Tulosta koossa 100 % (ei \"sovita sivulle\"). Mustan neliön sivun pitää olla tasan 17,0 cm.",
        "Laita paperi maahan tai lattialle suoraksi, esimerkiksi teipillä pahvin päälle. Ei seinälle.",
        "Kaksi merkkiä: A ja B 1-2 metrin päähän toisistaan. Väliä ei tarvitse mitata.".replace("1-2", "1\u20132"),
        "Merkit eivät saa liikkua, ennen kuin kaikki pelaajat ovat kohdistaneet puhelimensa.",
    ]:
        c.drawString(x0, y, line)
        y -= 7 * mm
    c.showPage()
c.save()
