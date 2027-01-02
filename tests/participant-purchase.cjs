const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.unodev.com.br/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,d=w.document,run=source=>w.eval(source),tick=()=>new Promise(r=>setTimeout(r,40));
const click=async selector=>{const node=d.querySelector(selector);assert(node,'Missing '+selector);node.click();await tick()};
(async()=>{await tick();
 run(`openDemoWorkspace('trip');window.remote=null;window.link={tripId:'r',revision:5};db.shoppingItems=[{id:'a',trip:db.active,year:2027,name:'Arroz',quantity:1,purchased:false},{id:'b',trip:db.active,year:2027,name:'Gelo editado',quantity:1,purchased:false}];db.people=db.people.filter(p=>p.trip===db.active);
  juntoOnline.client={from:()=>({select:()=>({eq:()=>({single:async()=>({data:remote})})})})};
  window.remoteAt=(revision,items)=>{remote={revision,payload:{people:[],shoppingItems:items}}}`);
 const bought=`{id:'a',year:2027,name:'Arroz',quantity:2,purchased:true,purchaseSubmissionId:'s1',buyerProfileId:'g'}`;
 // Só a compra mudou no servidor: entra aqui e a edição local continua.
 run(`remoteAt(6,[${bought},{id:'b',year:2027,name:'Gelo',quantity:1,purchased:false}]);window.p=resolveJoinedParticipantConflict(db.active,link)`);assert.equal(await w.p,true);assert.equal(run('link.revision'),6);assert.equal(run(`db.shoppingItems.find(i=>i.id==='a').purchased+'|'+db.shoppingItems.find(i=>i.id==='a').trip.length+'|'+db.shoppingItems.find(i=>i.id==='b').name`),`true|${run('db.active.length')}|Gelo editado`);
 // Outra mudança junto (revisões a mais): não mescla às cegas.
 run(`link.revision=6;remoteAt(8,[${bought.replace('s1','s2')}]);window.p=resolveJoinedParticipantConflict(db.active,link)`);assert.equal(await w.p,false);assert.equal(run('link.revision'),6);
 run(`juntoOnline.user={id:'guest'};juntoOnline.participantTripId='remote';document.querySelector('#app').innerHTML='<div class="participant-portal"></div>';purchaseWorkspaceKey='guest:remote';purchaseWorkspace={organizer:false,items:[{id:'i1',name:'Arroz',purchased:true,buyer_name:'Bia <b>'}],batches:[],submissions:[]};
  renderGuestSharedSections({trip:{},summary:{},shared_details:{confirmed:[],pending:[],shopping:[{name:'Arroz',quantity:1,purchased:true,totalCents:1}]}});window.p=decoratePurchaseWorkspace()`);await w.p;assert.equal(d.querySelector('#guest-shopping tbody tr').children[2].textContent,'Comprado por Bia <b>');
 assert.deepEqual(errors,[]);await new Promise(r=>setTimeout(r,1000));dom.window.close();console.log('PASS participant purchases: safe merge with organizer edits and buyer name');
})().catch(e=>{console.error(e);dom.window.close();process.exitCode=1});
