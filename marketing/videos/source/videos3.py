import sys, json, os, subprocess
from PIL import Image, ImageDraw, ImageFont
V='/tmp/claude-0/vid'; W,H,FPS=1080,1920,30; GX,GY=70,160; CX=GX+440
F=ImageFont.truetype('/usr/share/fonts/opentype/inter/Inter-SemiBold.otf', 54)
def sh(c): subprocess.run(c, shell=True, check=True)
os.makedirs(f'{V}/png3',exist_ok=True); os.makedirs(f'{V}/out3',exist_ok=True)
def txt(name, text, y=1270):
    im=Image.new('RGBA',(W,H),(0,0,0,0)); d=ImageDraw.Draw(im); lines=[]
    for para in text.split('\n'):
        cur=''
        for w in para.split(' '):
            t=(cur+' '+w).strip()
            if d.textlength(t,font=F)<=760 or not cur: cur=t
            else: lines.append(cur); cur=w
        lines.append(cur)
    lh=76
    for k,l in enumerate(lines):
        tw=d.textlength(l,font=F); x=CX-tw/2; yy=y+k*lh
        d.rounded_rectangle([x-20,yy-8,x+tw+20,yy+lh-6],radius=14,fill=(255,255,255))
    for k,l in enumerate(lines):
        tw=d.textlength(l,font=F); d.text((CX-tw/2,y+k*lh),l,font=F,fill=(0,0,0))
    p=f'{V}/png3/{name}.png'; im.save(p); return p
def build(name, run, segs, caps, music):
    E={e['name'].split(':')[0]: e['t'] for e in json.load(open(f'{V}/{run}/meta.json'))['events']}
    segs=[(E[a]+da, E[b]+db) for a,da,b,db in segs]
    mp=[]; t=0
    for a,b in segs: mp.append((a,b,t)); t+=b-a
    total=t
    def m(x):
        for a,b,o in mp:
            if a<=x<=b: return o+x-a
        raise ValueError(x)
    work=f'{V}/work3/{name}'; os.makedirs(work,exist_ok=True); parts=[]
    for k,(a,b) in enumerate(segs):
        p=f'{work}/s{k}.mp4'; parts.append(p)
        sh(f'ffmpeg -loglevel error -y -ss {a:.3f} -to {b:.3f} -i {V}/{run}/raw.mp4 -vf fps={FPS} -an -c:v libx264 -crf 15 -preset fast -pix_fmt yuv420p {p}')
    open(f'{work}/l.txt','w').write(''.join(f"file '{p}'\n" for p in parts))
    sh(f'ffmpeg -loglevel error -y -f concat -safe 0 -i {work}/l.txt -c copy {work}/body.mp4')
    ov=[]
    for k,(text,a,b) in enumerate(caps):
        ta = 0 if a=='start' else m(E[a[0]]+a[1]); tb = total if b=='end' else m(E[b[0]]+b[1])
        ov.append((txt(f'{name}_{k}',text),ta,tb))
    ins=' '.join(f'-loop 1 -i {o[0]}' for o in ov)
    fc=f"color=c=0xf2ede1:s={W}x{H}:r={FPS}:d={total:.3f}[bg];[bg][0:v]overlay={GX}:{GY}[b]"; last='b'
    for k,(p,a,b) in enumerate(ov):
        fc+=f";[{last}][{k+2}:v]overlay=0:0:shortest=1:enable='between(t,{a:.2f},{b:.2f})'[o{k}]"; last=f'o{k}'
    fc+=f";[1:a]atrim=0:{total:.3f},loudnorm=I=-18:TP=-2,afade=t=out:st={max(0,total-1.0):.2f}:d=1.0[a]"
    sh(f'ffmpeg -loglevel error -y -i {work}/body.mp4 -i {V}/music/{music}.wav {ins} -filter_complex "{fc}" -map "[{last}]" -map "[a]" -t {total:.3f} -c:v libx264 -crf 19 -preset medium -pix_fmt yuv420p -c:a aac -b:a 160k -ar 44100 -movflags +faststart {V}/out3/{name}.mp4')
    print(name, round(total,1))

std=[('headline1',-0.3,'headline1',3.4),('drag1',-0.3,'drag1',2.2),('file1',-0.8,'next1',-0.1)]
build('e1-whisky-hottie-1878','e1',std,[('the 1800s were unhinged','start',('file1',0.4)),("1878. they really printed 'whisky hottie'",('file1',0.4),'end')],'ragtime')
build('e2-rodman-kim-jong-un','e2',std,[('when do u think this ran','start',('file1',0.4)),('ran out of time lol. may 2014',('file1',0.4),'end')],'lofi')
build('e3-election-fraud-1840','e3',std,[('election fraud headline. guess the year','start',('file1',0.4)),('1840. some things never change',('file1',0.4),'end')],'suspense')
build('e4-trump-short-and-fat','e4',std,[('guess the year in under 30 sec','start',('file1',0.4)),('nov 2017. 146 days off',('file1',0.4),'end')],'chiptune')
s5=[]
for k in (1,2,3): s5+=[(f'headline{k}',-0.3,f'headline{k}',1.6),(f'drag{k}',-0.2,f'drag{k}',1.4),(f'file{k}',-0.6,f'next{k}',-0.3)]
build('e5-i-made-this-game','e5',s5,[('i made a game where u guess when real headlines ran','start',('headline2',-0.3)),('every headline is real. 1840 to 2022',('headline2',-0.3),('headline3',-0.3)),('free, new one every day. link in bio',('headline3',-0.3),'end')],'funk')
