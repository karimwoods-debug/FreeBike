"""Cloud-free 10 m colour picture from Copernicus Sentinel-2, median of up to 26 dry-season scenes. Usage: satellite.py puncak YT,YU | jakarta XU"""
import sys,re,json,urllib.request as u,numpy as np,rasterio
from rasterio.windows import from_bounds
from rasterio.warp import transform_bounds,reproject,Resampling
from concurrent.futures import ThreadPoolExecutor as T
from PIL import Image
n=sys.argv[1];bb=dict(puncak=(106.83,-6.75,107.02,-6.62),jakarta=(106.77,-6.36,106.85,-6.15))[n]
L='https://sentinel-cogs.s3.us-west-2.amazonaws.com/'
def ls(p):return re.findall('<Prefix>([^<]*/)</Prefix>',u.urlopen(L+'?list-type=2&delimiter=/&prefix='+p,timeout=20).read().decode())[1:]
tiles=sys.argv[2].split(',');sc=[]
with T(16) as e:
    for r in e.map(ls,[f'sentinel-s2-l2a-cogs/48/M/{t}/{y}/{m}/' for t in tiles for y in(2023,2024,2025) for m in range(5,11)]):sc+=r
def meta(p):
    try:
        i=p.rstrip('/').split('/')[-1];j=json.load(u.urlopen(L+p+i+'.json',timeout=20));return j['properties']['eo:cloud_cover'],p
    except Exception:return 999,p
with T(24) as e:M=sorted(e.map(meta,sc))
M=[m for m in M if m[0]<60][:26];print(len(sc),M[:4])
b=transform_bounds('EPSG:4326','EPSG:32748',*bb);W=int((b[2]-b[0])/10);H=int((b[3]-b[1])/10);tr=rasterio.transform.from_origin(b[0],b[3],10,10)
def rd(m):
    out=np.zeros((4,H,W),np.uint8)
    with rasterio.open('/vsicurl/'+L+m[1]+'TCI.tif') as d:
        w=from_bounds(*b,d.transform);a=d.read(window=w,boundless=True);
        out[:3]=a[:,:H,:W]
    with rasterio.open('/vsicurl/'+L+m[1]+'SCL.tif') as d:
        w=from_bounds(*b,d.transform);out[3]=d.read(1,window=w,boundless=True,out_shape=(H,W),resampling=Resampling.nearest)
    return out
def safe(m):
    try:return rd(m)
    except Exception as x:print(str(x)[:100])
with T(13) as e:A=np.stack([a for a in e.map(safe,M) if a is not None]).astype(np.float32)
bad=(np.isin(A[:,3],[0,1,3,8,9,10]))|(A[:,:3].min(1)<1)
V=A[:,:3].copy();V[np.repeat(bad[:,None],3,1)]=np.nan;med=np.nanmedian(V,0);med=np.where(np.isfinite(med),med,np.nanmedian(med))
np.savez_compressed(f'{n}_s2.npz',rgb=med.astype(np.uint8),b=np.array(b));Image.fromarray(med.transpose(1,2,0).astype(np.uint8)).save(f'{n}_s2.png');print(n,A.shape,'valid',(~bad).sum(0).min())
