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
cg,_=grid(1500,25,lambda x,y:0)
C=np.zeros((cg['nz'],cg['nx']),np.uint8)
def paint(f,cl):
    rows=pq.read_table(f'{n}_{f}.parquet').to_pylist()
    if f=='cover': rows=sorted([r for r in rows if r['cartography']['max_zoom']>7],key=lambda r:['forest','shrub','grass','crop','barren','urban'].index(r['subtype']) if r['subtype'] in('forest','shrub','grass','crop','barren','urban') else -1)
    for r in rows:
        v=cl(r)
        if v is None: continue
        g=transform(wkb.loads(r['geometry']),lambda c:(c*K-[ox,oy])*[1,-1])
        if g.geom_type not in('Polygon','MultiPolygon'): continue
        b=g.bounds;i0,i1=[int(np.clip((q-cg['x'])/25,0,cg['nx'])) for q in(b[0],b[2]+25)];j0,j1=[int(np.clip((q-cg['z'])/25,0,cg['nz'])) for q in(b[1],b[3]+25)]
        if i1<=i0 or j1<=j0: continue
        xx,zz=np.meshgrid(cg['x']+np.arange(i0,i1)*25,cg['z']+np.arange(j0,j1)*25); m=shapely.contains_xy(g,xx,zz); C[j0:j1,i0:i1][m]=v
cov={'forest':1,'urban':3,'crop':4,'grass':0,'shrub':0,'barren':0}
paint('cover',lambda r:cov.get(r['subtype']))
use={'orchard':2,'farmland':4,'golf_course':5,'park':5,'residential':3,'forest':1,'cemetery':5,'commercial':3}
paint('landuse',lambda r:use.get(r['class']))
print('classes',np.bincount(C.ravel(),minlength=6))
# --- satellite colours --------------------------------------------------
from rasterio.warp import transform as rtf
z2=np.load(n+'_s2.npz');sat=z2['rgb'].astype(float);sb=z2['b']
def satat(x,y):  # colour under points in local metres (x east, y north, not yet centred)
    E_,N_=rtf('EPSG:4326','EPSG:32748',np.asarray(x)/k,np.asarray(y)/110574)
    c=np.clip(((np.array(E_)-sb[0])/10).astype(int),0,sat.shape[2]-1);r=np.clip(((sb[3]-np.array(N_))/10).astype(int),0,sat.shape[1]-1)
    return sat[:,r,c].T
def rgb565(v): v=np.clip(v,0,255).astype(int); return (v[...,0]>>3)<<11|(v[...,1]>>2)<<5|v[...,2]>>3
xx,zz=np.meshgrid(near['x']+np.arange(near['nx'])*near['cell'],near['z']+np.arange(near['nz'])*near['cell'])
ground=satat((xx+ox).ravel(),(oy-zz).ravel()); 
if not jak:
    # tea shows as bright, even green up high
    xx2,zz2=np.meshgrid(cg['x']+np.arange(cg['nx'])*cg['cell'],cg['z']+np.arange(cg['nz'])*cg['cell'])
    v=satat((xx2+ox).ravel(),(oy-zz2).ravel()); hgt=np.array([d1(x+ox if 0 else x,z) for x,z in zip(xx2.ravel()[::1],zz2.ravel()[::1])]) if 0 else None
    br=v.sum(1);gr=v[:,1]/np.maximum(1,br); tea=(gr>.42)&(v[:,1]>62)&(v[:,1]<120)&(v[:,0]<75)
    ii=np.clip(((zz2.ravel()-near['z'])/near['cell']).astype(int),0,A.shape[0]-1);jj=np.clip(((xx2.ravel()-near['x'])/near['cell']).astype(int),0,A.shape[1]-1)
    tea&=A[ii,jj]>950; tea&=C.ravel()!=3
    T=tea.reshape(C.shape); print('tea cells',T.sum(),'was',(C==2).sum()); C[T]=2
# --- buildings ----------------------------------------------------------
import collections
t=pq.read_table(n+'_bld.parquet',columns=['id','geometry','height','num_floors','class','subtype','names'])
G=transform(from_wkb(t['geometry'].to_numpy(zero_copy_only=False)),lambda c:c*K)
shapely.prepare(G);sel=np.sort(shapely.STRtree(G).query(line.simplify(4),'dwithin',900));t=t.take(sel);G=G[sel];ds=shapely.distance(G,line)
f0=lambda c:np.array([np.nan if v is None else v for v in t[c].to_pylist()],float)
hh=f0('height');fl=f0('num_floors');hh=np.where(np.isfinite(hh)&(hh>2),hh,fl*3.6)
MH=json.load(open(n+'_hgt.json'));mh=np.array([MH.get(i,[np.nan])[0] for i in t['id'].to_pylist()],float)
ar=shapely.area(G);kc=t['class'].to_pylist();sk=t['subtype'].to_pylist();nm=[(q or {}).get('primary') or '' for q in t['names'].to_pylist()]
# places: real shops, hotels, offices...
P=pq.read_table(n+'_places.parquet',columns=['geometry','confidence','names','basic_category','operating_status']);pg=transform(from_wkb(P['geometry'].to_numpy(zero_copy_only=False)),lambda c:c*K)
ok=shapely.dwithin(pg,line.simplify(2),108)&(np.array(P['confidence'].to_pylist(),float)>=.5)&np.array([x in(None,'open') for x in P['operating_status'].to_pylist()])
P=P.filter(ok).to_pylist();pg=pg[ok]
KW=dict(minimarket=('alfamart','indomaret','alfamidi','alfa midi','circle k','familymart','lawson'),fuel=('spbu','shell','pertamina','pertashop','bp akr','bp-akr'))
def typ(name,cat):
    q=name.lower();c=cat or ''
    if any(w in q for w in KW['minimarket']): return 4
    if c=='gas_station' or (any(q.startswith(w) for w in KW['fuel']) and 'pt ' not in q): return 5
    if 'masjid' in q or 'mushol' in q or 'musala' in q: return 1
    if c in('hotel','lodging','resort','private_lodging') or q.startswith('hotel'): return 6
    if c=='shopping_mall' and ('mall' in q or 'plaza' in q or 'itc' in q): return 8
    if 'school' in c or q[:4] in('sdn ','smp ','sma ','smk ') or c in('government_office','college_university'): return 9
    if c=='hospital' or 'rumah sakit' in q or q.startswith('rs '): return 10
    if 'restaurant' in c or c in('cafe','coffee_shop','casual_eatery','food_and_drink'): return 12
    if 'bank' in c: return 7
    return 3
tree=shapely.STRtree(G);own=collections.defaultdict(list)
for a_ in range(len(P)):
    q=tree.query(pg[a_],'dwithin',18)
    if len(q)==0: continue
    dd=shapely.distance(G[q],pg[a_])+(ar[q]<25)*8; own[int(q[np.argmin(dd)])].append(a_)
fsrc=collections.Counter();mv=[];rnd=random.Random(7);B=[];src=collections.Counter();shift=0;big=0;kept={};front=[0,0]
eps=lambda pr:float(np.interp(pr,E,w))
polys=[]
for i in np.argsort(ds):
    d,a,h=ds[i],ar[i],hh[i];tall=np.isfinite(h) and h>40
    first=d<45
    if first and a>=18: front[1]+=1
    if not((d<100 and a>18) or (d<230 and a>40) or (d<420 and a>220) or tall or (a>20000 and 'bung karno' in nm[i].lower())): continue
    if 'Monumen Nasional' in nm[i] or 'Monas' in nm[i] or nm[i].startswith('Stasiun MRT') or "Atta'awun" in nm[i]: continue
    g=G[i]
    if g.geom_type=='MultiPolygon': g=max(g.geoms,key=lambda q:q.area)
    pr=line.project(g.centroid);need=eps(pr)+3.1-line.distance(g)
    if need>0:
        q=line.interpolate(pr);c0=g.centroid;v=np.array([c0.x-q.x,c0.y-q.y]);l=np.hypot(*v)
        if l<1 or need>9: continue
        g=shapely.affinity.translate(g,*(v/l*need));shift+=1;big+=need>4
        if line.distance(g)<eps(line.project(g.centroid))+1.6: continue
    g=Polygon(g.exterior).simplify(.45 if a<400 else 1.)
    r=g.minimum_rotated_rectangle;g0=g
    if r.geom_type!='Polygon': continue
    if g.area/r.area>.86 or a<45: g=r
    elif len(g.exterior.coords)>26: g=g.simplify(1.8)
    # squaring a shape off may push a corner into the road
    onroad=lambda q:any(line.distance(o)<eps(line.project(o))+1 for o in(q.exterior.interpolate(f) for f in np.arange(0,q.length,2)))
    if d<60 and onroad(g):
        g=g0
        if onroad(g): continue
    p=list(shapely.geometry.polygon.orient(g,1).exterior.coords)[:-1]
    if len(p)<3 or len(p)>90: continue
    if np.isfinite(h) and h>2 and not(h<30 and np.isfinite(mh[i]) and mh[i]>2*h+6): how='map'
    elif np.isfinite(mh[i]) and mh[i]>=2.6: h=mh[i]*(1.12 if mh[i]>45 else 1);how='measured'
    else: h=3.4+rnd.random()*2.6 if a<140 else 5+rnd.random()*4;how='guess'
    src[how]+=1
    if first and a>=18: fsrc[how]+=1; mv.append(shapely.distance(g.centroid,G[i].centroid))
    names=[P[q] for q in own[i]]
    kind=0;q=nm[i].lower();c=kc[i] or ''
    if c=='mosque' or 'masjid' in q or 'mushol' in q: kind=1
    elif c=='stadium' or 'gelora bung karno' in q or q.startswith('stadion'): kind=2 if a>9000 else 14
    elif c in('hotel',): kind=6
    elif c in('school','university','government','college','kindergarten') or sk[i]=='education': kind=9
    elif c=='hospital': kind=10
    elif c in('church','cathedral'): kind=11
    elif c=='roof': kind=14
    elif 'mall' in q or 'plaza semanggi' in q or 'grand indonesia' in q: kind=8
    elif c in('apartments',): kind=13
    elif nm[i] and typ(nm[i],None)!=3: kind=typ(nm[i],None)
    if not kind and names:
        cc=collections.Counter(typ(x['names']['primary'],x['basic_category']) for x in names)
        kind=cc.most_common(1)[0][0]
        if kind==1 and a<40: kind=3
        if kind==8 and a<2500: kind=3
        if kind==5 and a>900: kind=3
        if h>24 and kind in(3,4,5,9,12): kind=7
    if first and a>=18: front[0]+=1
    kept[int(i)]=len(B);polys.append(g);B.append([p,h,kind,a,int(i)])
C0=np.array([shapely.centroid(g).coords[0] for g in polys]);RC=satat(C0[:,0],C0[:,1])
# small roofs share their pixel with trees and streets: lift them towards what the eye sees
RC=RC*1.55+18
mv=np.array(mv);print('FRONT row kept',front,'heights',dict(fsrc),'within 2 m of mapped spot',round((mv<2).mean()*100,1),'within 5 m',round((mv<5).mean()*100,1),'moved',shift,'far',big,'heights',dict(src))
S=[]
for (p,h,kind,a,i),c in zip(B,rgb565(RC)):
    q=[(round((x-ox)*4),round(-(y-oy)*4)) for x,y in p]
    x0,z0=q[0]; S+=[len(q)|kind<<8,round(h*10),int(c)]+[x0>>16&0xffff,x0&0xffff,z0>>16&0xffff,z0&0xffff]
    for x,z in q[1:]: S+=[(x-x0)&0xffff,(z-z0)&0xffff]
S=np.array(S,np.uint16)
print('buildings',len(B),dict(collections.Counter(b[2] for b in B)),'towers',sum(b[1]>60 for b in B),'max',max(b[1] for b in B),len(S)*2//1024,'KB')
# --- signs: real names on the wall that faces the street -----------------
def nice(s):
    s=' '.join(s.split());s=s.split(' - ')[0].split(' | ')[0].split(',')[0]
    return s if len(s)<=26 else s[:27].rsplit(' ',1)[0]
wall=[];pole=[];shown=0
def seat(g,seen):
    best=None;p=list(g.exterior.coords)
    p=list(shapely.geometry.polygon.orient(g,1).exterior.coords)
    for (x0,y0),(x1,y1) in zip(p,p[1:]):
        L=math.hypot(x1-x0,y1-y0)
        if L<2.5: continue
        nx,ny=(y1-y0)/L,-(x1-x0)/L;mx,my=(x0+x1)/2,(y0+y1)/2;q=line.interpolate(line.project(Point(mx,my)));vx,vy=q.x-mx,q.y-my;l=math.hypot(vx,vy) or 1
        sc=(nx*vx+ny*vy)/l*min(L,14)-l*.12
        if best is None or sc>best[0]: best=(sc,x0,y0,x1,y1,L,nx,ny)
    return best
for i,pl in own.items():
    if i not in kept: continue
    g=polys[kept[i]];b=B[kept[i]];h=b[1];s=seat(g,0)
    if s is None: continue
    _,x0,y0,x1,y1,L,nx,ny=s;seen=set();L0=[]
    for a_ in sorted(pl,key=lambda q:-P[q]['confidence']):
        t0=nice(P[a_]['names']['primary']);key=t0.lower()[:9]
        if key in seen or not t0.isprintable() or len(t0)<2: continue
        seen.add(key);L0.append((a_,t0))
    dline=line.distance(g)
    if dline>38 and L0 and dline<110:  # set back: its sign stands at the roadside
        a_,t0=L0[0];pole.append((pg[a_] if 0 else shapely.centroid(g),t0,typ(t0,P[a_]['basic_category']),P[a_]['confidence']));
    n1=max(1,int(L/3.6));rows=1 if h<6 else 2 if h<11 else 3
    use=L0[:min(n1*rows,12)]
    use.sort(key=lambda q:(pg[q[0]].x-x0)*(x1-x0)+(pg[q[0]].y-y0)*(y1-y0))
    per=math.ceil(len(use)/rows) if len(use)>n1 else max(1,len(use))
    for j,(a_,t0) in enumerate(use):
        r,c=divmod(j,per);m=min(per,len(use)-r*per);ww=min(L/m*.88,7 if h<20 else 10);u=(c+.5)/m
        wall.append([round((x0+(x1-x0)*u+nx*.12-ox)*10),round(-(y0+(y1-y0)*u+ny*.12-oy)*10),round(math.atan2(nx,-ny)*100),round(ww*10),r,typ(t0,P[a_]['basic_category']),t0])
free=[a_ for a_ in range(len(P)) if not any(a_ in v for v in ())]
hung=set(a for v in own.values() for a in v)
for a_ in range(len(P)):
    if a_ not in hung: t0=nice(P[a_]['names']['primary']);pole.append((pg[a_],t0,typ(t0,P[a_]['basic_category']),P[a_]['confidence']))
pole.sort(key=lambda q:-q[3]);PO=[];used=[]
for g,t0,ty,c in pole:
    pr=line.project(g);q0=line.interpolate(max(0,pr-2));q1=line.interpolate(pr+2);side=1 if (q1.x-q0.x)*(g.y-q0.y)-(q1.y-q0.y)*(g.x-q0.x)>0 else -1
    if any(abs(pr-u)<16 and s==side for u,s in used) or ty==1 or not t0.isprintable(): continue
    used.append((pr,side));PO.append([round(pr),side,ty,t0])
print('places',len(P),'on walls',len(wall),'at roadside',len(PO))
# --- streets, flyovers, bridges, water ------------------------------------
from shapely.ops import substring
W=dict(motorway=11,trunk=9,primary=9,secondary=7.5,tertiary=6.5,unclassified=5,residential=4.6,living_street=3.6,service=3.8,track=2.8,pedestrian=4)
loc=lambda g:[v for x,y in g.coords for v in(round((x-ox)*2),round(-(y-oy)*2))]
streets=[];decks=[];foot=[]
buf={r:line.buffer(r) for r in(5,8,14,330,420,500)}
R0=pq.read_table(n+'_roads.parquet',columns=['geometry','class','road_flags','level_rules','subtype','names','subclass']);rg=transform(from_wkb(R0['geometry'].to_numpy(zero_copy_only=False)),lambda c:c*K);rd=shapely.distance(rg,line)
_s=np.where(rd<260)[0];R0=R0.take(_s);rg=rg[_s];rd=rd[_s];R0=R0.to_pylist();near2=line.buffer(210)
def parts(g): return [q for q in getattr(g,'geoms',[g]) if q.geom_type=='LineString' and q.length>1]
for i in np.where(rd<260)[0]:
    r=R0[i];c=r['class'];g=rg[i]
    br=[f['between'] or [0,1] for f in r['road_flags'] or [] if 'is_bridge' in (f['values'] or [])]; tun=any('is_tunnel' in (f['values'] or []) for f in r['road_flags'] or [])
    rail=r['subtype']=='rail'
    if c in('footway','steps','path') :
        if br and g.intersects(line) and c!='steps' or (br and 'Penyeberangan' in str((r['names'] or {}).get('primary'))): foot.append(g)
        continue
    if rail:
        if c in('light_rail',) and not tun:
            for q in parts(g.intersection(buf[500]).simplify(1)): decks.append([2,2]+loc(q))
        continue
    if c not in W or tun: continue
    lev=[(l['between'] or [0,1],l['value']) for l in r['level_rules'] or [] if (l['value'] or 0)>0]
    if (lev or br) and c in('motorway','trunk','primary','secondary'):
        spans=sorted(x[0] for x in lev) or br;a0,a1=min(x[0] for x in spans),max(x[1] for x in spans)
        q=substring(g,a0,a1,normalized=True)
        if q.length>25 and not q.within(buf[14]):
            mx=max([l[1] for l in lev] or [1])
            for z_ in parts(q.intersection(buf[420])): decks.append([min(3,mx),round(W[c])]+loc(z_.simplify(.8)))
        g=shapely.geometry.MultiLineString([x for x in(substring(g,0,a0,normalized=True),substring(g,a1,1,normalized=True)) if x.geom_type=='LineString' and x.length>2])
    # the ridden road itself is drawn separately
    for q in parts(g.intersection(near2)):
        pts=[q.interpolate(f,normalized=True) for f in np.linspace(0,1,9)]
        near_=[line.distance(p)<eps(line.project(p))+(3 if not jak else 7) for p in pts]
        if sum(near_)>=7: continue
        q2=q.difference(buf[5 if not jak else 8])
        for z_ in parts(q2):
            if z_.length<6: continue
            if line.distance(z_)>eps(line.project(z_.centroid))+22 and c in('track',): continue
            streets.append([round(W[c]*2)]+loc(z_.simplify(.6)))
obj=[]
I=pq.read_table(n+'_infra.parquet',columns=['geometry','class','names','subtype']);ig=transform(from_wkb(I['geometry'].to_numpy(zero_copy_only=False)),lambda c:c*K);idd=shapely.distance(ig,line);_s=np.where(idd<30)[0];I=I.take(_s);ig=ig[_s];idd=idd[_s];last={}
for i in np.argsort([line.project(shapely.centroid(g)) for g in ig]):
    c=I['class'][int(i)].as_py();d=idd[i];cc=shapely.centroid(ig[i]);pr=line.project(cc);ty=dict(crossing=0,traffic_signals=1,bus_stop=2).get(c)
    if ty is None or d>(3 if ty==0 and not jak else 14 if ty==0 else 26): continue
    q0=line.interpolate(max(0,pr-2));q1=line.interpolate(pr+2);side=1 if (q1.x-q0.x)*(cc.y-q0.y)-(q1.y-q0.y)*(cc.x-q0.x)>0 else -1
    if pr-last.get((ty,side if ty else 0),-99)<(14 if ty!=1 else 40): continue
    last[(ty,side if ty else 0)]=pr; obj.append([ty,round(pr),side,(I['names'][int(i)].as_py() or {}).get('primary') or '' if ty==2 else ''])
fb=[]
for g in foot:
    x=g.intersection(line) if g.intersects(line) else None
    pr=line.project(shapely.centroid(x) if x is not None else g.centroid)
    if x is None and line.distance(g)>20: continue
    if all(abs(pr-u)>45 for u in fb): fb.append(pr); obj.append([3,round(pr),0,''])
# clusters at junctions
wat=[];cr=[]
Wt=pq.read_table(n+'_water.parquet',columns=['geometry','class','names']);wg=transform(from_wkb(Wt['geometry'].to_numpy(zero_copy_only=False)),lambda c:c*K)
WW={'Kanal Banjir Barat':44,'Kali Krukut':12,'Kali Grogol':9,'Cideng':9,'Ciliwung':11}
_s=np.where(shapely.distance(wg,line)<200)[0];Wt=Wt.take(_s);wg=wg[_s]
for g,c,m in zip(wg,Wt['class'].to_pylist(),Wt['names'].to_pylist()):
    if g.geom_type!='LineString' or c not in('river','stream','canal') or line.distance(g)>200: continue
    if c=='stream' and not g.intersects(line): continue
    ww=WW.get((m or {}).get('primary'),8 if c!='stream' else 5)
    for q in parts(g.intersection(buf[330])): wat.append([ww*2]+loc(q.simplify(1.5)))
print('streets',len(streets),round(sum(1 for _ in streets)),'decks',len(decks),'foot',len(fb),'obj',collections.Counter(o[0] for o in obj),'water',len(wat))
if jak:
    for i,q in enumerate(nm):
        if 0 and q in('Wisma 46','Wisma BNI 46','BNI','Menara BCA','Autograph Tower','Thamrin Nine') : print('ICON',q,round(C0[kept[i]][0]-ox) if i in kept else None,hh[i],ar[i])
icons=[[q,kept[i]] for i,q in enumerate(nm) if i in kept and q in('Wisma 46','Menara BCA','Autograph Tower') and hh[i]>150]
print(icons)
extra=json.dumps(dict(icons=icons,signs=wall,poles=PO,streets=streets,decks=decks,objects=obj,water=wat),separators=(',',':'),ensure_ascii=False).encode()
print('extra',len(extra)//1024,'KB')
def zig2(a,q):
    v=Q(a,q); v=np.concatenate([v[:,:1],np.diff(v,axis=1)],1) # each row: first value, then steps
    return v.astype(np.int16)
sec=[zig2(A,.1 if not jak else .1).tobytes(),zig2(F,1).tobytes(),C.tobytes(),S.tobytes(),rgb565(ground).astype(np.uint16).tobytes(),extra]
head=json.dumps(dict(near=near,far=far,land=cg,sizes=[len(x) for x in sec])).encode(); head+=b' '*(-(len(head)+4)%8)
blob=struct.pack('<I',len(head))+head
for x in sec: blob+=x+b'\0'*(-len(x)%8)
z=gzip.compress(blob,9,mtime=0); open(f'{out}/{n}.bin','wb').write(z); print('file',len(z)//1024,'KB; line',len(meta['geo'])//1024,'KB')
json.dump(meta,open(f'{out}/{n}.json','w'),separators=(',',':'))
