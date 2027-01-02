const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.unodev.com.br/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,d=w.document,run=source=>w.eval(source),tick=()=>new Promise(r=>setTimeout(r,40));
const click=async selector=>{const node=d.querySelector(selector);assert(node,'Missing '+selector);node.click();await tick()};
(async()=>{await tick();
 const ok=async()=>{d.querySelector('.confirm-bg [data-confirm-ok]').click();await tick();await tick()};
 const sent=()=>{const p=run('tripBundleFor(db.active)'),list=p.shoppingItems.filter(i=>i.year===p.shoppingYear);return `${p.shoppingYear}|${list.length}|${list.filter(i=>i.purchased).length}`};
 run(`openDemoWorkspace('trip');db.legacyPage='';db.trips.find(t=>t.id===db.active).start='2027-02-12';db.shoppingItems=[];
  for(let i=0;i<20;i++)db.shoppingItems.push({id:'n'+i,trip:db.active,year:2027,name:'Item '+i,quantity:1,purchased:false,unitPriceCents:100});
  db.shoppingItems.push({id:'v1',trip:db.active,year:2026,name:'ITEM 1',quantity:1,purchased:true,unitPriceCents:77},{id:'v2',trip:db.active,year:2026,name:'Carvão',quantity:2,purchased:true,unitPriceCents:900,purchaseSubmissionId:'x'});
  db.shoppingYear=2026;db.simplePage='financeiro';db.simpleFinanceTab='mercado';render()`);
 // Um ano antigo lembrado no aparelho não muda a lista do grupo.
 assert.equal(sent(),'2027|20|0');assert.equal(d.querySelectorAll('.market-sheet-row').length,20);assert(!d.querySelector('[data-shopping-year]'));assert.match(d.querySelector('#app').textContent,/Lista antiga, só para consulta · 2 itens/);
 assert.equal(run('shoppingPlannedTotal()'),2000);
 await click('[data-merge-old-shopping]');await tick();await ok();assert.equal(sent(),'2027|21|0');
 assert.deepEqual(JSON.parse(run(`JSON.stringify(db.shoppingItems.filter(i=>i.year===2027&&['Carvão','Item 1'].includes(i.name)).map(i=>[i.name,i.purchased,i.previousUnitPriceCents,i.purchaseSubmissionId||'']).sort())`)),[['Carvão',false,900,''],['Item 1',false,77,'']]);
 assert(!d.querySelector('[data-merge-old-shopping]'));assert.equal(run(`db.shoppingItems.filter(i=>i.year===2026).length`),2,'Nada é apagado');
 // O formulário rápido entra como “a comprar”, mesmo sem preço.
 const form=d.querySelector('#market-quick-add');form.elements.marketQuickName.value='Gelo';form.elements.marketQuickPrice.value='';form.querySelector('.button.primary').click();await tick();assert.equal(run(`db.shoppingItems.find(i=>i.name==='Gelo').purchased`),false);
 // Desmarcar não toca em compra registrada.
 run(`db.shoppingItems.find(i=>i.id==='n0').purchased=true;Object.assign(db.shoppingItems.find(i=>i.id==='n2'),{purchased:true,purchaseSubmissionId:'nota'});render()`);await click('[data-unmark-shopping]');await tick();await ok();assert.equal(run(`[db.shoppingItems.find(i=>i.id==='n0').purchased,db.shoppingItems.find(i=>i.id==='n2').purchased].join()`),'false,true');
 // Viagem que só tem lista de outro ano continua usando essa lista.
 run(`db.shoppingItems=[{id:'u',trip:db.active,year:2026,name:'Sal',quantity:1,purchased:false}]`);assert.equal(sent(),'2026|1|0');
 // Snapshot salvo com o ano errado é reenviado ao abrir.
 run(`window.syncs=0;scheduleOnlineSync=()=>{syncs++};db.shoppingItems=[{id:'a',trip:db.active,year:2027,name:'A',quantity:1,purchased:false},{id:'b',trip:db.active,year:2026,name:'B',quantity:1,purchased:true}];window.bundle=tripBundleFor(db.active)`);
 run(`mergeOnlineBundle(structuredClone(bundle),'remote',1)`);assert.equal(run('syncs'),0);run(`mergeOnlineBundle({...structuredClone(bundle),shoppingYear:2026},'remote',1)`);assert.equal(run('syncs'),1);
 // Participante: “Comprei” só no que falta, ligado ao item certo.
 run(`juntoOnline.user={id:'guest'};juntoOnline.participantTripId='remote';document.querySelector('#app').innerHTML='<div class="participant-portal"></div>';
  purchaseWorkspaceKey='guest:remote';purchaseWorkspace={organizer:false,items:[{id:'i1',name:'Arroz',purchased:true},{id:'i2',name:'Gelo',purchased:false}],batches:[],submissions:[]};
  renderGuestSharedSections({trip:{},summary:{},shared_details:{confirmed:[],pending:[],shopping:[{name:'Arroz',quantity:1,purchased:true,totalCents:1},{name:'Gelo',quantity:1,purchased:false,totalCents:1}]}});window.p=decoratePurchaseWorkspace()`);await w.p;
 assert.deepEqual([...d.querySelectorAll('#guest-shopping tbody [data-purchase-for-item]')].map(b=>b.dataset.purchaseForItem),['i2']);assert(d.querySelector('#guest-shopping [data-export-shopping]'));
 assert.deepEqual(errors,[]);await new Promise(r=>setTimeout(r,1000));dom.window.close();console.log('PASS single shopping list: group year, old list merge, quick add, unmark, snapshot repair, guest purchase button');
})().catch(e=>{console.error(e);dom.window.close();process.exitCode=1});
