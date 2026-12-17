// Listagem leve: metadados via RPC, sem baixar payload de todos os snapshots;
// throttle de 30s no refresh; restore só baixa o snapshot que vai abrir.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
let html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.test/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.confirm=()=>true;w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,run=source=>{const s=w.document.createElement('script');s.textContent=source;w.document.body.append(s);s.remove()},tick=(ms=35)=>new Promise(r=>setTimeout(r,ms));
(async()=>{try{
  await tick();
  run(`
    juntoOnline.user={id:'owner',email:'owner@example.test'};
    window.calls={directory:0,snapshotList:0,snapshotOne:0};
    window.directoryItems=[
      {trip_id:'a',role:'organizer',name:'Natal',event_type:'celebration',updated_at:'2026-12-16T00:00:00Z',revision:3,details:{region:'Guaratiba',eventDate:'2026-12-24'},participantCount:14},
      {trip_id:'b',role:'organizer',name:'Serra',event_type:'trip',updated_at:'2026-12-15T00:00:00Z',revision:2,details:{region:'Teresópolis',start:'2027-01-07'},participantCount:16},
      {trip_id:'c',role:'participant',name:'Churras',event_type:'celebration',updated_at:'2026-12-14T00:00:00Z',revision:1,details:null,participantCount:null}
    ];
    juntoOnline.client={
      rpc:async name=>{
        if(name==='list_my_planning_directory'){window.calls.directory++;return {data:JSON.parse(JSON.stringify(window.directoryItems)),error:null}}
        if(name==='list_my_event_invitations')return {data:[],error:null};
        return {data:null,error:{message:'unexpected '+name}};
      },
      from:table=>({select:()=>({
        order:async()=>{window.calls.snapshotList++;return {data:[],error:null}},
        eq:()=>({single:async()=>{window.calls.snapshotOne++;return {data:{trip_id:'a',revision:3,payload:{trip:{id:'local-a',groupId:'g1',name:'Natal',eventType:'event'},group:{id:'g1',name:'Família'}}},error:null}}})
      })})
    };
    db.simplePage='viagens';db.legacyPage='';
  `);
  await run('window.p=refreshPlanningDirectory(true)');await w.p;
  assert.equal(w.calls.directory,1,'uma chamada de metadados');
  assert.equal(w.calls.snapshotList,0,'listagem não baixa payload dos snapshots');
  assert.equal(w.eval('planningDirectory.items.length'),3);
  assert.equal(w.eval('planningDirectory.items[0].participantCount'),14);
  // Throttle: refresh sem force dentro de 30s não chama de novo; com force, chama.
  await run('window.p=refreshPlanningDirectory()');await w.p;
  assert.equal(w.calls.directory,1,'throttle segura refresh repetido');
  await run('window.p=refreshPlanningDirectory(true)');await w.p;
  assert.equal(w.calls.directory,2,'force atualiza');

  // Restore com vários planejamentos: abre a lista sem baixar snapshot nenhum.
  run(`juntoOnline.restoring=false;juntoOnline.restoredFor=null;db.onlineTrips={};window.p=restoreOnlineTrips()`);
  await w.p;await tick(60);
  assert.equal(w.calls.snapshotOne,0,'restore com vários não baixa snapshot');
  assert.equal(w.calls.snapshotList,0);

  // Restore com um único planejamento organizado: baixa só aquele snapshot.
  run(`window.directoryItems=[window.directoryItems[0]];juntoOnline.restoring=false;juntoOnline.restoredFor=null;db.onlineTrips={};window.p=restoreOnlineTrips()`);
  await w.p;await tick(60);
  assert.equal(w.calls.snapshotOne,1,'restore com um baixa só o snapshot dele');
  assert.equal(w.eval('db.active'),'local-a');

  await tick(60);
  assert.deepEqual(errors,[]);
  console.log('PASS planning directory: metadata RPC only, 30s throttle, force refresh, restore downloads only the opened snapshot');
}catch(error){console.error(error,errors);process.exitCode=1}finally{w.close()}})();
