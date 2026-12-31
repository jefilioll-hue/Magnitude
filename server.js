'use strict';
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||10000;
const PASS=process.env.ARBRE_KEY||'', SITEPW=process.env.SITE_PASSWORD||'';
const ROOT='/tmp/arbre-data';
const DIR=__dirname;
let ready=false, failed=false, avance=0; // avance : préparation réellement faite, de 0 à 100
const SECRET=crypto.createHash('sha256').update('cookie|'+PASS+'|'+SITEPW).digest();
const pwHash=crypto.createHash('sha256').update(SITEPW).digest();
const TYPES={'.html':'text/html; charset=utf-8','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml','.js':'text/javascript; charset=utf-8','.json':'application/json','.css':'text/css; charset=utf-8','.webmanifest':'application/manifest+json','.ico':'image/x-icon'};

async function extract(){
  const names=fs.readdirSync(DIR).filter(n=>/^c\d{3}\.bin$/.test(n)).sort();
  if(!names.length)throw new Error('no chunks');
  fs.rmSync(ROOT,{recursive:true,force:true});fs.mkdirSync(ROOT,{recursive:true});
  let key=null,keySalt=null;
  let st='nl',need=2,buf=Buffer.alloc(0),fd=null,remain=0n,fname=null;
  const root=path.resolve(ROOT)+path.sep;
  function feed(b){
    buf=buf.length?Buffer.concat([buf,b]):b;
    for(;;){
      if(st==='nl'){ if(buf.length<2)return; need=buf.readUInt16BE(0); buf=buf.subarray(2); if(need===0){st='end';return;} st='nm'; }
      else if(st==='nm'){ if(buf.length<need)return; fname=buf.subarray(0,need).toString('utf8'); buf=buf.subarray(need); st='sz'; }
      else if(st==='sz'){ if(buf.length<8)return; remain=buf.readBigUInt64BE(0); buf=buf.subarray(8);
        const p=path.resolve(ROOT,fname); if(!p.startsWith(root))throw new Error('bad path');
        fs.mkdirSync(path.dirname(p),{recursive:true}); fd=fs.openSync(p,'w'); st='dt'; }
      else if(st==='dt'){
        if(remain===0n){fs.closeSync(fd);fd=null;st='nl';continue;}
        if(!buf.length)return;
        const n=Number(remain<BigInt(buf.length)?remain:BigInt(buf.length));
        fs.writeSync(fd,buf,0,n); buf=buf.subarray(n); remain-=BigInt(n);
        if(remain===0n){fs.closeSync(fd);fd=null;st='nl';}
      } else return;
    }
  }
  for(let i=0;i<names.length;i++){
    const f=fs.readFileSync(path.join(DIR,names[i]));
    const salt=f.subarray(0,16),nonce=f.subarray(16,28),tag=f.subarray(f.length-16),ct=f.subarray(28,f.length-16);
    if(!key||!salt.equals(keySalt)){keySalt=Buffer.from(salt);key=crypto.scryptSync(PASS,keySalt,32,{N:1<<15,r:8,p:1,maxmem:128*1024*1024});}
    const d=crypto.createDecipheriv('aes-256-gcm',key,nonce);
    const aad=Buffer.alloc(8);aad.writeUInt32BE(i,0);aad.writeUInt32BE(names.length,4);
    d.setAAD(aad);d.setAuthTag(tag);
    const pt=Buffer.concat([d.update(ct),d.final()]);
    feed(pt); avance=Math.round((i+1)/names.length*85);
    await new Promise(r=>setImmediate(r));
  }
  if(st!=='end')throw new Error('truncated');
}

function sign(exp){return crypto.createHmac('sha256',SECRET).update(String(exp)).digest('base64url');}
function authed(req){
  const m=/(?:^|;\s*)s=(\d+)\.([A-Za-z0-9_-]+)/.exec(req.headers.cookie||'');
  if(!m)return false; const exp=Number(m[1]); if(exp<Date.now())return false;
  const a=Buffer.from(sign(exp)),b=Buffer.from(m[2]); return a.length===b.length&&crypto.timingSafeEqual(a,b);
}
const BOITE=require('./boite.js')(SECRET,send),ATTENTE=fs.readFileSync(path.join(DIR,'attente.html'),'utf8'),SW=fs.readFileSync(path.join(DIR,'sw.js'),'utf8').replace("/*ATTENTE*/''",()=>JSON.stringify(ATTENTE)),MP3=fs.readFileSync(path.join(DIR,'mp3.js'));
const fails=new Map(); let gFails=[],lockUntil=0;
function ipOf(req){const x=(req.headers['x-forwarded-for']||'').split(',').map(s=>s.trim()).filter(Boolean);return x.length?x[x.length-1]:req.socket.remoteAddress;}
function limited(ip){const now=Date.now(); if(now<lockUntil)return true; const a=(fails.get(ip)||[]).filter(t=>now-t<15*60e3); fails.set(ip,a); return a.length>=5;}
function noteFail(ip){const now=Date.now(); const a=fails.get(ip)||[];a.push(now);fails.set(ip,a); gFails=gFails.filter(t=>now-t<15*60e3);gFails.push(now); if(gFails.length>=30)lockUntil=now+15*60e3;}

// Mode application (écran d'accueil) : manifeste et icônes, sans aucun nom de famille
const APPHEAD='<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" media="(prefers-color-scheme: light)" content="#EDF0F3"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#11161C"><meta name="apple-mobile-web-app-title" content="Arbre"><link rel="icon" href="/icon-192.png"><link rel="apple-touch-icon" href="/icon-192.png"><meta name="apple-mobile-web-app-capable" content="yes"><script>(function(){try{if(/[?&]pret=1/.test(location.search)){var q=location.search.replace(/([?&])pret=1&?/,"$1").replace(/[?&]$/,"");history.replaceState(null,"","/"+q+location.hash)}if("serviceWorker" in navigator)navigator.serviceWorker.register("/sw.js").catch(function(){})}catch(e){}})()</script>';
const MANIFEST=JSON.stringify({id:'/',name:'Arbre de famille',short_name:'Arbre',lang:'fr',start_url:'/',scope:'/',display:'standalone',background_color:'#EDF0F3',theme_color:'#EDF0F3',icons:[192,512].flatMap(n=>['any','maskable'].map(purpose=>({src:`/icon-${n}.png`,sizes:`${n}x${n}`,type:'image/png',purpose})))});
const ICONS={'/icon-192.png':fs.readFileSync(path.join(DIR,'icon-192.png')),'/icon-512.png':fs.readFileSync(path.join(DIR,'icon-512.png'))};
// Retouches de la page (patch.bin, chiffré avec PATCH_KEY). Étape par étape : si un passage n'est pas trouvé une seule fois, on garde les étapes précédentes.
function applyPatch(){
  const pf=path.join(DIR,'patch.bin'); if(!process.env.PATCH_KEY||!fs.existsSync(pf))return console.log('patch: aucun');
  const f=fs.readFileSync(pf),d=crypto.createDecipheriv('aes-256-gcm',Buffer.from(process.env.PATCH_KEY,'base64url'),f.subarray(0,12));
  d.setAuthTag(f.subarray(f.length-16));
  const pk=JSON.parse(Buffer.concat([d.update(f.subarray(12,f.length-16)),d.final()]).toString('utf8')),stages=pk.stages;
  const p=path.join(ROOT,'index.html'); let b=fs.readFileSync(p);
  let done=0; stage: for(let q=0;q<stages.length;q++){ const at=[],ed=stages[q];
    for(let k=0;k<ed.length;k++){ const o=Buffer.from(ed[k][0]),i=b.indexOf(o);
      if(i<0&&ed[k][2])continue; // retouche facultative : passage déjà absent
      if(i<0||b.indexOf(o,i+1)>=0){ console.log('patch: arrêt, étape',q,'passage',k,i<0?'absent':'en double'); break stage; }
      at.push([i,i+o.length,Buffer.from(ed[k][1])]); }
    at.sort((x,y)=>x[0]-y[0]); const out=[]; let pos=0;
    for(const [i,j,n] of at){ if(i<pos){ console.log('patch: arrêt, passages superposés, étape',q); break stage; } out.push(b.subarray(pos,i),n); pos=j; }
    out.push(b.subarray(pos)); b=Buffer.concat(out); done++; }
  for(const n of Object.keys(pk.files||{}))if(/^[\w-]+\.js$/.test(n))fs.writeFileSync(path.join(ROOT,n),pk.files[n]);
  fs.writeFileSync(p+'.tmp',b); fs.renameSync(p+'.tmp',p); console.log('patch: appliqué, étapes',done,'sur',stages.length);
}
// Réparation de l'affichage des actes (sans données de famille) : liste de pages mal imbriquée, image rangée sous un autre nom, image absente.
// Chaque retouche n'est faite que si le passage est trouvé exactement une fois.
const FIXES=[
  ['const M = f => DATAIMG[f]||("media/"','const M = f => DATAIMG[f]||DATAIMG[ALIAS[f]]||("media/"'],
  ['const fs=Array.isArray(f)?f:[f]; return {src:M(fs[0])','const fs=[...new Set([f].flat(9))]; return {src:M(fs[0])'],
  ['const f=Array.isArray(m[0])?m[0][0]:m[0]; seen.add(f);','const f=[m[0]].flat(9)[0]; seen.add(f);'],
  ['const lb=document.getElementById("lb"), lbImg=','document.addEventListener("error",e=>{ const i=e.target; if(!i||i.tagName!=="IMG"||i.dataset.abs||!/^media\\//.test(i.getAttribute("src")||"")||!i.closest(".media")) return; i.dataset.abs="1"; i.src="data:image/svg+xml,"+encodeURIComponent(\'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500"><rect width="800" height="500" fill="#eceef3"/><g font-family="Georgia,serif" font-size="38" fill="#3c4a63" text-anchor="middle"><text x="400" y="235">Image de l’acte</text><text x="400" y="290">à remettre en place</text></g></svg>\'); },true);\nconst lb=document.getElementById("lb"), lbImg='],
  ["enis.*$/i,\"avenue du Président Wilson, 93200 Saint-Denis\"):a+ctry);","enis.*$/i,\"avenue du Président Wilson, 93200 Saint-Denis\"):a.replace(/,\\s*La Plaine[- ]Saint-Denis/i,\", Saint-Denis\")+ctry);"],
  ["  const notes=[p.nf?`<p class=\"nf\"><b>Acte cherché, non trouvé.</b> ${esc(p.nf)}</p>`:\"\"","  const notes=[p.nf?`<p class=\"nf\"><b>${/^son /.test(p.nf)?\"Reste à trouver :\":\"Acte cherché, non trouvé.\"}</b> ${esc(p.nf)}</p>`:\"\""],
  ["map(([k,v])=>`<li><div class=\"k\">${k}</div><div class=\"v\">${addrHtml(v)}</div></li>`)","map(([k,v])=>`<li><div class=\"k\">${k}</div><div class=\"v\">${typeof lignesHTML===\"function\"&&lignesHTML(k,v,p)||addrHtml(v)}</div></li>`)"],
  ["    if(y<1792) return \"Royaume de Sardaigne (États de Savoie)\";","    if(y<1720) return \"Duché de Savoie (États de Savoie)\";\n    if(y<1792) return \"Royaume de Sardaigne (États de Savoie)\";"],
  ['title="Ouvrir dans Google Maps (adresse actuelle)">📍','title="Ouvrir dans Google Maps (adresse actuelle)">📍\u2060'],
  ['+(life.e-life.b):null;','+(typeof ageExact==="function"?ageExact(id,life):life.e-life.b):null;']
];
function applyFixes(){
  const p=path.join(ROOT,'index.html'); let b=fs.readFileSync(p),n=0;
  for(const [o,r] of FIXES){ const ob=Buffer.from(o),i=b.indexOf(ob); if(i<0||b.indexOf(ob,i+1)>=0){ console.log('réparation: passage non trouvé une seule fois'); continue; }
    b=Buffer.concat([b.subarray(0,i),Buffer.from(r),b.subarray(i+ob.length)]); n++; }
  if(n){ fs.writeFileSync(p+'.tmp',b); fs.renameSync(p+'.tmp',p); } console.log('réparation:',n,'sur',FIXES.length);
}
// Récits et voix (recits.bin) : chiffrés pour ce serveur seul. Sa clé privée est dérivée d'ARBRE_KEY et ne sort jamais d'ici ;
// la clé publique, sans danger, est écrite dans le journal pour pouvoir préparer le fichier.
function cleRecits(){
  const seed=Buffer.from(crypto.hkdfSync('sha256',crypto.scryptSync(PASS,'arbre-recits-v1',32,{N:1<<15,r:8,p:1,maxmem:128*1024*1024}),Buffer.alloc(0),'x25519',32));
  const priv=crypto.createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b656e04220420','hex'),seed]),format:'der',type:'pkcs8'});
  return {priv,pub:crypto.createPublicKey(priv).export({format:'der',type:'spki'}).subarray(-32)};
}
function applyRecits(){
  if(!PASS)return; const a=path.join(ROOT,'ajouts.js'),sha=f=>fs.existsSync(f)?crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'):'absent';
  const k=cleRecits(),avant=sha(a); console.log('récits: clé publique',k.pub.toString('base64url'),'ajouts.js',avant);
  const rf=path.join(DIR,'recits.bin'); if(!fs.existsSync(rf))return console.log('récits: aucun fichier');
  const f=fs.readFileSync(rf),eph=f.subarray(0,32);
  const sh=crypto.diffieHellman({privateKey:k.priv,publicKey:crypto.createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b656e032100','hex'),eph]),format:'der',type:'spki'})});
  const d=crypto.createDecipheriv('aes-256-gcm',Buffer.from(crypto.hkdfSync('sha256',sh,Buffer.concat([eph,k.pub]),'recits.bin',32)),f.subarray(32,44));
  d.setAuthTag(f.subarray(f.length-16)); const b=Buffer.concat([d.update(f.subarray(44,f.length-16)),d.final()]);
  const n=b.readUInt32BE(0),h=JSON.parse(b.subarray(4,4+n).toString('utf8')); let o=4+n,v=0;
  if(h.base!==avant)return console.log('récits: ajouts.js différent de celui attendu, rien changé');
  fs.mkdirSync(path.join(ROOT,'voix'),{recursive:true});
  for(const [nom,t] of h.files){ if(!/^(ajouts\.js|voix\/[\w-]{1,40}\.mp3)$/.test(nom))throw new Error('nom refusé');
    const q=path.join(ROOT,nom); fs.writeFileSync(q+'.tmp',b.subarray(o,o+t)); fs.renameSync(q+'.tmp',q); o+=t; if(nom.startsWith('voix/'))v++; }
  console.log('récits: appliqués,',v,'voix');
}
function addAppHead(){
  const HD=APPHEAD+(BOITE.on?'<meta name="envoi" content="1">':'');
  const p=path.join(ROOT,'index.html'),b=fs.readFileSync(p),t=b.subarray(0,4096).toString('latin1');
  const m=/<head(\s[^>]*)?>/i.exec(t)||/^\s*<!doctype[^>]*>(\s*<html[^>]*>)?/i.exec(t),i=m?m.index+m[0].length:0; // doit être dans <head> pour que Chrome le lise
  const fd=fs.openSync(p,'w');
  try{fs.writeSync(fd,b.subarray(0,i));fs.writeSync(fd,HD);let o=i;while(o<b.length)o+=fs.writeSync(fd,b,o,b.length-o);}finally{fs.closeSync(fd);}
}

// Pages lourdes : une empreinte pour ne pas les renvoyer quand rien n'a changé, et une copie compressée (moins de trafic)
const LOURDS={};
function preparerLourds(){
  const zlib=require('zlib');
  for(const f of ['index.html','ajouts.js'])try{
    const p=path.join(ROOT,f),h=crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0,24),o=LOURDS[p]={etag:'W/"'+h+'"',gz:null},g='/tmp/arbre-'+h+'.gz';
    require('stream').pipeline(fs.createReadStream(p),zlib.createGzip({level:6}),fs.createWriteStream(g),e=>{if(e)return console.error('gzip:',e.message);o.gz={p:g,n:fs.statSync(g).size};console.log('compressé:',f,o.gz.n);});
  }catch(e){console.error('empreinte:',e.message);}
}
const HEAD={'X-Robots-Tag':'noindex, nofollow, noarchive, nosnippet','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Cache-Control':'private, no-store'};
function send(res,code,body,type,extra){res.writeHead(code,Object.assign({},HEAD,{'Content-Type':type||'text/html; charset=utf-8'},extra||{}));res.end(body);}
function loginPage(msg){return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive">${APPHEAD}<title>Accès privé</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#eef0f4;font:17px system-ui,sans-serif;color:#1c2a44}form{background:#fff;padding:28px;border-radius:16px;box-shadow:0 6px 30px rgba(0,0,0,.12);width:min(88vw,360px)}h1{font:600 20px Georgia,serif;margin:0 0 16px}input{width:100%;box-sizing:border-box;padding:13px;font-size:17px;border:1px solid #b9c1d1;border-radius:10px;margin-bottom:12px}button{width:100%;padding:13px;font-size:17px;border:0;border-radius:10px;background:#2c4a7c;color:#fff}p{color:#b3261e;margin:0 0 10px;font-size:15px}</style></head><body><form method="post" action="/login"><h1>Arbre de famille</h1>${msg?'<p>'+msg+'</p>':''}<input type="password" name="pw" placeholder="Mot de passe" autocomplete="current-password" autofocus required><button>Entrer</button></form></body></html>`;}
function readBody(req,cb){let b='';req.on('data',c=>{b+=c;if(b.length>2048)req.destroy();});req.on('end',()=>cb(b));}

http.createServer((req,res)=>{
  const u=(req.url||'/').split('?')[0];
  if(u==='/healthz')return send(res,200,'ok','text/plain');
  if(u==='/etat')return send(res,200,ready||failed?'pret':'attends '+avance,'text/plain');
  if(u==='/essai')return send(res,200,ATTENTE); // démonstration de l'écran d'attente, serveur allumé
  if(u==='/robots.txt')return send(res,200,'User-agent: *\nDisallow: /\n','text/plain');
  if(u==='/manifest.webmanifest')return send(res,200,MANIFEST,'application/manifest+json');
  if(ICONS[u])return send(res,200,ICONS[u],'image/png',{'Cache-Control':'public, max-age=86400'});
  if(u==='/login'&&req.method==='POST'){
    const ip=ipOf(req);
    if(limited(ip))return send(res,429,loginPage('Trop d’essais. Réessaie dans 15 minutes.'));
    return readBody(req,b=>{
      const pw=new URLSearchParams(b).get('pw')||'';
      const h=crypto.createHash('sha256').update(pw).digest();
      if(SITEPW&&crypto.timingSafeEqual(h,pwHash)){
        const exp=Date.now()+90*24*3600e3;
        return send(res,303,'','text/plain',{Location:'/','Set-Cookie':`s=${exp}.${sign(exp)}; Max-Age=${90*24*3600}; Path=/; HttpOnly; Secure; SameSite=Lax`});
      }
      noteFail(ip); send(res,401,loginPage('Mot de passe incorrect.'));
    });
  }
  // choix « qui es-tu » : gardé dans un cookie, le stockage local du téléphone étant effacé au bout de quelques jours
  if(u.startsWith('/moi')){
    if(!authed(req))return send(res,401,'{"ok":false}','application/json');
    const k=(new URL(req.url||'/','http://x').searchParams.get('k')||'').slice(0,64);
    if(!k){ const mm=/(?:^|;\s*)m=([\w-]+)/.exec(req.headers.cookie||''); return send(res,200,JSON.stringify({ok:true,k:mm?mm[1]:''}),'application/json',{'Cache-Control':'no-store'}); }
    if(!/^[\w-]+$/.test(k))return send(res,400,'{"ok":false}','application/json');
    return send(res,200,'{"ok":true}','application/json',{'Set-Cookie':`m=${k}; Max-Age=${400*24*3600}; Path=/; Secure; SameSite=Lax`});
  }
  if(u==='/logout')return send(res,303,'','text/plain',{Location:'/','Set-Cookie':'s=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax'});
  if(u.startsWith('/boite/')){ if(!authed(req))return send(res,401,'{"ok":false}','application/json'); if(!BOITE.on)return send(res,503,'{"ok":false}','application/json'); return BOITE.handle(req,res,u); }
  // voix enregistrées des fiches : servies sans mot de passe, pour que la version Claude de l'arbre puisse les jouer aussi
  if(u.startsWith('/voix/')){
    const m=/^\/voix\/([\w-]{1,40})\.mp3$/.exec(u);
    if(!m)return send(res,404,'Introuvable','text/plain');
    // nouvelles voix : seulement pour la famille connectée ; sinon, l'ancienne voix si elle existe
    const nv=path.join(ROOT,'voix',m[1]+'.mp3'),prive=authed(req)&&fs.existsSync(nv),f=prive?nv:path.join(DIR,'voix',m[1]+'.mp3');
    return fs.stat(f,(e,st)=>{
      if(e||!st.isFile())return send(res,404,'Introuvable','text/plain');
      const h={'Content-Type':'audio/mpeg','Accept-Ranges':'bytes','Cache-Control':prive?'private, max-age=31536000':'public, max-age=31536000, immutable','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'};
      // Safari sur iPhone demande le son par morceaux (Range) et attend une réponse 206
      const r=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range||'');
      if(r&&(r[1]||r[2])){
        const a=r[1]?Number(r[1]):Math.max(0,st.size-Number(r[2])), b=r[1]&&r[2]?Math.min(Number(r[2]),st.size-1):st.size-1;
        if(a>b||a>=st.size){ res.writeHead(416,Object.assign(h,{'Content-Range':'bytes */'+st.size})); return res.end(); }
        res.writeHead(206,Object.assign(h,{'Content-Range':`bytes ${a}-${b}/${st.size}`,'Content-Length':b-a+1}));
        return fs.createReadStream(f,{start:a,end:b}).pipe(res);
      }
      res.writeHead(200,Object.assign(h,{'Content-Length':st.size}));
      fs.createReadStream(f).pipe(res);
    });
  }
  if(u==='/sw.js')return send(res,200,SW,'text/javascript; charset=utf-8');
  if(u==='/mp3.js'&&authed(req))return send(res,200,MP3,'text/javascript; charset=utf-8',{'Cache-Control':'private, max-age=604800'});
  if(!authed(req))return send(res,req.method==='GET'?200:401,loginPage(''));
  if(failed)return send(res,500,'Erreur de démarrage.','text/plain');
  if(!ready)return send(res,503,ATTENTE,'text/html; charset=utf-8',{'Retry-After':'5'});
  let rel;try{rel=decodeURIComponent(u);}catch{return send(res,400,'bad','text/plain');}
  if(rel==='/')rel='/index.html';
  if(rel.includes('\0'))return send(res,400,'bad','text/plain');
  const p=path.resolve(ROOT,'.'+rel);
  if(!p.startsWith(path.resolve(ROOT)+path.sep))return send(res,403,'no','text/plain');
  fs.stat(p,(e,s)=>{
    if(e||!s.isFile())return send(res,404,'Introuvable','text/plain');
    const t=TYPES[path.extname(p).toLowerCase()]||'application/octet-stream';
    const L=LOURDS[p],h=Object.assign({},HEAD,{'Content-Type':t,'Cache-Control':t.startsWith('image/')?'private, max-age=2592000':'private, no-cache'});
    if(L){h.ETag=L.etag;h.Vary='Accept-Encoding';if(String(req.headers['if-none-match']||'').includes(L.etag.slice(2))){res.writeHead(304,h);return res.end();}}
    const z=L&&L.gz&&/\bgzip\b/.test(req.headers['accept-encoding']||'')?L.gz:null;if(z)h['Content-Encoding']='gzip';
    h['Content-Length']=z?z.n:s.size;res.writeHead(200,h);
    fs.createReadStream(z?z.p:p).on('error',()=>res.destroy()).pipe(res);
  });
}).listen(PORT,'0.0.0.0',()=>console.log('listening',PORT));
extract().then(async()=>{const pas=n=>{avance=n;return new Promise(r=>setImmediate(r));};try{applyPatch();}catch(e){console.error('patch: erreur',e.message);}await pas(89);try{applyFixes();}catch(e){console.error('réparation: erreur',e.message);}await pas(92);try{applyRecits();}catch(e){console.error('récits: erreur',e.message);}await pas(97);addAppHead();preparerLourds();avance=100;ready=true;console.log('ready'); if(BOITE.on)BOITE.check();}).catch(e=>{failed=true;console.error('extract failed',e.message);});
