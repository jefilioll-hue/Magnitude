'use strict';
// Boîte aux messages de la famille : textes, vocaux et photos gardés dans Render Key Value (KV_URL), lus par le propriétaire (BOITE_CODE).
const net=require('net'),crypto=require('crypto');
const KV=process.env.KV_URL||'',CODE=process.env.BOITE_CODE||'',VPRIV=process.env.VAPID_PRIV||'';
const ID=/^[a-z0-9-]{8,40}$/, TTL=60*24*3600;
let sock=null,q=[],buf=Buffer.alloc(0);
function parse(b,i){ // RESP
  const e=b.indexOf('\r\n',i); if(e<0)return null; const t=b[i],l=b.toString('utf8',i+1,e); let p=e+2;
  if(t===43)return [l,p]; if(t===45)return [new Error(l),p]; if(t===58)return [Number(l),p];
  if(t===36){const n=+l; if(n<0)return [null,p]; if(b.length<p+n+2)return null; return [b.subarray(p,p+n),p+n+2];}
  if(t===42){const n=+l; if(n<0)return [null,p]; const o=[]; for(let k=0;k<n;k++){const r=parse(b,p); if(!r)return null; o.push(r[0]);p=r[1];} return [o,p];}
  throw new Error('resp');
}
function drop(e){ const w=q; q=[]; buf=Buffer.alloc(0); if(sock){sock.destroy();sock=null;} w.forEach(x=>x[1](e||new Error('kv'))); }
function conn(){ if(sock)return; const u=new URL(KV); sock=net.connect(+u.port||6379,u.hostname); const s=sock; s.setNoDelay(true); s.setKeepAlive(true,30000);
  s.on('data',d=>{ if(s!==sock)return; buf=buf.length?Buffer.concat([buf,d]):d; let i=0; try{ for(;;){ const r=parse(buf,i); if(!r)break; i=r[1]; const w=q.shift(); if(w)r[0] instanceof Error?w[1](r[0]):w[0](r[0]); } }catch(e){return drop(e);} buf=i?buf.subarray(i):buf; });
  s.on('error',e=>{if(s===sock)drop(e);}); s.on('close',()=>{if(s===sock)drop();});
  if(u.password){ kv('AUTH',...(u.username&&u.username!=='default'?[decodeURIComponent(u.username)]:[]),decodeURIComponent(u.password)).catch(()=>{}); } }
function kv(...a){ return new Promise((ok,ko)=>{ const t=setTimeout(()=>{ko(new Error('kv délai'));drop();},15000); if(a[0]!=='AUTH')conn();
  q.push([v=>{clearTimeout(t);ok(v);},e=>{clearTimeout(t);ko(e);}]); const p=[Buffer.from(`*${a.length}\r\n`)]; a.forEach(x=>{const b=Buffer.isBuffer(x)?x:Buffer.from(String(x)); p.push(Buffer.from(`$${b.length}\r\n`),b,Buffer.from('\r\n'));}); sock.write(Buffer.concat(p)); }); }
const str=v=>v===null?null:v.toString('utf8');

// notification sans contenu : la clé publique est dérivée de VAPID_PRIV
let vk=null,vpub='';
if(VPRIV){ try{ const e=crypto.createECDH('prime256v1'); e.setPrivateKey(Buffer.from(VPRIV,'base64url')); const P=e.getPublicKey(); vpub=P.toString('base64url'); vk=crypto.createPrivateKey({key:{kty:'EC',crv:'P-256',d:VPRIV,x:P.subarray(1,33).toString('base64url'),y:P.subarray(33).toString('base64url')},format:'jwk'}); }catch(e){console.error('vapid',e.message);} }
const PUSH=/(^|\.)(googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
async function notify(){
  if(!vk)return; const l=await kv('HGETALL','subs');
  for(let i=0;i<l.length;i+=2){ const ep=str(l[i]); try{ const o=new URL(ep).origin,h=Buffer.from('{"typ":"JWT","alg":"ES256"}').toString('base64url')+'.'+Buffer.from(JSON.stringify({aud:o,exp:Math.floor(Date.now()/1000)+12*3600,sub:'https://arbre-filiol.onrender.com'})).toString('base64url');
    const s=crypto.sign('sha256',Buffer.from(h),{key:vk,dsaEncoding:'ieee-p1363'}).toString('base64url');
    const r=await fetch(ep,{method:'POST',headers:{TTL:'259200',Urgency:'high',Authorization:`vapid t=${h}.${s}, k=${vpub}`},signal:AbortSignal.timeout(15000)}); console.log('notification',r.status); if(r.status===404||r.status===410)await kv('HDEL','subs',ep); }catch(e){console.error('notification',e.message);} }
}
function body(req,max){ return new Promise((ok,ko)=>{ const a=[];let n=0,over=false; req.on('data',c=>{n+=c.length; if(n>max){over=true;a.length=0;}else if(!over)a.push(c);}); req.on('end',()=>{ if(over)return ko(Object.assign(new Error('gros'),{code:413})); try{ok(JSON.parse(Buffer.concat(a).toString('utf8')||'{}'));}catch(e){ko(Object.assign(new Error('json'),{code:400}));} }); req.on('error',ko); }); }
let sent=[],bad=[];
module.exports=function(secret,send){
  const tok=e=>e+'.'+crypto.createHmac('sha256',secret).update('boite|'+CODE+'|'+e).digest('base64url');
  const owner=req=>{ const m=/(?:^|;\s*)b=(\d+)\.([A-Za-z0-9_-]+)/.exec(req.headers.cookie||''); if(!m||!CODE||+m[1]<Date.now())return false; const a=Buffer.from(tok(m[1])),b=Buffer.from(m[1]+'.'+m[2]); return a.length===b.length&&crypto.timingSafeEqual(a,b); };
  async function room(){ const l=(await kv('ZRANGE','idx','0','-1')).map(str); for(const id of l){ if(await kv('SISMEMBER','lus',id)){ await kv('DEL','msg:'+id); await kv('ZREM','idx',id); return true; } } return false; }
  async function route(req,res,u){
    const J=(c,o,x)=>send(res,c,JSON.stringify(o),'application/json',x), P=req.method==='POST';
    // refuse les requêtes venant d'un autre site
    if(P&&req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return J(403,{ok:false});
    if(u==='/boite/envoi'&&P){
      const now=Date.now(); sent=sent.filter(t=>now-t<3600e3); if(sent.length>=60)return J(429,{ok:false}); const m=await body(req,7e6);
      if(!ID.test(m.id||''))return J(400,{ok:false}); const S=(v,n)=>typeof v==='string'?v.slice(0,n):'';
      const o={id:m.id,at:now,from:S(m.from,80),kind:['idee','photo'].includes(m.kind)?m.kind:'souvenir',about:S(m.about,60),aboutName:S(m.aboutName,120),text:S(m.text,8000),audio:/^data:audio\/[\w.+-]+(;[\w=.-]+)*;base64,[A-Za-z0-9+/=]+$/.test(m.audio||'')?m.audio:'',dur:+m.dur||0,photos:(Array.isArray(m.photos)?m.photos:[]).filter(x=>/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(x)).slice(0,5)};
      if(!o.text&&!o.audio&&!o.photos.length)return J(400,{ok:false}); sent.push(now);
      if(await kv('SISMEMBER','lus',o.id))return J(200,{ok:true});
      const old=await kv('EXISTS','msg:'+o.id); const v=JSON.stringify(o); for(let k=0;;k++){ try{ await kv('SET','msg:'+o.id,v,'EX',TTL); break; }catch(e){ if(k<20&&/OOM/.test(e.message)&&await room())continue; if(/OOM/.test(e.message))return J(507,{ok:false}); throw e; } }
      await kv('ZADD','idx',now,o.id); J(200,{ok:true}); if(!old)notify().catch(e=>console.error('notification',e.message)); return; }
    if(u==='/boite/etat'&&P){ const m=await body(req,2e4),out={}; for(const id of (Array.isArray(m.ids)?m.ids:[]).filter(x=>ID.test(x)).slice(0,40)) out[id]=await kv('SISMEMBER','lus',id)?'lu':await kv('EXISTS','msg:'+id)?'recu':'absent'; return J(200,out); }
    if(u==='/boite/code'&&P){ const now=Date.now(); bad=bad.filter(t=>now-t<900e3); if(bad.length>=8)return J(429,{ok:false}); const m=await body(req,2e3); const h=x=>crypto.createHash('sha256').update(String(x)).digest(); if(!CODE||!crypto.timingSafeEqual(h((m.code||'').replace(/\s/g,'')),h(CODE))){ bad.push(now); return J(403,{ok:false}); } const e=now+400*24*3600e3; return J(200,{ok:true},{'Set-Cookie':`b=${tok(String(e))}; Max-Age=${400*24*3600}; Path=/; HttpOnly; Secure; SameSite=Lax`}); }
    // photos à identifier : visibles par la famille, publiées par le propriétaire
    if(u==='/boite/photos'){ const l=(await kv('ZREVRANGE','phidx','0','-1')).map(str),out=[]; for(const id of l){ const v=await kv('GET','phm:'+id); if(v&&await kv('EXISTS','phi:'+id))out.push(JSON.parse(str(v))); } return J(200,out); }
    const pi=/^\/boite\/photo\/([a-z0-9-]{8,40})$/.exec(u); if(pi){ const v=await kv('GET','phi:'+pi[1]); return v?send(res,200,v,'image/jpeg',{'Cache-Control':'private, max-age=86400'}):J(404,{ok:false}); }
    if(!owner(req))return J(403,{ok:false});
    if(u==='/boite/photo'&&P){ const m=await body(req,3e6); if(!ID.test(m.id||''))return J(400,{ok:false}); const g=/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(m.img||''), n=await kv('ZCARD','phidx'), has=await kv('EXISTS','phi:'+m.id);
      if(!has&&!g)return J(400,{ok:false}); if(!has&&n>=20)return J(409,{ok:false,plein:true}); if(g)await kv('SET','phi:'+m.id,Buffer.from(g[1],'base64'));
      await kv('SET','phm:'+m.id,JSON.stringify({id:m.id,at:+m.at||Date.now(),q:String(m.q||'').slice(0,300),rep:String(m.rep||'').slice(0,300)})); await kv('ZADD','phidx',+m.at||Date.now(),m.id); return J(200,{ok:true}); }
    if(u==='/boite/photo-sup'&&P){ const m=await body(req,2e3); if(!ID.test(m.id||''))return J(400,{ok:false}); await kv('DEL','phi:'+m.id,'phm:'+m.id); await kv('ZREM','phidx',m.id); return J(200,{ok:true}); }
    if(u==='/boite/liste'){ const l=(await kv('ZRANGE','idx','0','-1')).map(str),out=[]; for(const id of l){ if(await kv('EXISTS','msg:'+id))out.push(id); else await kv('ZREM','idx',id); } return J(200,{ids:out,cle:vpub}); }
    const g=/^\/boite\/m\/([a-z0-9-]{8,40})$/.exec(u); if(g){ const v=await kv('GET','msg:'+g[1]); return v?send(res,200,v,'application/json'):J(404,{ok:false}); }
    if(u==='/boite/lus'&&P){ const m=await body(req,2e4); for(const id of (Array.isArray(m.ids)?m.ids:[]).filter(x=>ID.test(x)).slice(0,100)){ await kv('SADD','lus',id); if(m.effacer){ await kv('DEL','msg:'+id); await kv('ZREM','idx',id); } } return J(200,{ok:true}); }
    if(u==='/boite/push'&&P){ const m=await body(req,4e3); let h=''; try{const x=new URL(m.endpoint); if(x.protocol==='https:')h=x.hostname;}catch(e){} if(!PUSH.test(h))return J(400,{ok:false}); await kv('HSET','subs',m.endpoint,Date.now()); return J(200,{ok:true}); }
    if(u==='/boite/push-essai'&&P){ await notify(); return J(200,{ok:true}); }
    return J(404,{ok:false});
  }
  return {on:!!KV&&!!CODE, check:()=>kv('PING').then(r=>console.log('messages',String(r))).catch(e=>console.error('messages erreur',e.message)),
    handle:(req,res,u)=>route(req,res,u).catch(e=>{ console.error('boite',u.slice(0,20),e.message); if(!res.headersSent)send(res,typeof e.code==='number'?e.code:503,'{"ok":false}','application/json'); })};
};
