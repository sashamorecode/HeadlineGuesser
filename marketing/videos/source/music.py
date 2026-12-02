import numpy as np, wave, sys
SR=44100; rng=np.random.default_rng(7)
def midi(n): return 440*2**((n-69)/12)
def env(n, a=0.005, d=0.3, s=0.0, r=0.05, dur=None):
    t=np.arange(n)/SR; e=np.minimum(1,t/a)*(s+(1-s)*np.exp(-t/d))
    if dur: rel=np.clip((t-dur)/r,0,1); e*=1-rel
    return e
def osc(f,n,kind='sine',ph=0):
    t=np.arange(n)/SR; x=2*np.pi*f*t+ph
    if kind=='sine': return np.sin(x)
    if kind=='square': return np.sign(np.sin(x))*0.6
    if kind=='saw': return 2*((f*t)%1)-1
    if kind=='tri': return 2*np.abs(2*((f*t)%1)-1)-1
def lp(x,a): # one-pole lowpass, a in (0,1)
    y=np.empty_like(x); acc=0.
    for i,v in enumerate(x): acc+=a*(v-acc); y[i]=acc
    return y
def lp_fast(x,cut):
    # FFT brickwall-ish smooth lowpass
    X=np.fft.rfft(x); f=np.fft.rfftfreq(len(x),1/SR); X*=1/(1+(f/cut)**4); return np.fft.irfft(X,len(x))
def add(buf,t,sig,g=1.0):
    i=int(t*SR); n=min(len(sig),len(buf)-i)
    if n>0: buf[i:i+n]+=sig[:n]*g
def piano(f,dur,vel=1):
    n=int(SR*(dur+0.6)); s=sum(osc(f*h,n)*(0.6**(h-1)) for h in range(1,7))
    return s*env(n,0.002,0.25+0.5/(1+f/200),0.05,0.15,dur)*vel*0.5
def ep(f,dur,vel=1): # rhodes-ish
    n=int(SR*(dur+0.5)); t=np.arange(n)/SR
    s=np.sin(2*np.pi*f*t+1.2*np.sin(2*np.pi*f*t)*np.exp(-t*6))*(1+0.15*np.sin(2*np.pi*4*t))
    return s*env(n,0.004,0.9,0.15,0.3,dur)*vel*0.35
def kick(g=1):
    n=int(SR*0.35); t=np.arange(n)/SR; f=50+90*np.exp(-t*30)
    return np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t*9)*g
def snare(g=1,tone=180):
    n=int(SR*0.22); t=np.arange(n)/SR
    return (rng.uniform(-1,1,n)*0.7*np.exp(-t*18)+np.sin(2*np.pi*tone*t)*0.4*np.exp(-t*25))*g
def hat(g=1,dec=60):
    n=int(SR*0.08); t=np.arange(n)/SR; x=rng.uniform(-1,1,n); x=np.diff(np.concatenate([[0],x]))
    return x*np.exp(-t*dec)*g*0.5
def reverb(x,mix=0.2):
    y=x.copy()
    for d,g in [(0.029,0.5),(0.037,0.45),(0.041,0.4),(0.053,0.35),(0.067,0.3)]:
        k=int(d*SR); z=np.zeros_like(x)
        for rep in range(1,6):
            if k*rep<len(x): z[k*rep:]+=x[:-k*rep]*(g**rep)
        y+=z*mix/2
    return y
def chord(root,q): return [root+i for i in {'maj7':[0,4,7,11],'m7':[0,3,7,10],'7':[0,4,7,10],'maj':[0,4,7],'min':[0,3,7],'m9':[0,3,7,10,14],'dim':[0,3,6]}[q]]
def finish(x,path,peak=0.5):
    x=np.tanh(x/np.max(np.abs(x))*1.4); x=x/np.max(np.abs(x))*peak
    fade=int(SR*1.2); x[-fade:]*=np.linspace(1,0,fade); x[:int(SR*0.02)]*=np.linspace(0,1,int(SR*0.02))
    st=np.stack([x,x],1)
    with wave.open(path,'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((st*32767).astype(np.int16).tobytes())

def ragtime(L):
    bpm=100; b=60/bpm; buf=np.zeros(int(SR*L))
    prog=[(60,'maj'),(60,'maj'),(65,'maj'),(65,'maj'),(60,'maj'),(57,'7'),(62,'7'),(67,'7')]
    mel=[76,79,81,79,76,74,72,74, 77,81,84,81,77,76,74,72, 76,79,81,79,84,83,81,79, 78,81,79,76,74,71,72,74]
    t=0; k=0
    while t<L:
        r,q=prog[(k//1)%len(prog)]; c=chord(r,q)
        add(buf,t,piano(midi(r-24),b*0.9),0.9); add(buf,t+b,sum(piano(midi(n),b*0.5) for n in c),0.35)
        add(buf,t+2*b,piano(midi(r-17),b*0.9),0.8); add(buf,t+3*b,sum(piano(midi(n),b*0.5) for n in c),0.35)
        for j in range(4):
            n=mel[(k*4+j)%len(mel)]; add(buf,t+j*b+(0.06 if j%2 else 0),piano(midi(n),b*0.7),0.55)
        t+=4*b; k+=1
    return reverb(buf,0.25)
def lofi(L):
    bpm=78; b=60/bpm; buf=np.zeros(int(SR*L))
    prog=[(62,'m9'),(67,'7'),(60,'maj7'),(57,'m7')]
    t=0;k=0
    while t<L:
        r,q=prog[k%4]
        for n in chord(r,q): add(buf,t+rng.uniform(0,0.03),ep(midi(n-12),b*3.8),0.45)
        add(buf,t,ep(midi(r-24),b*1.8)*1.5,0.6); add(buf,t+2.5*b,ep(midi(r-24),b*1.2)*1.5,0.5)
        for j in range(4):
            if j in (0,): add(buf,t+j*b,kick(0.9)); 
            if j==2: add(buf,t+j*b+0.03,kick(0.6))
            if j in (1,3): add(buf,t+j*b+0.02,snare(0.35,200))
            for h in (0,0.5): add(buf,t+(j+h)*b+(0.04 if h else 0),hat(0.25 if h else 0.35,80))
        t+=4*b;k+=1
    buf=lp_fast(buf,3800)+rng.normal(0,0.006,len(buf))+ (rng.uniform(0,1,len(buf))>0.9993)*rng.uniform(-0.15,0.15,len(buf))
    return reverb(buf,0.3)
def suspense(L):
    buf=np.zeros(int(SR*L)); n=len(buf); t=np.arange(n)/SR
    drone=sum(osc(midi(n_),n,'saw') for n_ in (38,45,50.1))*0.25; drone=lp_fast(drone,500)*(0.6+0.4*np.sin(2*np.pi*0.15*t))
    buf+=drone
    bpm=120; b=60/bpm; tt=0; k=0
    seq=[62,62,65,62,63,62,60,62]
    while tt<L:
        f=midi(seq[k%8]); m=int(SR*b*0.45); s=lp_fast(osc(f,m,'saw'),2500)*env(m,0.005,0.12)
        add(buf,tt,s,0.35*min(1,0.3+tt/L))
        if k%4==0: add(buf,tt,kick(0.8))
        add(buf,tt+b/2,hat(0.15,120)); tt+=b/2*2/2+b/2*0; tt=tt  # keep
        tt+=b/2; k+=1
    return reverb(buf,0.35)
def chip(L):
    bpm=150; b=60/bpm; buf=np.zeros(int(SR*L))
    prog=[(60,'maj'),(57,'min'),(65,'maj'),(67,'maj')]
    lead=[72,76,79,76,81,79,76,74, 72,74,76,79,77,76,74,71]
    t=0;k=0
    while t<L:
        r,q=prog[k%4]; c=chord(r,q)
        for j in range(16):  # arps 16ths
            n=c[j%3]+12; m=int(SR*b/4*0.9); add(buf,t+j*b/4,osc(midi(n),m,'square')*env(m,0.001,0.06,0.3,0.01,b/4*0.8),0.12)
        for j in range(4):
            m=int(SR*b*0.9); add(buf,t+j*b,osc(midi(r-24+(7 if j%2 else 0)),m,'tri')*env(m,0.002,0.3,0.6,0.02,b*0.8),0.45)
            if j%2==0: add(buf,t+j*b,kick(0.7))
            else: add(buf,t+j*b,snare(0.3,250))
        for j in range(8):
            n=lead[(k*8+j)%16]; m=int(SR*b/2*0.95); add(buf,t+j*b/2,osc(midi(n),m,'square')*env(m,0.002,0.2,0.5,0.02,b/2*0.9),0.16)
        t+=4*b;k+=1
    return buf
def funk(L):
    bpm=104; b=60/bpm; buf=np.zeros(int(SR*L))
    bass=[(0,40),(0.75,40),(1.5,43),(2,45),(2.75,40),(3.5,38)]
    t=0;k=0
    while t<L:
        sh=[0,0,5,3][k%4]
        for off,n in bass:
            m=int(SR*b*0.4); add(buf,t+off*b,lp_fast(osc(midi(n+sh),m,'saw'),900)*env(m,0.003,0.15,0.3,0.02,b*0.35),0.55)
        for j in range(8):
            if j%2==1 or j==6:
                c=chord(64+sh,'m7'); m=int(SR*b*0.18)
                add(buf,t+j*b/2,sum(lp_fast(osc(midi(n),m,'square'),3000) for n in c)*env(m,0.001,0.05),0.08)
        add(buf,t,kick()); add(buf,t+1.5*b,kick(0.7)); add(buf,t+2.5*b,kick(0.8))
        add(buf,t+b,snare(0.45)); add(buf,t+3*b,snare(0.45))
        for j in range(16): add(buf,t+j*b/4,hat(0.18 if j%2 else 0.28,70))
        t+=4*b;k+=1
    return reverb(buf,0.15)
L=float(sys.argv[1]) if len(sys.argv)>1 else 40
if len(sys.argv)<=2:
  for name,fn in [('ragtime',ragtime),('lofi',lofi),('suspense',suspense),('chiptune',chip),('funk',funk)]:
    finish(fn(L),f'/tmp/claude-0/vid/music/{name}.wav'); print(name)

def trap(L):
    bpm=140; b=60/bpm; buf=np.zeros(int(SR*L)); t=0; k=0
    prog=[(57,'min'),(53,'maj'),(60,'maj'),(55,'maj')]
    while t<L:
        r,q=prog[k%4]
        for n in chord(r,q): add(buf,t,lp_fast(osc(midi(n),int(SR*b*4),'saw'),1800)*env(int(SR*b*4),0.3,3,0.6,0.3,b*3.8),0.06)
        m=int(SR*b*1.9); f=midi(r-24); tt=np.arange(m)/SR
        add(buf,t,np.sin(2*np.pi*f*tt)*np.exp(-tt*1.2)*0.9); add(buf,t+2.5*b,np.sin(2*np.pi*f*tt[:m//2])*np.exp(-tt[:m//2]*2)*0.7)
        add(buf,t+b,snare(0.5,190)); add(buf,t+3*b,snare(0.5,190))
        for j in range(8):
            add(buf,t+j*b/2,hat(0.25,90))
            if j in (3,7): 
                for r3 in range(3): add(buf,t+j*b/2+r3*b/6,hat(0.18,110))
        t+=4*b;k+=1
    return reverb(buf,0.15)
def jazz(L):
    bpm=120; b=60/bpm; buf=np.zeros(int(SR*L)); t=0;k=0
    prog=[(62,'m7'),(67,'7'),(60,'maj7'),(60,'maj7')]
    walk=[[50,53,57,60],[55,59,62,65],[48,52,55,57],[48,47,45,43]]
    while t<L:
        r,q=prog[k%4]
        for j,n in enumerate(walk[k%4]): add(buf,t+j*b,lp_fast(osc(midi(n-12),int(SR*b),'tri'),700)*env(int(SR*b),0.005,0.4,0.3,0.05,b*0.9),0.6)
        for off in (0.0, 1.66, 2.66):
            for n in chord(r,q): add(buf,t+off*b,ep(midi(n),b*0.6),0.35)
        for j in range(4):
            add(buf,t+j*b,hat(0.2,40)); add(buf,t+j*b+b*0.66,hat(0.12,70))
        t+=4*b;k+=1
    return reverb(buf,0.25)
if len(sys.argv)>2:
    for name,fn in [('trap',trap),('jazz',jazz)]:
        finish(fn(L),f'/tmp/claude-0/vid/music/{name}.wav'); print(name)
