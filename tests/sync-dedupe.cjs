// Sync enxuto: sem mudança de conteúdo, o bundle não é reenviado;
// exportedAt e ordem de chaves não contam como mudança.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
let html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.test/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.TextEncoder=TextEncoder;w.TextDecoder=TextDecoder;Object.defineProperty(w,'crypto',{value:require('node:crypto').webcrypto});w.matchMedia=()=>({matches:false,addEventListener(){}});w.confirm=()=>true;w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,run=source=>{const s=w.document.createElement('script');s.textContent=source;w.document.body.append(s);s.remove()},tick=(ms=35)=>new Promise(r=>setTimeout(r,ms));
(async()=>{try{
  await tick();
  // bundleHash ignora exportedAt e ordem de chaves, mas vê conteúdo.
  run(`window.hashes=(async()=>{
    const a={exportedAt:'2026-12-17T10:00:00Z',trip:{id:'t1',name:'Natal'},people:[{id:'p1',name:'Ana'}]};
    const b={people:[{name:'Ana',id:'p1'}],trip:{name:'Natal',id:'t1'},exportedAt:'2026-12-17T11:00:00Z'};
    const c={exportedAt:'2026-12-17T10:00:00Z',trip:{id:'t1',name:'Natal editado'},people:[{id:'p1',name:'Ana'}]};
    return [await bundleHash(a),await bundleHash(b),await bundleHash(c)];
  })()`);
  const [ha,hb,hc]=await w.hashes;
  assert.equal(ha,hb,'exportedAt/ordem não mudam o hash');
  assert.notEqual(ha,hc,'conteúdo muda o hash');

  run(`
    juntoOnline.user={id:'owner',email:'owner@example.test'};
    db.groups=[{id:'g1',name:'Família'}];
    db.trips=[{id:'local-1',groupId:'g1',name:'Natal',eventType:'event'}];
    db.active='local-1';db.activeGroupId='g1';
    db.onlineTrips={'local-1':{tripId:'remote-1',revision:5}};
    window.syncCalls=0;
    juntoOnline.client={rpc:async name=>{
      if(name==='sync_trip_snapshot'){window.syncCalls++;return {data:5+window.syncCalls,error:null}}
      return {data:null,error:{message:'unexpected '+name}};
    }};
  `);
  // Primeiro sync envia e guarda o hash.
  run('window.p=syncTripSnapshotById("local-1")');assert.equal(await w.p,true);
  assert.equal(w.syncCalls,1);
  // Sem mudança: não reenvia, mas confirma sincronizado.
  run('window.p=syncTripSnapshotById("local-1")');assert.equal(await w.p,true);
  assert.equal(w.syncCalls,1,'sync sem mudança não chama a RPC');
  run('window.p=syncActiveTrip()');await w.p;
  assert.equal(w.syncCalls,1,'sync automático sem mudança não chama a RPC');
  // Mudança de conteúdo volta a enviar.
  run(`db.trips[0].name='Natal editado';window.p=syncTripSnapshotById('local-1')`);
  assert.equal(await w.p,true);
  assert.equal(w.syncCalls,2,'mudança de conteúdo envia');
  run('window.p=syncTripSnapshotById("local-1")');assert.equal(await w.p,true);
  assert.equal(w.syncCalls,2);

  await tick(60);
  assert.deepEqual(errors,[]);
  console.log('PASS sync dedupe: hash ignores exportedAt/key order, unchanged sync skips RPC, changed sync sends');
}catch(error){console.error(error,errors);process.exitCode=1}finally{w.close()}})();
