"""Measured building heights near the road, from Google Open Buildings 2.5D Temporal (June 2023). Usage: heights.py puncak|jakarta"""
import json,sys,numpy as np,pyarrow.parquet as pq,shapely,rasterio
from rasterio.warp import transform as tf
from rasterio.windows import Window
from shapely.geometry import LineString
from concurrent.futures import ThreadPoolExecutor as T
n=sys.argv[1];P='/vsicurl/https://storage.googleapis.com/open-buildings-temporal-data/v1/geotiffs/2e69c_2023_06_30/tile_'
TT=dict(puncak=['H7h0atRHHOc','QafY7jlcXA8','HKjhaotpm0k','CJX21CODChU','-0kJ6WFAo-c'],jakarta=['JDbRGh8s2A8','dl6qyiOUkg0','tr3a4ZX8GvY','gaeG_wFBXkg'])[n]
R=json.load(open(f'{n}_route.json'));k=R['k'];line=LineString([p for e in R['edges'] for p in e['geo']])
t=pq.read_table(f'{n}_bld.parquet',columns=['id','geometry','height']);g0=shapely.from_wkb(np.array(t['geometry'].to_pylist(),object))
d=shapely.distance(shapely.transform(g0,lambda a:a*[k,110574]),line);ix=np.where(d<420)[0]
ids=np.array(t['id'].to_pylist(),object)[ix];G=shapely.transform(g0[ix],lambda a:np.array(tf('EPSG:4326','EPSG:32748',a[:,0],a[:,1])).T)
H=np.full(len(ix),np.nan);PR=np.full(len(ix),np.nan)
B=shapely.bounds(G);cx=(B[:,0]+B[:,2])/2;cy=(B[:,1]+B[:,3])/2
for name in TT:
    with rasterio.open(P+name+'.tif') as ds: tr=ds.transform;bs=ds.block_shapes[0];print(name,bs,ds.overviews(2),ds.dtypes,ds.compression,flush=True)
    col=(cx-tr.c)/tr.a;row=(cy-tr.f)/tr.e;S=512;inn=(col>=0)&(col<25000)&(row>=0)&(row<25000)
    cells={}
    for i in np.where(inn)[0]:cells.setdefault((int(row[i]//S),int(col[i]//S)),[]).append(i)
    import threading;L=threading.local()
    def job(c):
        if not hasattr(L,'d'):L.d=rasterio.open(P+name+'.tif')
        M=60;r0=max(0,c[0][0]*S-M);c0=max(0,c[0][1]*S-M)
        w=Window(c0,r0,min(25000-c0,S+2*M),min(25000-r0,S+2*M));a=L.d.read([2,3],window=w)
        yy,xx=np.mgrid[0:a.shape[1],0:a.shape[2]]
        for i in c[1]:
            b=B[i];j0=max(0,int((b[0]-tr.c)/tr.a)-c0);j1=int((b[2]-tr.c)/tr.a)-c0+1;i0=max(0,int((b[3]-tr.f)/tr.e)-r0);i1=int((b[1]-tr.f)/tr.e)-r0+1
            X,Y=np.meshgrid(tr.c+(np.arange(j0,min(j1,a.shape[2]))+c0+.5)*tr.a,tr.f+(np.arange(i0,min(i1,a.shape[1]))+r0+.5)*tr.e)
            m=shapely.contains_xy(G[i],X,Y);v=a[0,i0:i1,j0:j1][m];
            if v.size:H[i]=np.percentile(v,75);PR[i]=np.median(a[1,i0:i1,j0:j1][m])
    with T(16) as e:list(e.map(job,cells.items()))
    print(name,len(cells),'cells',np.isfinite(H).sum(),flush=True)
json.dump({a:[round(float(h),1),round(float(p),2)] for a,h,p in zip(ids,H,PR) if h==h},open(f'{n}_hgt.json','w'))
kn=np.array([x if x else np.nan for x in t['height'].to_pylist()],float)[ix];m=np.isfinite(kn)&np.isfinite(H)
print(n,len(ix),'got',np.isfinite(H).sum(),'pct',np.nanpercentile(H,[5,25,50,75,95,99]),'known cmp',m.sum());z=np.where(m)[0][:40];print([(kn[i],round(H[i],1)) for i in z])
