import sys, json, os, subprocess
from PIL import Image, ImageDraw, ImageFont
V='/tmp/claude-0/vid'; W,H,FPS=1080,1920,30; GX,GY=70,160; CX=GX+440
F=ImageFont.truetype('/usr/share/fonts/opentype/inter/Inter-SemiBold.otf', 54)
def sh(c): subprocess.run(c, shell=True, check=True)
os.makedirs(f'{V}/png3',exist_ok=True); os.makedirs(f'{V}/out4',exist_ok=True)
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
def build(name, run, segs, caps, music, domain=False):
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
    if domain: ov.append((domainpng(),0,total))
    ins=' '.join(f'-loop 1 -i {o[0]}' for o in ov)
    fc=f"color=c=0xf2ede1:s={W}x{H}:r={FPS}:d={total:.3f}[bg];[bg][0:v]overlay={GX}:{GY}[b]"; last='b'
    for k,(p,a,b) in enumerate(ov):
        fc+=f";[{last}][{k+2}:v]overlay=0:0:shortest=1:enable='between(t,{a:.2f},{b:.2f})'[o{k}]"; last=f'o{k}'
    fc+=f";[1:a]atrim=0:{total:.3f},loudnorm=I=-18:TP=-2,afade=t=out:st={max(0,total-1.0):.2f}:d=1.0[a]"
    sh(f'ffmpeg -loglevel error -y -i {work}/body.mp4 -i {V}/music/{music}.wav {ins} -filter_complex "{fc}" -map "[{last}]" -map "[a]" -t {total:.3f} -c:v libx264 -crf 19 -preset medium -pix_fmt yuv420p -c:a aac -b:a 160k -ar 44100 -movflags +faststart {V}/out4/{name}.mp4')
    print(name, round(total,1))


DF=ImageFont.truetype('/usr/share/fonts/opentype/inter/Inter-SemiBold.otf', 40)
def domainpng(y=1445):
    p=f'{V}/png3/domain.png'
    im=Image.new('RGBA',(W,H),(0,0,0,0)); d=ImageDraw.Draw(im); t='play: headline-guesser.vercel.app/tt'
    tw=d.textlength(t,font=DF); x=CX-tw/2
    d.rounded_rectangle([x-18,y-6,x+tw+18,y+56],radius=12,fill=(27,26,23)); d.text((x,y),t,font=DF,fill=(255,255,255)); im.save(p); return p

std=[('headline1',-0.3,'headline1',3.4),('drag1',-0.3,'drag1',2.2),('file1',-0.8,'next1',-0.1)]
A=[('a1','burglars in the 1800s were built different','1895. they took the STAMPS','ragtime',1),
('a2','i was so sure about this one','1916. not even close','suspense',0),
('a3','zero context headline. what year?','nov 2017','lofi',1),
('a4','clickbait was undefeated','feb 2018','trap',0),
('a5','this is a real headline. year?','aug 2017','chip_fast',1),
('a6','pov: 30 seconds to not embarrass yourself','2018. 6 years off lol','jazz',0),
('a7',"if you remember this you're old","2012. we're all old",'chiptune',1),
('a8','facebook was always like this','2016','lofi_slow',0),
('a9','beer was illegal?? guess the year','1932. still prohibition','funk',1),
('a10','the irony is insane','2015','trap',0)]
names={'a1':'stamps-1895','a2':'poison-president-1916','a3':'turkey-pardon-2017','a4':'one-weird-trick-2018','a5':'trump-thanks-putin-2017','a6':'zuckerberg-harvard-2018','a7':'will-it-blend-2012','a8':'facebook-location-2016','a9':'beer-repeal-1932','a10':'not-a-witch-2015'}
import sys as _s
for run,hook,rev,mus,dom_ in A:
    if len(_s.argv)>1 and run not in _s.argv[1:]: continue
    build(f"{run}-{names[run]}",run,std,[(hook,'start',('file1',0.4)),(rev,('file1',0.4),'end')],mus,domain=bool(dom_))
