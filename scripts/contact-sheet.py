from PIL import Image, ImageDraw, ImageFont
import json, os
root = 'screenshots'
meta = json.load(open(os.path.join(root, 'sequence', 'frames.json'), encoding='utf-8'))
FONT_DIR = 'C:/Windows/Fonts'
def font(names, size):
    for n in names:
        p = os.path.join(FONT_DIR, n)
        if os.path.exists(p): return ImageFont.truetype(p, size)
    return ImageFont.load_default()
serif_i = font(['georgiai.ttf','constani.ttf','timesi.ttf'], 25)
serif = font(['georgia.ttf','constan.ttf','times.ttf'], 38)
mono = font(['consola.ttf','cour.ttf'], 11)
mono_s = font(['consola.ttf','cour.ttf'], 9)
mono_b = font(['consolab.ttf','courbd.ttf'], 11)
bg = (5, 9, 16)
ink = (235, 242, 255)
muted = (150, 170, 204)
faint = (92, 112, 148)
line = (42, 60, 92)
cols, rows = 4, 2
fw, fh = 400, 250
gap_x, gap_y = 16, 18
caption_h = 58
pad = 26
header_h = 86
footer_h = 46
W = pad*2 + cols*fw + (cols-1)*gap_x
H = header_h + rows*(fh + caption_h) + (rows-1)*gap_y + footer_h + pad
sheet = Image.new('RGB', (W, H), bg)
d = ImageDraw.Draw(sheet)
# subtle top gradient bar
d.rectangle([0, 0, W, 4], fill=(158, 190, 255))
d.text((pad, 26), 'FULGUR', font=serif, fill=ink)
d.text((pad + 170, 42), 'ONE DISCHARGE  /  FOUR RETURN STROKES  /  ONE GEOMETRY', font=mono_b, fill=(184, 204, 240))
d.text((pad + 170, 58), 'SEED 20261225  ·  HERO STRIKE AT X−2.0  Z−58.0  ·  257 TRUNK NODES  ·  18 FORKS  ·  0.40 s LEADER', font=mono_s, fill=faint)
d.line([(pad, header_h - 12), (W - pad, header_h - 12)], fill=line, width=1)
phase_color = {'leader': (122, 158, 255), 'return': (232, 240, 255), 'afterglow': (142, 164, 204)}
for i, m in enumerate(meta):
    c, r = i % cols, i // cols
    x = pad + c*(fw + gap_x)
    y = header_h + r*(fh + caption_h + gap_y)
    im = Image.open(os.path.join(root, 'sequence', 'frame-%s.png' % m['id'])).convert('RGB').resize((fw, fh), Image.LANCZOS)
    sheet.paste(im, (x, y))
    d.rectangle([x, y, x+fw-1, y+fh-1], outline=(36, 52, 82), width=1)
    col = phase_color.get(m['phase'], muted)
    d.rectangle([x, y + fh + 9, x + 2, y + fh + 41], fill=col)
    d.text((x + 13, y + fh + 5), m['label'], font=serif_i, fill=ink)
    # time & exposure right-aligned
    right = 'T+%.2f s   EV %+.2f' % (m['t'], m['exposureEV'])
    tw = d.textlength(right, font=mono_s)
    d.text((x + fw - tw, y + fh + 9), right, font=mono_s, fill=(170, 190, 225))
    sub = 'FLASH %.2f   CLOUD %.2f   SHAKE %.2f   BUILD #%s   REPLAYS %s' % (m['flash'], m['cloudGlow'], m['shake'], m.get('buildCount', 1), m.get('replayCount', 0))
    d.text((x + 13, y + fh + 33), sub, font=mono_s, fill=faint)
y = header_h + rows*(fh + caption_h) + (rows-1)*gap_y + 10
d.line([(pad, y), (W - pad, y)], fill=line, width=1)
d.text((pad, y + 13), 'LEADER (violet-blue, descending)  →  RETURN STROKES I–IV (same channel, each pulse travels ground → cloud)  →  AFTERGLOW', font=mono_s, fill=muted)
right = 'EXPOSURE ADAPTS: −0.07 → −0.59 EV' 
d.text((W - pad - d.textlength(right, font=mono_b), y + 13), right, font=mono_b, fill=(196, 214, 250))
sheet.save(os.path.join(root, '17-strike-sequence.png'), optimize=True)
print('contact sheet', sheet.size)
