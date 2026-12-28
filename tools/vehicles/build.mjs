// Turns downloaded vehicle models into small, uniform game models: hidden parts removed, simplified to three
// levels of detail, colours in the vertices, the few textures in one shared picture.
// Usage: node build.mjs <folder with .glb> <lo.bin> <hi.bin> <atlas.webp>   (needs the packages imported below)
// CACHE=<folder> keeps finished models; ONLY=innova,vario does some of them (to fill the cache in parallel).
import {NodeIO} from '@gltf-transform/core';import {ALL_EXTENSIONS} from '@gltf-transform/extensions';import draco from 'draco3dgltf';import {MeshoptDecoder,MeshoptSimplifier as S,MeshoptEncoder as En} from 'meshoptimizer';import sharp from 'sharp';import fs from 'fs';import {gzipSync} from 'zlib';
const [,,dir,outLo,outHi,outTex]=process.argv;
// len = real length (m); yaw turns the front to +z; paint = materials that take the instance colour; tex = kept at this size
const car=[8000,3000,700],bike=[8000,2600,420];
const M=[
 ['innova','kijang_innova',{len:4.58,yaw:0,paint:/^pAINT/i,lod:car}],
 ['krista','kijang_krista',{len:4.4,yaw:0,paint:/PRIMER/,lod:car}],
 ['karimun','suzuki_karimun_kotak',{len:3.4,yaw:0,paint:/^paint/,lod:car}],
 ['xenia','taksi_xenia',{len:4.12,yaw:0,paint:/Warna/,skip:/Material.023/,lod:car}],
 ['hiace','toyota_hiace_2013',{len:4.84,yaw:0,paint:/^base/,skip:/BADGE/,lod:car}],
 ['carry','suzuki_carry_minivan',{len:3.3,yaw:45,paint:/S_Boya/,lod:[8000,3400,1500]}],
 ['kijangpu','kijang_pickup',{len:4.4,yaw:0,paint:/Material.015/,skip:/Material.003/,lod:car}],
 ['l300','l300_pickup',{len:4.2,yaw:0,paint:/^Material$/,lod:[2886,2886,700]}],
 ['vario','honda_vario',{len:1.92,yaw:0,tex:320,lod:[1354,1354,420]}],
 ['pcx','honda_pcx_160',{len:1.93,yaw:90,paint:/^Body/,skip:/logo|Placa|Log/,lod:[8000,3000,600]}],
 ['mxking','yamaha_mx_king_150',{len:1.97,yaw:0,tex:128,lod:bike}],
 ['vespa','vespa_klasik',{len:1.77,yaw:0,paint:/LegoPlastic/,lod:bike}],
 ['bakso','zz_gerobak_bakso',{len:1.6,yaw:0,mute:.45,tex:256,lod:[1980,1980,340]}],
 ['lapak','zz_lapak_pasar',{len:1.5,yaw:0,mute:.45,tex:256,lod:[5480,2600,500]}],
 ['cub','honda_super_cub',{len:1.83,yaw:0,tex:384,lod:bike}],
];
await Promise.all([MeshoptDecoder.ready,S.ready,En.ready]);
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'draco3d.decoder':await draco.createDecoderModule(),'meshopt.decoder':MeshoptDecoder});
const only=process.env.ONLY?.split(',');
const AT=1024;const atlas=Buffer.alloc(AT*AT*3,255);let ax=8,ay=0,row=0;const shelf=[];
async function place(img,size){const k=img;const m=await sharp(Buffer.from(img)).metadata();const s=size/Math.max(m.width,m.height),w=Math.max(4,Math.round(m.width*s)),h=Math.max(4,Math.round(m.height*s));
 if(ax+w+4>AT){ax=0;ay+=row;row=0}if(ay+h+4>AT)return null;const px=await sharp(Buffer.from(img)).flatten({background:'#777'}).toColourspace('srgb').removeAlpha().resize(w,h,{fit:'fill'}).raw().toBuffer();
 for(let y=-2;y<h+2;y++)for(let x=-2;x<w+2;x++){const X=ax+2+x,Y=ay+2+y;if(X<0||Y<0||X>=AT||Y>=AT)continue;const q=(Math.min(h-1,Math.max(0,y))*w+Math.min(w-1,Math.max(0,x)))*3;px.copy(atlas,(Y*AT+X)*3,q,q+3)}
 const r=[(ax+2)/AT,(ay+2)/AT,w/AT,h/AT];ax+=w+4;row=Math.max(row,h+4);return r}
const lin=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const models=[];
for(const [id,file,o0] of M){if(only&&!only.includes(id))continue;const o=o0;
 const doc=await io.read(`${dir}/${file}.glb`);const P=[],N=[],C=[],K=[],U=[];const cache=new Map();
 const tx=async(t)=>{if(!t)return null;let c=cache.get(t);if(!c){const im=t.getImage();const {data,info}=await sharp(Buffer.from(im)).ensureAlpha().raw().toBuffer({resolveWithObject:true});c={data,w:info.width,h:info.height,reg:o.tex?await place(im,Math.min(o.tex,Math.max(info.width,info.height))):null};cache.set(t,c)}return c};
 for(const node of doc.getRoot().listNodes()){const me=node.getMesh();if(!me)continue;const w=node.getWorldMatrix();
  for(const p of me.listPrimitives()){if(p.getMode()!==4)continue;const m=p.getMaterial(),nm=m?.getName()||'';const f=m?m.getBaseColorFactor():[.6,.6,.6,1];if(o.skip?.test(nm)||(f[3]<.3&&m.getAlphaMode()==='BLEND'))continue;
   const pos=p.getAttribute('POSITION'),nor=p.getAttribute('NORMAL'),uv=p.getAttribute('TEXCOORD_0'),ix=p.getIndices(),vc=p.getAttribute('COLOR_0');const t=await tx(m?.getBaseColorTexture());
   const n=ix?ix.getCount():pos.getCount();const met=m?m.getMetallicFactor():0,rou=m?m.getRoughnessFactor():1;const trans=m?.getAlphaMode()==='BLEND'&&f[3]<.99;
   let fits=!!(t?.reg&&uv);if(fits)for(let i=0;i<uv.getCount();i++){const e=uv.getElement(i,[]);if(e[0]<-.02||e[0]>1.02||e[1]<-.02||e[1]>1.02){fits=false;break}}
   const lum=f[0]*.3+f[1]*.6+f[2]*.1;const paint=o.paint?.test(nm);const cls=paint?1:trans||/glass|kaca|window|wind/i.test(nm)?2:/chrom|crome|krom|silver|rim|vleg|alumin|metal|steel/i.test(nm)||(met>.6&&rou<.45&&lum>.25)?3:0;
   const base=[...f];
   for(let i=0;i+2<n;i+=3){const vs=[0,1,2].map(k=>ix?ix.getScalar(i+k):i+k);const q=vs.map(v=>{const a=pos.getElement(v,[]);return[w[0]*a[0]+w[4]*a[1]+w[8]*a[2]+w[12],w[1]*a[0]+w[5]*a[1]+w[9]*a[2]+w[13],w[2]*a[0]+w[6]*a[1]+w[10]*a[2]+w[14]]});
    const fl=(w[0]*(w[5]*w[10]-w[6]*w[9])-w[4]*(w[1]*w[10]-w[2]*w[9])+w[8]*(w[1]*w[6]-w[2]*w[5]))<0;const ord=fl?[0,2,1]:[0,1,2];
    const e1=q[1].map((x,k)=>x-q[0][k]),e2=q[2].map((x,k)=>x-q[0][k]);const fn=[e1[1]*e2[2]-e1[2]*e2[1],e1[2]*e2[0]-e1[0]*e2[2],e1[0]*e2[1]-e1[1]*e2[0]].map(x=>fl?-x:x);
    for(const k of ord){const v=vs[k];P.push(...q[k]);let c=nor?nor.getElement(v,[]):null;if(c){c=[w[0]*c[0]+w[4]*c[1]+w[8]*c[2],w[1]*c[0]+w[5]*c[1]+w[9]*c[2],w[2]*c[0]+w[6]*c[1]+w[10]*c[2]]}else c=[...fn];const l=Math.hypot(...c)||1;N.push(c[0]/l,c[1]/l,c[2]/l);
     let col=base.slice(0,3);if(vc){const e=vc.getElement(v,[]);col=col.map((x,j)=>x*e[j])}let u=[4/AT,4/AT];
     if(t&&uv){const e=uv.getElement(v,[]);if(fits)u=[t.reg[0]+Math.min(1,Math.max(0,e[0]))*t.reg[2],t.reg[1]+Math.min(1,Math.max(0,e[1]))*t.reg[3]];else{const g=x=>((x%1)+1)%1;const X=Math.min(t.w-1,g(e[0])*t.w|0),Y=Math.min(t.h-1,g(e[1])*t.h|0),z=(Y*t.w+X)*4;col=col.map((x,j)=>x*lin(t.data[z+j]/255))}}
     if(o.mute){const g=col[0]*.3+col[1]*.6+col[2]*.1;col=col.map(x=>(x+(g-x)*o.mute)*.72)}let cl=cls;if(paint&&!fits)col=[.8,.8,.8];if(cls===2){col=col.map(x=>Math.min(x,.05)*.6+.004)}C.push(...col);U.push(...u);K.push(cl)}}}}
 // size, turn, stand on the ground
 const nv=P.length/3;const med=(a)=>{const s=[...a].sort((x,y)=>x-y);return s};
 if(o.pitch){for(let i=0;i<nv;i++)for(const A of[P,N]){const y=A[i*3+1],z=A[i*3+2];A[i*3+1]=z*o.pitch;A[i*3+2]=-y*o.pitch}}
 const yw=(o.yaw||0)*Math.PI/180,c=Math.cos(yw),s=Math.sin(yw);for(let i=0;i<nv;i++)for(const A of[P,N]){const x=A[i*3],z=A[i*3+2];A[i*3]=x*c+z*s;A[i*3+2]=-x*s+z*c}
 const q=[0,1,2].map(k=>{const a=Float64Array.from({length:nv},(_,i)=>P[i*3+k]).sort();const lo=a[nv*.002|0],hi=a[nv*.998|0],g=(hi-lo)*.06;return[Math.max(a[0],lo-g),Math.min(a[nv-1],hi+g)]});
 const keep=[];for(let t=0;t<nv;t+=3){let ok=true;for(let v=t;v<t+3;v++)for(let k=0;k<3;k++)if(P[v*3+k]<q[k][0]-1e-9||P[v*3+k]>q[k][1]+1e-9)ok=false;if(ok)keep.push(t)}
 const sc=o.len/(q[2][1]-q[2][0]),mx=(q[0][0]+q[0][1])/2,mz=(q[2][0]+q[2][1])/2;for(let i=0;i<nv;i++){P[i*3]=(P[i*3]-mx)*sc;P[i*3+1]=(P[i*3+1]-q[1][0])*sc;P[i*3+2]=(P[i*3+2]-mz)*sc}
 // what can be seen from outside
 const R=640,seen=new Uint8Array(nv/3),z=new Float32Array(R*R),idb=new Int32Array(R*R),ext=o.len*.62;
 for(let a=0;a<30;a++){const az=a*2.399963,el=Math.asin(-.12+1.1*((a+.5)/30));const F=[Math.cos(el)*Math.sin(az),Math.sin(el),Math.cos(el)*Math.cos(az)],Rr=[Math.cos(az),0,-Math.sin(az)],Uu=[F[1]*Rr[2]-F[2]*Rr[1],F[2]*Rr[0]-F[0]*Rr[2],F[0]*Rr[1]-F[1]*Rr[0]];z.fill(-1e9);idb.fill(-1);const hy=(q[1][1]-q[1][0])*sc/2;
  const pr=v=>{const x=P[v*3],y=P[v*3+1]-hy,w=P[v*3+2];return[(x*Rr[0]+w*Rr[2])/ext*R/2+R/2,(x*Uu[0]+y*Uu[1]+w*Uu[2])/ext*R/2+R/2,x*F[0]+y*F[1]+w*F[2]]};
  for(const t of keep){const A=pr(t),B=pr(t+1),D=pr(t+2);const ar=(B[0]-A[0])*(D[1]-A[1])-(B[1]-A[1])*(D[0]-A[0]);if(Math.abs(ar)<1e-9)continue;const x0=Math.max(0,Math.floor(Math.min(A[0],B[0],D[0]))),x1=Math.min(R-1,Math.ceil(Math.max(A[0],B[0],D[0]))),y0=Math.max(0,Math.floor(Math.min(A[1],B[1],D[1]))),y1=Math.min(R-1,Math.ceil(Math.max(A[1],B[1],D[1])));
   let any=false;for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){const u=((B[0]-x)*(D[1]-y)-(B[1]-y)*(D[0]-x))/ar,v=((D[0]-x)*(A[1]-y)-(D[1]-y)*(A[0]-x))/ar,w=1-u-v;if(u<0||v<0||w<0)continue;any=true;const d=u*A[2]+v*B[2]+w*D[2];if(d>z[y*R+x]){z[y*R+x]=d;idb[y*R+x]=t/3}}
   if(!any){const x=Math.min(R-1,Math.max(0,Math.round((A[0]+B[0]+D[0])/3))),y=Math.min(R-1,Math.max(0,Math.round((A[1]+B[1]+D[1])/3))),d=(A[2]+B[2]+D[2])/3;if(d>z[y*R+x]){z[y*R+x]=d;idb[y*R+x]=t/3}}}
  for(const t of idb)if(t>=0)seen[t]=1}
 const T=keep.filter(t=>seen[t/3]);
 // both sides: faces turned away from every camera that saw them are common in hobby models, so flip to agree with the normal
 const F=T.length*3,V=new Float32Array(F*12);let j=0;for(const t of T)for(let v=t;v<t+3;v++){V.set([Math.round(P[v*3]*1e4)/1e4,Math.round(P[v*3+1]*1e4)/1e4,Math.round(P[v*3+2]*1e4)/1e4,Math.round(N[v*3]*40)/40,Math.round(N[v*3+1]*40)/40,Math.round(N[v*3+2]*40)/40,C[v*3],C[v*3+1],C[v*3+2],K[v],Math.round(U[v*2]*16384)/16384,Math.round(U[v*2+1]*16384)/16384],j*12);j++}
 const map=new Map(),idx=new Uint32Array(F),vert=[];for(let i=0;i<F;i++){const k=V.subarray(i*12,i*12+12).join();let v=map.get(k);if(v===undefined){v=vert.length/12;map.set(k,v);for(let e=0;e<12;e++)vert.push(V[i*12+e])}idx[i]=v}
 const vf=new Float32Array(vert),vn=vf.length/12,pp=new Float32Array(vn*3),at=new Float32Array(vn*9);for(let i=0;i<vn;i++){pp.set(vf.subarray(i*12,i*12+3),i*3);at.set([vf[i*12+3],vf[i*12+4],vf[i*12+5],Math.sqrt(vf[i*12+6]),Math.sqrt(vf[i*12+7]),Math.sqrt(vf[i*12+8]),vf[i*12+9],vf[i*12+10]*3,vf[i*12+11]*3],i*9)}
 // keep, for each level, the simplification whose pictures are closest to the original
 const hyy=(q[1][1]-q[1][0])*sc/2;const views=[[.7,.25],[2.4,.25],[3.9,.25],[5.5,.25],[1.57,.05],[0,.05],[3.14,.05],[.4,1.1]];
 const shot=(ids,R,want)=>{const out=[];const big=Math.max(o.len,2*hyy)*.6;for(const[az,el]of views){const F=[Math.cos(el)*Math.sin(az),Math.sin(el),Math.cos(el)*Math.cos(az)],Rr=[Math.cos(az),0,-Math.sin(az)],Uu=[F[1]*Rr[2]-F[2]*Rr[1],F[2]*Rr[0]-F[0]*Rr[2],F[0]*Rr[1]-F[1]*Rr[0]];const z=new Float32Array(R*R).fill(-1e9),im=new Float32Array(R*R*3).fill(.55);const id=want?new Int32Array(R*R).fill(-1):null;
  const X=new Float32Array(vn),Y=new Float32Array(vn),Z=new Float32Array(vn);for(let i=0;i<vn;i++){const x=pp[i*3],y=pp[i*3+1]-hyy,w=pp[i*3+2];X[i]=((x*Rr[0]+w*Rr[2])/big+1)*R/2;Y[i]=((x*Uu[0]+y*Uu[1]+w*Uu[2])/big+1)*R/2;Z[i]=x*F[0]+y*F[1]+w*F[2]}
  for(let t=0;t<ids.length;t+=3){const a=ids[t],b=ids[t+1],c=ids[t+2];const ar=(X[b]-X[a])*(Y[c]-Y[a])-(Y[b]-Y[a])*(X[c]-X[a]);if(Math.abs(ar)<1e-7)continue;const x0=Math.max(0,Math.ceil(Math.min(X[a],X[b],X[c]))),x1=Math.min(R-1,Math.floor(Math.max(X[a],X[b],X[c]))),y0=Math.max(0,Math.ceil(Math.min(Y[a],Y[b],Y[c]))),y1=Math.min(R-1,Math.floor(Math.max(Y[a],Y[b],Y[c])));
   for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){const u=((X[b]-x)*(Y[c]-y)-(Y[b]-y)*(X[c]-x))/ar,v=((X[c]-x)*(Y[a]-y)-(Y[c]-y)*(X[a]-x))/ar,w=1-u-v;if(u<0||v<0||w<0)continue;const d=u*Z[a]+v*Z[b]+w*Z[c],k=y*R+x;if(d<=z[k])continue;z[k]=d;if(id)id[k]=t;const f=e=>u*at[a*9+e]+v*at[b*9+e]+w*at[c*9+e];const nx=f(0),ny=f(1),nz=f(2);const li=.55+.3*Math.abs(nx*.3+ny*.8+nz*.5);const tex=f(7)>.03?1:0;let tu=0,tr=1,tg=1,tb=1;if(tex){const q=(Math.min(AT-1,f(8)/3*AT|0)*AT+Math.min(AT-1,f(7)/3*AT|0))*3;tr=Math.sqrt(lin(atlas[q]/255));tg=Math.sqrt(lin(atlas[q+1]/255));tb=Math.sqrt(lin(atlas[q+2]/255))}im[k*3]=f(3)*li*tr;im[k*3+1]=f(4)*li*tg;im[k*3+2]=f(5)*li*tb}}
  out.push(want?{im,id}:im)}return out};
 const cf=process.env.CACHE&&`${process.env.CACHE}/${id}-${idx.length}-${o.lod}.json`,had=cf&&fs.existsSync(cf);const lods=had?JSON.parse(fs.readFileSync(cf)).map(a=>Uint32Array.from(a)):[];for(let L=0;L<3&&!had;L++){const goal=o.lod[L]*3;let r=idx;if(r.length>goal){const R=[300,170,70][L];const ref=shot(idx,R);
  // small or hidden parts only waste triangles from further away
  const cnt=new Uint16Array(idx.length/3);for(const v of shot(idx,[640,360,170][L],true))for(const t of v.id)if(t>=0)cnt[t/3]++;const cut=[];for(let t=0;t<idx.length;t+=3)if(cnt[t/3])cut.push(idx[t],idx[t+1],idx[t+2]);const thin=Uint32Array.from(cut);
  let best=null,score=1e9,who='';const W=(n,c,k,u)=>[n,n,n,c,c,c,k,u,u];const T=[];for(const [sn,src] of [['all',idx],['thin',thin]])for(const w of [W(.25,1,.6,2),W(.1,.5,.3,.6),W(.04,.25,.1,.3),W(.02,.1,.05,.1)])for(const f of [[],['Prune'],['Permissive'],['Permissive','Prune']])T.push([sn+' '+w[0]+' '+f,()=>S.simplifyWithAttributes(src,pp,3,at,9,w,null,Math.min(goal,src.length),.3,f)[0]]);
  for(const sn of [idx,thin])T.push(['sloppy',()=>S.simplifySloppy(sn,pp,3,null,Math.min(goal,sn.length),.3)[0]]);
  for(const [n,t] of T){const q=t();if(q.length>goal*1.12||q.length<goal*.2)continue;let e=0;shot(q,R).forEach((im,k)=>{for(let i=0;i<im.length;i++){const d=im[i]-ref[k][i];e+=d*d}});if(e<score){score=e;best=q;who=n}}
  if(!best){best=S.simplifySloppy(thin,pp,3,null,Math.min(goal,thin.length),1)[0];who='fallback'}console.log('   ',id,L,best.length/3,who,(Math.sqrt(score/(R*R*3*views.length))).toFixed(4));r=best}lods.push(r)}
 if(cf&&!had)fs.writeFileSync(cf,JSON.stringify(lods.map(l=>[...l])));
 const box=[0,1,2].map(k=>{let a=1e9,b=-1e9;for(const i of lods[1]){a=Math.min(a,pp[i*3+k]);b=Math.max(b,pp[i*3+k])}return+(b-a).toFixed(2)});
 console.log(id.padEnd(9),'raw',nv/3|0,'seen',T.length,'lods',lods.map(l=>l.length/3).join('/'),'size',box.join('x'));models.push({id,vf,lods,box})}
const pack=(sel,out)=>{const head=[],bufs=[];let o=0;const add=b=>{const at=o;bufs.push(b);o+=b.length;const pad=(4-o%4)%4;if(pad){bufs.push(Buffer.alloc(pad));o+=pad}return at};
 for(const m of models)for(const L of sel){const [remap,n]=En.reorderMesh(Uint32Array.from(m.lods[L]),true,true);void 0;const src=Uint32Array.from(m.lods[L]);const mm=new Map(),order=[],ix=new Uint16Array(src.length);src.forEach((v,i)=>{let k=mm.get(v);if(k===undefined){k=order.length;mm.set(v,k);order.push(v)}ix[i]=k});if(order.length>65535)throw m.id;
  const p=new Int16Array(order.length*3),nn=new Int8Array(order.length*3),c=new Uint8Array(order.length*4),u=new Uint16Array(order.length*2);const q=8/32767;order.forEach((v,i)=>{const e=m.vf.subarray(v*12,v*12+12);for(let k=0;k<3;k++){p[i*3+k]=Math.round(e[k]/q);nn[i*3+k]=Math.round(e[3+k]*127);c[i*4+k]=Math.round(Math.sqrt(Math.min(1,Math.max(0,e[6+k])))*255)}c[i*4+3]=e[9];u[i*2]=Math.round(e[10]*65535);u[i*2+1]=Math.round(e[11]*65535)});
  const B=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength);const split=(a,w)=>{const o=new a.constructor(a.length),n=a.length/w;for(let k=0;k<w;k++)for(let i=0;i<n;i++)o[k*n+i]=a[i*w+k];return o};
  head.push({id:m.id,lod:L,size:m.box,nv:order.length,ni:ix.length,p:add(B(split(p,3))),n:add(B(split(nn,3))),c:add(B(split(c,4))),u:add(B(split(u,2))),i:add(B(ix))})}
 let h=Buffer.from(JSON.stringify(head));h=Buffer.concat([h,Buffer.alloc((4-(h.length%4))%4,32)]);const l=Buffer.alloc(4);l.writeUInt32LE(h.length);const z=gzipSync(Buffer.concat([l,h,...bufs]),{level:9});fs.writeFileSync(out,z);console.log(out,z.length>>10,'KB')};
pack([1,2],outLo);pack([0],outHi);await sharp(atlas,{raw:{width:AT,height:AT,channels:3}}).webp({quality:82}).toFile(outTex);console.log('atlas',fs.statSync(outTex).size>>10,'KB used rows',ay+row);
