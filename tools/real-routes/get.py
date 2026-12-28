import pyarrow.fs as pf, pyarrow.parquet as pq, pyarrow.compute as pc, pyarrow as pa, sys, os, time
from concurrent.futures import ThreadPoolExecutor

theme=sys.argv[1]; name=sys.argv[2]

fs=pf.S3FileSystem(anonymous=True,region='us-west-2',proxy_options=os.environ.get('HTTPS_PROXY'),tls_ca_file_path=os.environ.get('SSL_CERT_FILE',''))
BB={'puncak':(106.82,-6.80,107.06,-6.62),'jakarta':(106.74,-6.36,106.88,-6.15)}
root='overturemaps-us-west-2/release/2026-12-16.0/'+theme
files=[f.path for f in fs.get_file_info(pf.FileSelector(root))]
t0=time.time()
def one(path):
    out=[]
    f=pq.ParquetFile(path,filesystem=fs); md=f.metadata
    ix={md.schema.column(i).path:i for i in range(md.num_columns)}
    for g in range(md.num_row_groups):
        rg=md.row_group(g); s={k:rg.column(ix['bbox.'+k]).statistics for k in('xmin','xmax','ymin','ymax')}
        for n,b in BB.items():
            if s['xmin'].min<=b[2] and s['xmax'].max>=b[0] and s['ymin'].min<=b[3] and s['ymax'].max>=b[1]:
                t=f.read_row_group(g); x=t['bbox'].combine_chunks()
                m=pc.and_(pc.and_(pc.less_equal(x.field('xmin'),b[2]),pc.greater_equal(x.field('xmax'),b[0])),pc.and_(pc.less_equal(x.field('ymin'),b[3]),pc.greater_equal(x.field('ymax'),b[1])))
                out.append((n,t.filter(m)))
    return out
res={'puncak':[],'jakarta':[]}
with ThreadPoolExecutor(24) as ex:
    for r in ex.map(one,files):
        for n,t in r: res[n].append(t)
for n,ts in res.items():
    ts=[t for t in ts if t.num_rows]
    if ts:
        t=pa.concat_tables(ts,promote_options='permissive'); pq.write_table(t,f'{n}_{name}.parquet'); print(name,n,t.num_rows,round(time.time()-t0),'s')
