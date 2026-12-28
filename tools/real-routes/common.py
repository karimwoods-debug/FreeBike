import math,numpy as np
from PIL import Image
import os
D=os.getcwd() # the folder with the downloads
_c={}
def tile(z,x,y):
    k=(z,x,y)
    if k not in _c:
        a=np.asarray(Image.open(f'{D}/dem/{z}_{x}_{y}.png').convert('RGB')).astype(float); _c[k]=a[...,0]*256+a[...,1]+a[...,2]/256-32768
    return _c[k]
def dem(lon,lat,z=13):
    n=2**z*256; X=(lon+180)/360*n-.5; Y=(1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2*n-.5
    x0,y0=math.floor(X),math.floor(Y); fx,fy=X-x0,Y-y0
    g=lambda x,y: tile(z,x//256,y//256)[y%256,x%256]
    return (g(x0,y0)*(1-fx)+g(x0+1,y0)*fx)*(1-fy)+(g(x0,y0+1)*(1-fx)+g(x0+1,y0+1)*fx)*fy
