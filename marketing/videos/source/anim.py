import subprocess, math, random, sys, os
import numpy as np
from PIL import Image, ImageDraw, ImageFont
V='/tmp/claude-0/vid'; W,H,FPS=1080,1920,30
PAPER=(242,237,225); SHEET=(250,247,239); INK=(27,26,23); RED=(179,38,30); GOOD=(47,111,62); MUTED=(95,90,80); HAIR=(207,199,181)
FR=f'{V}/fonts/UnifrakturMaguntia.ttf'; PF=f'{V}/fonts/PlayfairDisplay.ttf'; SE=f'{V}/fonts/SpecialElite.ttf'; INTER='/usr/share/fonts/opentype/inter/Inter-SemiBold.otf'
_fc={}
def font(p,s):
    k=(p,s)
    if k not in _fc: _fc[k]=ImageFont.truetype(p,s)
    return _fc[k]
CX=510  # center of safe zone (x 70..950)
def ease(t): t=max(0,min(1,t)); return 1-(1-t)**3
def ease_back(t):
    t=max(0,min(1,t)); c1=1.70158; c3=c1+1; return 1+c3*(t-1)**3+c1*(t-1)**2
def wrap(d,text,f,maxw):
    out=[];cur=''
    for w in text.split(' '):
        t=(cur+' '+w).strip()
        if d.textlength(t,font=f)<=maxw or not cur: cur=t
        else: out.append(cur); cur=w
    out.append(cur); return out
def masthead(d, y=190, a=1.0):
    f=font(FR,92); t='The Daily Headliner'; tw=d.textlength(t,font=f)
    d.text((CX-tw/2,y),t,font=f,fill=INK)
    d.line([(90,y+120),(930,y+120)],fill=INK,width=5); d.line([(90,y+130),(930,y+130)],fill=INK,width=2)
def tiktext(d, text, y, size=54, maxw=800):
    f=font(INTER,size); lines=wrap(d,text,f,maxw); lh=int(size*1.4)
    for k,l in enumerate(lines):
        tw=d.textlength(l,font=f); x=CX-tw/2; yy=y+k*lh
        d.rounded_rectangle([x-20,yy-8,x+tw+20,yy+lh-6],radius=14,fill=(255,255,255))
    for k,l in enumerate(lines):
        tw=d.textlength(l,font=f); d.text((CX-tw/2,y+k*lh),l,font=f,fill=(0,0,0))
    return y+len(lines)*lh
def headline_block(d, text, y, size=70, maxw=800, chars=None, color=INK):
    f=font(PF,size); lines=wrap(d,text,f,maxw); lh=int(size*1.18); n=0
    for k,l in enumerate(lines):
        if chars is not None:
            if n>=chars: break
            l=l[:max(0,chars-n)]; n+=len(lines[k])+1
        tw=d.textlength(lines[k],font=f); d.text((CX-tw/2,y+k*lh),l,font=f,fill=color)
    return y+len(lines)*lh
def stamp(img, text_small, text_big, cx, cy, scale=1.0, angle=-8, color=RED):
    if scale<=0.01: return
    w,h=560,190; s=Image.new('RGBA',(w,h),(0,0,0,0)); d=ImageDraw.Draw(s)
    d.rectangle([6,6,w-7,h-7],outline=color+(255,),width=8)
    f1=font(SE,40); f2=font(SE,78)
    tw=d.textlength(text_small,font=f1); d.text(((w-tw)/2,22),text_small,font=f1,fill=color+(255,))
    tw=d.textlength(text_big,font=f2); d.text(((w-tw)/2,70),text_big,font=f2,fill=color+(255,))
    s=s.rotate(angle,expand=True,resample=Image.BICUBIC)
    s=s.resize((max(1,int(s.width*scale)),max(1,int(s.height*scale))),Image.BICUBIC)
    img.alpha_composite(s,(int(cx-s.width/2),int(cy-s.height/2)))
# --- frog ---
FROG_BODY=['.......HHHH.......','.......HHCC.......','.......RRRR.......','.GGGG.HHHHHH.GGGG.','GWWPGGGGGGGGGGWWPG','GWWPGGGGGGGGGGWWPG','.GGGGGGGGGGGGGGGG.','GGSGGGGGGGGGGGGSGG','GGGGGGGGGGGGGGGGGG','GGGGLLLLLLLLLLGGGG','DGGLLLLLLLLLLLLGGD']
FROG_SIT=['DDGGLLLLLLLLLLGGDD','DDDGGGGGGGGGGGGDDD','.DDD..DD..DD..DDD.']
MOUTHS={'calm':['.....M......M.....','......MMMMMM......'],'happy':['.....M......M.....','.....MOOOOOOM.....'],'sad':['......MMMMMM......','.....M......M.....'],'panic':['........MM........','.......MOOM.......']}
PIX={'G':(90,158,60),'D':(63,122,42),'L':(217,232,166),'W':(255,255,255),'P':(27,26,23),'S':(232,138,138),'H':(59,52,44),'R':RED,'C':(255,255,255),'M':(27,26,23),'O':(122,31,31),'K':(27,26,23),'B':(111,183,255)}
def frog_img(mood='calm', px=26, sweat=False):
    rows=FROG_BODY+FROG_SIT; h=len(rows); w=len(rows[0])
    filled=lambda x,y:0<=y<h and 0<=x<w and rows[y][x]!='.'
    im=Image.new('RGBA',((w+2)*px,(h+2)*px),(0,0,0,0)); d=ImageDraw.Draw(im)
    for y in range(-1,h+1):
        for x in range(-1,w+1):
            if not filled(x,y) and any(filled(x+a,y+b) for a,b in ((1,0),(-1,0),(0,1),(0,-1))):
                d.rectangle([(x+1)*px,(y+1)*px,(x+2)*px-1,(y+2)*px-1],fill=PIX['K'])
    for y,r in enumerate(rows):
        for x,c in enumerate(r):
            if c!='.': d.rectangle([(x+1)*px,(y+1)*px,(x+2)*px-1,(y+2)*px-1],fill=PIX[c])
    for y,r in enumerate(MOUTHS[mood]):
        for x,c in enumerate(r):
            if c!='.': d.rectangle([(x+1)*px,(y+8)*px,(x+2)*px-1,(y+9)*px-1],fill=PIX[c])
    if sweat:
        for (x,y,hh) in ((18,1,1),(18,2,2)): d.rectangle([x*px,y*px,(x+1)*px-1,(y+hh)*px-1],fill=PIX['B'])
    return im
# --- render ---
def render(name, dur, draw, music, music_offset=0.0):
    os.makedirs(f'{V}/out4',exist_ok=True); tmp=f'{V}/out4/{name}.silent.mp4'
    p=subprocess.Popen(f'ffmpeg -loglevel error -y -f rawvideo -pix_fmt rgb24 -s {W}x{H} -r {FPS} -i - -c:v libx264 -crf 19 -preset fast -pix_fmt yuv420p {tmp}',shell=True,stdin=subprocess.PIPE)
    n=int(dur*FPS)
    for i in range(n):
        img=Image.new('RGBA',(W,H),PAPER+(255,)); draw(img, ImageDraw.Draw(img), i/FPS)
        p.stdin.write(img.convert('RGB').tobytes())
    p.stdin.close(); p.wait()
    subprocess.run(f'ffmpeg -loglevel error -y -i {tmp} -ss {music_offset} -i {V}/music/{music}.wav -filter_complex "[1:a]atrim=0:{dur},loudnorm=I=-18:TP=-2,afade=t=out:st={dur-1}:d=1[a]" -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 160k -shortest -movflags +faststart {V}/out4/{name}.mp4',shell=True,check=True)
    os.remove(tmp); print(name, dur)

# ===== formats =====
def fmt_date(iso):
    import datetime; d=datetime.date.fromisoformat(iso); return d.strftime('%b %-d, %Y').upper()
def slot(name, headline, iso, hook, music, end_text='new headlines daily. link in bio'):
    year=iso[:4]; rng=random.Random(name); T_type=1.6; T_spin0=2.4; stops=[5.0,5.8,6.6,7.6]; dur=11.0
    def draw(img,d,t):
        masthead(d)
        tiktext(d,hook,450)
        nch=int(len(headline)*ease((t-0.3)/T_type)) if t<0.3+T_type else None
        yb=headline_block(d,headline,600,68,800,chars=nch if t<0.3+T_type else None)
        # reels
        bw,bh,gap=160,190,24; x0=CX-(4*bw+3*gap)/2; y0=max(yb+60,900)
        for k in range(4):
            x=x0+k*(bw+gap); d.rounded_rectangle([x,y0,x+bw,y0+bh],radius=18,fill=SHEET,outline=INK,width=6)
            if t<T_spin0: ch='?'
            elif t<stops[k]:
                ch=rng.choice(['12','890','0123456789','0123456789'][k])
            else: ch=year[k]
            f=font(PF,120); tw=d.textlength(ch,font=f); col=INK if t>=stops[k] or t<T_spin0 else MUTED
            d.text((x+(bw-tw)/2,y0+22),ch,font=f,fill=col)
        if t>stops[-1]+0.2:
            sc=ease_back((t-stops[-1]-0.2)/0.35)
            stamp(img,'RAN ON',fmt_date(iso),CX,y0+bh+160,scale=sc)
        if t>stops[-1]+1.2: tiktext(d,end_text,1430,46)
    render(name,dur,draw,music)

def which(name, a, b, hook, music):
    # a,b = (headline, iso). reveal older
    dur=11.5; older=0 if a[1]<b[1] else 1
    def card(d,img,y,h,label,show_year,win,t_rev):
        d.rounded_rectangle([90,y,930,y+330],radius=20,fill=SHEET,outline=(GOOD if (show_year and win) else INK),width=8 if (show_year and win) else 4)
        f=font(SE,48); d.text((120,y+20),label,font=f,fill=RED)
        headline_block(d,h[0],y+80,52,740)
        if show_year:
            stamp(img,'RAN ON',fmt_date(h[1]),760,y+290,scale=ease_back(t_rev/0.35)*0.62,angle=-6,color=GOOD if win else RED)
    def draw(img,d,t):
        masthead(d)
        tiktext(d,hook,430)
        ya,yb=580,960
        rv=t>6.6
        card(d,img,ya,a,'A',rv,older==0,t-6.6); card(d,img,yb,b,'B',rv,older==1,t-6.6)
        if 2.0<t<6.6:
            left=6.6-t; n=math.ceil(left)
            if n<=3:
                f=font(PF,140); s=str(n); tw=d.textlength(s,font=f); d.text((CX-tw/2,1310),s,font=f,fill=RED)
            else: tiktext(d,'comment A or B',1340,50)
        if t>7.6: tiktext(d,('A' if older==0 else 'B')+' ran first. did u get it?',1340,50)
    render(name,dur,draw,music)

def rank(name, items, hook, music):
    # items: list of (headline, iso) in shown order (labels A-D)
    dur=15.0; order=sorted(range(len(items)),key=lambda i:items[i][1]); n=len(items)
    def draw(img,d,t):
        masthead(d); tiktext(d,hook,430)
        ch=180; gap=16; y0=580
        for i,(h,iso) in enumerate(items):
            target=order.index(i)
            p=ease((t-8.0-0.25*target)/0.8) if t>8.0 else 0
            y=y0+(i*(1-p)+target*p)*(ch+gap)
            d.rounded_rectangle([90,y,930,y+ch],radius=18,fill=SHEET,outline=INK,width=4)
            f=font(SE,46); d.text((112,y+16),'ABCD'[i],font=f,fill=RED)
            headline_block_left(d,h,160,y+18,44,600)
            if t>9.2+0.25*target:
                fy=font(PF,64); s=iso[:4]; tw=d.textlength(s,font=fy); d.text((915-tw,y+ch-82),s,font=fy,fill=GOOD)
        if 2.5<t<8.0: tiktext(d,'pause and comment your order',1400,46)
        if t>10.5: tiktext(d,'oldest on top. how many did u get?',1400,44)
    render(name,dur,draw,music)
def headline_block_left(d,text,x,y,size,maxw):
    f=font(PF,size); lines=wrap(d,text,f,maxw)[:3]; lh=int(size*1.15)
    for k,l in enumerate(lines): d.text((x,y+k*lh),l,font=f,fill=INK)

def frogmeme(name, headline, iso, guess_text, music, top1, top2):
    dur=12.0
    def draw(img,d,t):
        masthead(d)
        mood='happy' if t<6.0 else ('panic' if t<6.6 else 'sad')
        fr=frog_img(mood,19,sweat=t>6.0)
        hop=abs(math.sin(t*6))*40 if t<5.5 else (0 if t<6.6 else 0)
        shake=(math.sin(t*60)*8 if 6.0<t<6.6 else 0)
        img.alpha_composite(fr,(int(CX-fr.width/2+shake),int(1100-hop)))
        tiktext(d, top1 if t<6.3 else top2, 430, 56)
        headline_block(d,headline,600,60,800)
        if t>2.0: tiktext(d,guess_text,990,50)
        if t>6.2: stamp(img,'RAN ON',fmt_date(iso),CX,760,scale=ease_back((t-6.2)/0.35)*0.9)
    render(name,dur,draw,music)

def frogpanic(name, headline, iso, music):
    dur=12.0
    def draw(img,d,t):
        masthead(d)
        left=max(0,5-(t-1.5)) if t>1.5 else 5
        mood='calm' if t<1.5 else ('panic' if left>0 else ('happy' if t>8 else 'panic'))
        fr=frog_img(mood,22,sweat=0<left<3)
        jit=(math.sin(t*50)*6 if 0<left<3 else 0)
        img.alpha_composite(fr,(int(CX-fr.width/2+jit),1080))
        tiktext(d,'scoop the frog has 5 seconds. so do you.',430,52)
        headline_block(d,headline,640,62,800)
        f=font(PF,130); s=f'0:0{math.ceil(left)}' if left>0 else '0:00'; tw=d.textlength(s,font=f)
        d.text((CX-tw/2,880),s,font=f,fill=RED if left<3 else INK)
        if t>6.8: stamp(img,'RAN ON',fmt_date(iso),CX,960,scale=ease_back((t-6.8)/0.35)*0.9)
        if t>8.5: tiktext(d,'how close were u?',1500-80,48)
    render(name,dur,draw,music)

if __name__=='__main__':
    which_=sys.argv[1] if len(sys.argv)>1 else 'test'
    if which_=='test':
        slot('test-slot',"Ex-Watergate Prosecutor Says Georgia Probe Is The One That Could 'Send Trump To Jail'",'2022-06-20','guess the year before it stops','chiptune')
