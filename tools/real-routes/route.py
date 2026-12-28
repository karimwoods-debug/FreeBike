import pyarrow.parquet as pq,networkx as nx,json,math,sys
from shapely import wkb
from shapely.geometry import LineString
from shapely.ops import substring
from common import dem
def build(n):
    G=nx.MultiDiGraph(); pos={}
    k=math.cos(math.radians(-6.5))*111320
    pref={'trunk':1,'primary':1,'secondary':1,'tertiary':1.5,'residential':3,'unclassified':3}
    for r in pq.read_table(n+'_roads.parquet').to_pylist():
        if r['subtype']!='road' or r['class'] not in pref: continue
        g=wkb.loads(r['geometry']); g=LineString([(x*k,y*110574) for x,y in g.coords])
        back=fwd=True
        for a in r['access_restrictions'] or []:
            w=a.get('when') or {}
            if a['access_type']=='denied' and not w.get('mode') and not w.get('during'):
                if w.get('heading')=='backward': back=False
                if w.get('heading')=='forward': fwd=False
        nm=(r['names'] or {}).get('primary'); link=r['subclass']=='link'
        br=any('is_bridge' in (f['values'] or []) for f in r['road_flags'] or [])
        c=sorted(r['connectors'],key=lambda c:c['at'])
        for p,q in zip(c,c[1:]):
            if q['at']<=p['at']: continue
            s=list(substring(g,p['at'],q['at'],normalized=True).coords); L=LineString(s).length
            pos[p['connector_id']]=s[0];pos[q['connector_id']]=s[-1]
            at=dict(L=L,w=L*pref[r['class']]*(1.3 if link else 1),name=nm,cls=r['class'],one=not(back and fwd),br=br,id=r['id'])
            if fwd: G.add_edge(p['connector_id'],q['connector_id'],geo=s,**at)
            if back: G.add_edge(q['connector_id'],p['connector_id'],geo=s[::-1],**at)
    return G,pos,k
def run(n,way):
    G,pos,k=build(n)
    big=max(nx.strongly_connected_components(G),key=len)
    near=lambda lo,la,nm: min((u for u in big if any(nm in (d['name'] or '') for *_,d in G.out_edges(u,data=True))),key=lambda u:(pos[u][0]-lo*k)**2+(pos[u][1]-la*110574)**2)
    pts=[near(*w) for w in way]; E=[]
    for a,b in zip(pts,pts[1:]):
        p=nx.shortest_path(G,a,b,weight='w')
        for u,v in zip(p,p[1:]): E.append(min(G[u][v].values(),key=lambda d:d['w']))
    out=[];last=None;tot=0;seq=[]
    for e in E:
        if not seq or seq[-1][0]!=e['name']: seq.append([e['name'],0,tot,e['cls'],e['one']])
        seq[-1][1]+=e['L'];tot+=e['L']
        out.append(dict(geo=e['geo'],name=e['name'],cls=e['cls'],one=e['one'],br=e['br']))
    json.dump(dict(k=k,edges=out),open(n+'_route.json','w'))
    print(n,round(tot),'m')
    for s in seq: print('  %6.0f %6.0f %s %s %s'%(s[2],s[1],s[0],s[3],'oneway' if s[4] else ''))
    d=0;pr=[]
    for e in out:
        g=e['geo']
        pr.append((round(d/1000,1),round(dem(g[0][0]/k,g[0][1]/110574)))); d+=LineString(g).length
    print(pr[::max(1,len(pr)//25)])
if sys.argv[1]=='puncak': run('puncak',[(106.8495,-6.6565,'Jalan'),(106.9990,-6.7060,'Jalan Raya Puncak')])
else: run('jakarta',[(106.7830,-6.3300,'Jalan Cinere Raya'),(106.7965,-6.2750,'Fatmawati'),(106.8228,-6.1755,'Merdeka Barat')])
