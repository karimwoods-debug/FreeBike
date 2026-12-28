"""Builds the real-world route files from Overture Maps (OpenStreetMap and others) and open elevation tiles."""
import sys,json,math,gzip,base64,struct,os,random
import numpy as np, pyarrow.parquet as pq, shapely
from shapely import wkb,from_wkb,transform
import shapely.affinity
from shapely.geometry import LineString,Point,Polygon,box
from common import dem
n,out=sys.argv[1],sys.argv[2]
R=json.load(open(n+'_route.json'));k=R['k'];K=np.array([k,110574])
jak=n=='jakarta'
def gauss(a,s):
    if s<=0:return a
    r=int(s*3)+1; w=np.exp(-.5*(np.arange(-r,r+1)/s)**2); w/=w.sum()
    p=np.concatenate([2*a[0]-a[r:0:-1],a,2*a[-1]-a[-2:-r-2:-1]]); return np.convolve(p,w,'valid')
# --- centre line -------------------------------------------------------
P=[];one=[];cls=[]
for e in R['edges']:
    g=e['geo']; m=max(1,round(LineString(g).length/4)); l=LineString(g)
    for i in range(m): p=l.interpolate(i/m,normalized=True);P.append((p.x,p.y));one.append(e['one']);cls.append((e['name'] or '',e['cls']))
P=np.array(P);cum=np.r_[0,np.cumsum(np.hypot(*np.diff(P,axis=0).T))]
D=np.arange(0,cum[-1],5.)
X=np.interp(D,cum,P[:,0]);Y=np.interp(D,cum,P[:,1])
ix=np.minimum(np.searchsorted(cum,D),len(P)-1)
if jak:
    big=np.array([any(s in cls[i][0] for s in('Sudirman','Thamrin','Merdeka')) for i in ix]); 
    first=np.argmax(big); big[first:]=True
    mrt0=np.argmax([ 'Fatmawati' in cls[i][0] for i in ix]); mid=np.arange(len(D))>=mrt0
    s=np.where(big,9.,np.where(mid,5.6,2.7)); w=np.where(big,15.,np.where(mid,9.6,6.))
else: s=np.full(len(D),2.7);w=np.full(len(D),6.);big=mid=np.zeros(len(D),bool)
s=gauss(s.astype(float),14);w=gauss(w.astype(float),14)
X=gauss(X,2.2);Y=gauss(Y,2.2)
tx=np.gradient(X);ty=np.gradient(Y);L=np.hypot(tx,ty);tx/=L;ty/=L
# On split roads the traced line is our own (left) side: the middle lies to the right.
o=gauss(np.array([one[i] for i in ix],float),10)*np.where(mid|big,1,0)*s
X=X+ty*o;Y=Y-tx*o; X=gauss(X,2);Y=gauss(Y,2)
c=np.r_[0,np.cumsum(np.hypot(np.diff(X),np.diff(Y)))]
if not jak:
    h=np.array([dem(x/k,y/110574) for x,y in zip(X,Y)]); h=gauss(h,24); end=c[np.argmax(h)]+40
else: end=c[-1]
E=np.arange(0,end,10.)
X,Y,s,w=[np.interp(E,c,a) for a in(X,Y,s,w)]; line=LineString(np.c_[X,Y])
def bump(at,flat,ramp,S,W):
    global s,w
    d=np.clip((np.abs(E-at)-flat)/ramp,0,1);d=1-d*d*(3-2*d); s=s+(S-s)*d; w=w+(W-w)*d
if jak:
    # Bundaran HI: the road opens round the fountain. Straighten the middle first.
    hi=round(line.project(Point(106.8231*k,-6.1950*110574))/10); a,b=hi-9,hi+9
    X[a:b+1]=np.linspace(X[a],X[b],b-a+1);Y[a:b+1]=np.linspace(Y[a],Y[b],b-a+1); X=gauss(X,1.2);Y=gauss(Y,1.2)
    bump(hi*10,8,70,24,33)
bump(0,0,70,15,21); bump(E[-1],0,70,15,21)
line=LineString(np.c_[X,Y])
ox,oy=(X.min()+X.max())/2,(Y.min()+Y.max())/2
def ground(x,y):
    if not jak: return dem(x/k,y/110574)
    return 0
# --- heights -----------------------------------------------------------
raw=np.array([dem(x/k,y/110574) for x,y in zip(X,Y)])
if jak:
    # The survey sees roofs and trees: take the low readings, then smooth hard.
    r=30; low=np.array([np.percentile(raw[max(0,i-r):i+r+1],25) for i in range(len(raw))]); H=gauss(low,45); H=np.maximum(H,3)
else: H=gauss(raw,13)
g=np.gradient(H,10)*100
print(n,'length',len(E)*10,'climb',round(H[-1]-H[0]),'max grade',round(np.abs(g).max(),1),'ascent',round(np.clip(np.diff(H),0,None).sum()),'min radius',round(1/np.abs(np.gradient(np.unwrap(np.arctan2(np.gradient(Y),np.gradient(X))),10)).max(),1))
Q=lambda a,q:np.round(np.asarray(a)/q).astype(int)
def delta(a): return np.r_[0,np.diff(a)]
rx,rz,ry=Q(X-ox,.1),Q(-(Y-oy),.1),Q(H,.02)
for q in(rx,rz,ry): assert np.abs(delta(q)).max()<=127,np.abs(delta(q)).max()
geo=np.concatenate([delta(q).astype(np.int8) for q in(rx,rz,ry)]+[Q(s,.2).astype(np.int8),Q(w,.2).astype(np.uint8).view(np.int8)])
def at(lon,lat): return round(line.project(Point(lon*k,lat*110574)))
def loc(lon,lat): return [round(lon*k-ox,1),round(-(lat*110574-oy),1)]
meta=dict(n=len(E),x=int(rx[0]),z=int(rz[0]),y=int(ry[0]),geo=base64.b64encode(geo.tobytes()).decode())
if jak:
    vi=[g for r in pq.read_table('jakarta_roads.parquet').to_pylist() if r['subtype']=='rail' and r['class']=='subway' and (r['names'] or {}).get('primary') for g in [wkb.loads(r['geometry'])] if g.length>.05]
    meta['viaduct']=[at(106.7955,-6.2905),at(106.8012,-6.2330)]
    meta['stops']=[['Pondok Labu',at(106.7955,-6.3060)],['Fatmawati',at(106.7955,-6.2920)],['Blok A',at(106.7973,-6.2557)],['Blok M',at(106.7981,-6.2446)],['Senayan',at(106.8025,-6.2267)],['Semanggi',at(106.8138,-6.2197)],['Dukuh Atas',at(106.8224,-6.2042)],['Bundaran HI',at(106.8231,-6.1950)],['Sarinah',at(106.8232,-6.1878)],['Monas',int(E[-1])]]
    meta['stations']=[['Fatmawati',at(106.7955,-6.2915)],['Cipete Raya',at(106.7974,-6.2784)],['Haji Nawi',at(106.7974,-6.2668)],['Blok A',at(106.7973,-6.2557)],['Blok M',at(106.7981,-6.2446)],['ASEAN',at(106.7986,-6.2387)]]
    meta['marks']=dict(monas=loc(106.8272,-6.1754),hi=at(106.8231,-6.1950))
else:
    meta['stops']=[['Gadog',at(106.8630,-6.6555)],['Cisarua',at(106.9294,-6.6802)],['Taman Safari',at(106.9430,-6.6865)],['Gunung Mas',at(106.9702,-6.7035)],["Masjid Atta'awun",at(106.9874,-6.6994)],['Puncak Pass',int(E[-1])]]
    meta['marks']=dict(attaawun=loc(106.9874,-6.6994))
print(meta['stops'])
# --- land grids ---------------------------------------------------------
def grid(pad,cell,fn):
    x0,x1=X.min()-ox-pad,X.max()-ox+pad; z0,z1=-(Y.max()-oy)-pad,-(Y.min()-oy)+pad
    nx,nz=int((x1-x0)/cell)+1,int((z1-z0)/cell)+1
    return dict(x=round(x0,1),z=round(z0,1),cell=cell,nx=nx,nz=nz),np.array([[fn(x0+i*cell+ox,-(z0+j*cell)+oy) for i in range(nx)] for j in range(nz)])
d1=lambda x,y,z=13: dem(x/k,y/110574,z)
if jak:
    near,A=grid(1500,100,d1)
    from numpy.lib.stride_tricks import sliding_window_view as sw
    B=np.percentile(sw(np.pad(A,4,'edge'),(9,9)),25,axis=(2,3)); A=np.apply_along_axis(gauss,0,np.apply_along_axis(gauss,1,B,3.),3.); A=np.maximum(A,2)
    far,F=grid(1500,1000,lambda x,y:0.)
else:
    near,A=grid(1500,40,d1); far,F=grid(17000,350,lambda x,y:d1(x,y,11))
print('grids',A.shape,F.shape,round(F.max()))
# land classes: 0 grass 1 forest 2 tea 3 town 4 fields 5 park
cg,_=grid(1500,50,lambda x,y:0)
C=np.zeros((cg['nz'],cg['nx']),np.uint8)
def paint(f,cl):
    for r in pq.read_table(f'{n}_{f}.parquet').to_pylist():
        v=cl(r)
        if v is None: continue
        g=transform(wkb.loads(r['geometry']),lambda c:(c*K-[ox,oy])*[1,-1])
        if g.geom_type not in('Polygon','MultiPolygon'): continue
        b=g.bounds;i0,i1=[int(np.clip((q-cg['x'])/50,0,cg['nx'])) for q in(b[0],b[2]+50)];j0,j1=[int(np.clip((q-cg['z'])/50,0,cg['nz'])) for q in(b[1],b[3]+50)]
        if i1<=i0 or j1<=j0: continue
        xx,zz=np.meshgrid(cg['x']+np.arange(i0,i1)*50,cg['z']+np.arange(j0,j1)*50); m=shapely.contains_xy(g,xx,zz); C[j0:j1,i0:i1][m]=v
cov={'forest':1,'urban':3,'crop':4,'grass':0,'shrub':0,'barren':0}
paint('cover',lambda r:cov.get(r['subtype']))
use={'orchard':2,'farmland':4,'golf_course':5,'park':5,'residential':3,'forest':1,'cemetery':5,'commercial':3}
paint('landuse',lambda r:use.get(r['class']))
print('classes',np.bincount(C.ravel(),minlength=6))
# --- buildings ----------------------------------------------------------
t=pq.read_table(n+'_bld.parquet',columns=['geometry','height','num_floors','class','names'])
G=transform(from_wkb(t['geometry'].to_numpy(zero_copy_only=False)),lambda c:c*K)
hh=np.array([np.nan if v is None else v for v in t['height'].to_pylist()],float);fl=np.array([np.nan if v is None else v for v in t['num_floors'].to_pylist()],float)
hh=np.where(np.isfinite(hh),hh,fl*3.6)
ar=shapely.area(G);ds=shapely.distance(G,line);kc=t['class'].to_pylist();nm=[(q or {}).get('primary') or '' for q in t['names'].to_pylist()]
rnd=random.Random(7);B=[];stat={}
for i in np.argsort(ds):
    d,a,h=ds[i],ar[i],hh[i]
    if d>1500: break
    tall=np.isfinite(h) and h>40
    if not(d<34 or (d<75 and a>45) or (d<170 and a>(160 if jak else 110)) or (d<420 and a>900) or tall): continue
    if 'Monumen Nasional' in nm[i] or 'Monas' in nm[i]: continue
    if a<14 and d>15: continue
    g=G[i]
    if g.geom_type=='MultiPolygon': g=max(g.geoms,key=lambda q:q.area)
    pr=line.project(g.centroid);need=np.interp(pr,E,w)+2.2-line.distance(g)
    if need>0:
        q=line.interpolate(pr);c0=g.centroid;v=np.array([c0.x-q.x,c0.y-q.y]);l=np.hypot(*v)
        if l<1 or need>7: continue
        g=shapely.affinity.translate(g,*(v/l*need)) if hasattr(shapely,'affinity') else g
        if line.distance(g)<np.interp(line.project(g.centroid),E,w)+1.2: continue
    g=Polygon(g.exterior).simplify(.8 if a<400 else 1.6)
    if a<260 or len(g.exterior.coords)>22: 
        r=g.minimum_rotated_rectangle
        if r.geom_type!='Polygon': continue
        if g.area/r.area>.72 or a<120: g=r
        else: g=g.simplify(2.5)
    p=list(shapely.geometry.polygon.orient(g,1).exterior.coords)[:-1]
    if len(p)<3 or len(p)>60: continue
    if not np.isfinite(h):
        pos=float(np.interp(pr,E,w)); grand=pos>13
        if a<90: h=3.4+rnd.random()*3
        elif a<350: h=(6.5 if not jak else 7.5)+rnd.random()*(3 if not jak else 7)*(1.3 if d<40 else .7)
        elif a<1000: h=8+rnd.random()*(6 if not jak else 13)
        else: h=9+rnd.random()*5 if not jak else (22+rnd.random()*42 if grand and d<160 and a<6000 else 12+rnd.random()*12)
        if kc[i] in('mosque','church','school'): h=min(h,11)
    kind=0
    if kc[i] in('mosque',) or 'masjid' in nm[i].lower() or 'musholla' in nm[i].lower(): kind=1
    elif kc[i] in('stadium',) or 'Stadion' in nm[i]: kind=2
    B.append((p,h,kind,a));stat[kind]=stat.get(kind,0)+1
S=[]
for p,h,kind,a in B:
    q=[(round((x-ox)*4),round(-(y-oy)*4)) for x,y in p]
    x0,z0=q[0]; S+=[len(q)|kind<<8,round(h*10)]+[x0>>16&0xffff,x0&0xffff,z0>>16&0xffff,z0&0xffff]
    for x,z in q[1:]: S+=[(x-x0)&0xffff,(z-z0)&0xffff]
S=np.array(S,np.uint16)
print('buildings',len(B),stat,'towers',sum(b[1]>60 for b in B),'max',max(b[1] for b in B))
def zig2(a,q):
    v=Q(a,q); v=np.concatenate([v[:,:1],np.diff(v,axis=1)],1) # each row: first value, then steps
    return v.astype(np.int16)
sec=[zig2(A,.1 if not jak else .1).tobytes(),zig2(F,1).tobytes(),C.tobytes(),S.tobytes()]
head=json.dumps(dict(near=near,far=far,land=cg,sizes=[len(x) for x in sec])).encode(); head+=b' '*(-(len(head)+4)%8)
blob=struct.pack('<I',len(head))+head
for x in sec: blob+=x+b'\0'*(-len(x)%8)
z=gzip.compress(blob,9,mtime=0); open(f'{out}/{n}.bin','wb').write(z); print('file',len(z)//1024,'KB; line',len(meta['geo'])//1024,'KB')
json.dump(meta,open(f'{out}/{n}.json','w'),separators=(',',':'))
