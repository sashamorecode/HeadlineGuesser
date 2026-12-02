import sys, json, os, subprocess
from PIL import Image, ImageDraw, ImageFont
V='/tmp/claude-0/vid'; RUN=f'{V}/run2'; META=json.load(open(f'{RUN}/meta.json'))
E={e['name'].split(':')[0]: e['t'] for e in META['events']}
W,H,FPS=1080,1920,30
F=ImageFont.truetype('/usr/share/fonts/opentype/inter/Inter-SemiBold.otf', 56)
def sh(c): subprocess.run(c, shell=True, check=True)
os.makedirs(f'{V}/png2',exist_ok=True); os.makedirs(f'{V}/out2',exist_ok=True)
def txt(name, text, y=1380):
    """TikTok-style: white rounded box per line, black text, centered."""
    im=Image.new('RGBA',(W,H),(0,0,0,0)); d=ImageDraw.Draw(im)
    lines=[]
    for para in text.split('\n'):
        cur=''
        for w in para.split(' '):
            t=(cur+' '+w).strip()
            if d.textlength(t,font=F)<=860 or not cur: cur=t
            else: lines.append(cur); cur=w
        lines.append(cur)
    lh=80
    for k,l in enumerate(lines):
        tw=d.textlength(l,font=F); x=(W-tw)/2; yy=y+k*lh
        d.rounded_rectangle([x-22,yy-8,x+tw+22,yy+lh-4],radius=14,fill=(255,255,255))
    for k,l in enumerate(lines):
        tw=d.textlength(l,font=F); d.text(((W-tw)/2,y+k*lh),l,font=F,fill=(0,0,0))
    p=f'{V}/png2/{name}.png'; im.save(p); return p
def plan(segs):
    mp=[]; t=0
    for s in segs:
        if s[0]=='clip': mp.append((s[1],s[2],s[3],t)); t+=(s[2]-s[1])/s[3]
        else: mp.append((s[1],s[1],1,t)); t+=s[2]
    def m(x):
        for a,b,sp,o in mp:
            if a<=x<=b and b>a: return o+(x-a)/sp
        raise ValueError(x)
    return m,t
def build(name, segs, ov):
    m,total=plan(segs); work=f'{V}/work2/{name}'; os.makedirs(work,exist_ok=True); parts=[]
    for k,s in enumerate(segs):
        p=f'{work}/s{k}.mp4'
        if s[0]=='clip': sh(f'ffmpeg -loglevel error -y -ss {s[1]:.3f} -to {s[2]:.3f} -i {RUN}/raw.mp4 -vf "setpts=PTS/{s[3]},fps={FPS}" -an -c:v libx264 -crf 15 -preset fast -pix_fmt yuv420p {p}')
        else:
            sh(f'ffmpeg -loglevel error -y -ss {s[1]:.3f} -i {RUN}/raw.mp4 -frames:v 1 {work}/f{k}.png')
            sh(f'ffmpeg -loglevel error -y -loop 1 -t {s[2]} -i {work}/f{k}.png -vf fps={FPS} -c:v libx264 -crf 15 -preset fast -pix_fmt yuv420p {p}')
        parts.append(p)
    open(f'{work}/l.txt','w').write(''.join(f"file '{p}'\n" for p in parts))
    sh(f'ffmpeg -loglevel error -y -f concat -safe 0 -i {work}/l.txt -c copy {work}/body.mp4')
    ins=' '.join(f'-loop 1 -i {o[0]}' for o in ov); fc='[0:v]null[b]'; last='b'
    for k,(p,a,b) in enumerate(ov):
        fc+=f";[{last}][{k+1}:v]overlay=0:0:shortest=1:enable='between(t,{a:.2f},{b:.2f})'[o{k}]"; last=f'o{k}'
    sh(f'ffmpeg -loglevel error -y -i {work}/body.mp4 {ins} -f lavfi -i anullsrc=r=44100:cl=stereo -filter_complex "{fc}" -map "[{last}]" -map {len(ov)+1}:a -t {total:.3f} -c:v libx264 -crf 19 -preset medium -pix_fmt yuv420p -c:a aac -b:a 96k -shortest -movflags +faststart {V}/out2/{name}.mp4')
    print(name, round(total,1))
    return m,total

# 1 five eras
segs=[]
for k in range(1,6):
    segs+=[('clip',E[f'headline{k}']-0.3,E[f'headline{k}']+1.0,1.0),('clip',E[f'drag{k}']-0.4,E[f'drag{k}']+1.6,1.0),('clip',E[f'file{k}']-0.7,E[f'next{k}']-1.2,1.0)]
segs.append(('clip',E['results']-0.3,E['results']+3.0,1.0))
m,t=plan(segs)
caps={1:'war stuff = 1900-1945',2:'president flying to italy + india = 1946-99',3:'clinton running for president = 2015+',4:'starts with a city name = 1800s',5:'only 2000-2014 left so this one is free lol'}
ov=[(txt('1a','nobody talks about this but every day has exactly 1 headline from each era'),0,m(E['headline2']-0.29)-0.01)]
for k in range(2,6): pass
for k in range(1,6):
    a=m(E[f'drag{k}']-0.39); b=m(E[f'next{k}']-1.21)
    ov.append((txt(f'1c{k}',caps[k],y=1380),a,b))
ov.append((txt('1end','805 can anyone beat that',y=230),m(E['results']-0.29),t))
build('01-five-era-trick',segs,ov)


# 2 pov guess
h=E['headline2']
segs=[('clip',h-0.2,h+1.8,1.0),('freeze',h+1.8,2.5),('clip',h+1.8,E['next2']-0.5,1.0)]
m,t=plan(segs); fa=m(E['file2']+0.3)
ov=[(txt('2a','when do u think this ran'),0,fa),(txt('2b','nov 1959 (indio is a typo for india btw)'),fa,t)]
build('02-when-did-this-run',segs,ov)

# 3 1800s
h=E['headline4']
segs=[('clip',h-0.2,h+1.5,1.0),('freeze',h+1.5,2.5),('clip',E['drag4']-0.4,E['next4']-0.5,1.0)]
m,t=plan(segs); fa=m(E['file4']+0.3)
ov=[(txt('3a','how to tell a headline is from the 1800s'),0,m(E['drag4']-0.39)),(txt('3b','it starts with a city name like "New York." thats a telegraph thing'),m(E['drag4']-0.39),fa),(txt('3c','1872 lets go'),fa,t)]
build('03-1800s-tell',segs,ov)

# 4 names
h=E['headline3']
segs=[('clip',h-0.2,h+1.5,1.0),('freeze',h+1.5,2.0),('clip',E['drag3']-0.4,E['next3']-0.5,1.0)]
m,t=plan(segs); fa=m(E['file3']+0.3)
ov=[(txt('4a','tip: names are basically timestamps'),0,m(E['drag3']-0.39)),(txt('4b','clinton + "cost democrats the presidency" = right before 2016'),m(E['drag3']-0.39),fa),(txt('4c','145 days off 😮‍💨'.replace(' 😮‍💨','')),fa,t)]
build('04-names-are-timestamps',segs,ov)

# 5 i made this
segs=[('clip',E['headline1']-0.2,E['next1']-0.6,1.0),('clip',E['file3']-0.6,E['file3']+2.0,1.0),('clip',E['results']-0.3,E['results']+3.2,1.0)]
m,t=plan(segs)
ov=[(txt('5a','i made a game where u guess when real headlines ran'),0,m(E['file3']-0.59)),(txt('5b','new one every day, same for everyone'),m(E['file3']-0.59),m(E['results']-0.29)),(txt('5c','can u beat 805',y=230),m(E['results']-0.29),t)]
build('05-i-made-this-game',segs,ov)
