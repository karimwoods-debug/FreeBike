import math,urllib.request,os
from concurrent.futures import ThreadPoolExecutor
def xy(lon,lat,z): n=2**z; return int((lon+180)/360*n), int((1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2*n)
jobs=[]
os.makedirs('dem',exist_ok=True)
for z,b in ((13,(106.80,-6.83,107.08,-6.58)),(13,(106.72,-6.38,106.90,-6.13)),(11,(106.55,-7.05,107.3,-6.35))):
    x0,y0=xy(b[0],b[3],z);x1,y1=xy(b[2],b[1],z)
    jobs+=[(z,x,y) for x in range(x0,x1+1) for y in range(y0,y1+1)]
def g(j):
    f='dem/%d_%d_%d.png'%j
    if not os.path.exists(f): open(f,'wb').write(urllib.request.urlopen('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/%d/%d/%d.png'%j,timeout=30).read())
with ThreadPoolExecutor(12) as e: list(e.map(g,jobs))
print(len(jobs),'tiles')
