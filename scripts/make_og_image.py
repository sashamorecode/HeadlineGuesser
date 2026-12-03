"""Draws site/og.png, the 1200x630 preview card that chat apps and social sites show for a shared link.

Run: python3 scripts/make_og_image.py   (needs Pillow and the Liberation/DejaVu fonts)
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630
PAPER, INK, MUTED, RULE = '#f2ede1', '#1d1b16', '#6b655a', '#cfc6b3'
FONTS = Path('/usr/share/fonts/truetype')
serif_b = lambda s: ImageFont.truetype(str(FONTS / 'liberation/LiberationSerif-Bold.ttf'), s)
serif_i = lambda s: ImageFont.truetype(str(FONTS / 'liberation/LiberationSerif-Italic.ttf'), s)
serif = lambda s: ImageFont.truetype(str(FONTS / 'liberation/LiberationSerif-Regular.ttf'), s)

img = Image.new('RGB', (W, H), PAPER)
d = ImageDraw.Draw(img)

def center(y, text, font, fill=INK):
    w = d.textlength(text, font=font)
    d.text(((W - w) / 2, y), text, font=font, fill=fill)

center(44, 'EST. 1840  ·  FIVE STORIES DAILY  ·  FREE', serif(24), MUTED)
d.line([(60, 86), (W - 60, 86)], fill=INK, width=2)
center(100, 'The Daily Headliner', serif_b(104))
d.line([(60, 232), (W - 60, 232)], fill=INK, width=2)
d.line([(60, 238), (W - 60, 238)], fill=INK, width=1)

center(278, '“When did this run?”', serif_i(58))
center(362, 'Five real newspaper headlines. Thirty seconds each.', serif(38))
center(410, 'Guess the year. Closer guesses score more.', serif(38))

# a year ruler, 1840 to today, like the in-game slider
x0, x1, y = 160, W - 160, 512
d.line([(x0, y), (x1, y)], fill=INK, width=3)
for k in range(0, 9):
    x = x0 + (x1 - x0) * k / 8
    d.line([(x, y - 10), (x, y + 10)], fill=INK, width=2)
d.text((x0 - 30, y + 20), '1840', font=serif(28), fill=MUTED)
d.text((x1 - 30, y + 20), 'today', font=serif(28), fill=MUTED)
mx = x0 + (x1 - x0) * 0.62
d.polygon([(mx - 14, y - 30), (mx + 14, y - 30), (mx, y - 8)], fill='#2f6b3a')
center(H - 52, 'headline-guesser.vercel.app', serif(26), MUTED)

out = Path(__file__).resolve().parent.parent / 'site' / 'og.png'
img.save(out, optimize=True)
print(out, out.stat().st_size)
