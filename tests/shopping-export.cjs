const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.unodev.com.br/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,d=w.document,run=source=>w.eval(source),tick=()=>new Promise(r=>setTimeout(r,40));
const click=async selector=>{const node=d.querySelector(selector);assert(node,'Missing '+selector);node.click();await tick()};
(async()=>{await tick();
 run(`openDemoWorkspace('trip');db.legacyPage='';db.shoppingItems=[
  {id:'s1',trip:db.active,year:2027,name:'Arroz & feijão',quantity:2,unit:'1kg',category:'Mercearia',purchased:true,unitPriceCents:1000},
  {id:'s2',trip:db.active,year:2027,name:'=1+1',quantity:1.5,unit:'',category:'Bebidas',purchased:false,unitPriceCents:400},
  {id:'s3',trip:'outra',year:2027,name:'De outra viagem',quantity:1,purchased:false}];db.shoppingYear=2027;db.simplePage='financeiro';db.simpleFinanceTab='mercado';render()`);
 w.opened=[];w.open=url=>{w.opened.push(url);return null};
 await click('[data-export-shopping]');const form=d.querySelector('#shopping-export');assert(form);
 await click('[data-shopping-export="whatsapp"]');let text=decodeURIComponent(w.opened[0].split('text=')[1]);
 assert(w.opened[0].startsWith('https://wa.me/?text='));assert(text.includes('✅ Arroz & feijão — 2 × 1 kg'));assert(text.includes('⬜ =1+1 — 1,5 unidades'));assert(!text.includes('De outra viagem'));assert(!text.includes('R$'));assert(text.indexOf('*Bebidas*')<text.indexOf('*Mercearia*'));
 form.elements.shoppingExportScope.value='pending';form.elements.shoppingExportPrices.checked=true;await click('[data-shopping-export="whatsapp"]');text=decodeURIComponent(w.opened[1].split('text=')[1]);assert(!text.includes('Arroz'));assert.match(text,/Total: R\$\s6,00/);
 const csv=run('shoppingExportCsv(shoppingExportItems(),true)');assert(csv.startsWith('\ufeff"Categoria";"Item"'));assert(csv.includes('"\'=1+1";"1,5"'),'Nome não pode virar fórmula no Excel');assert(csv.includes('"20,00"'));
 let printed='';w.print=()=>{printed=d.querySelector('.shopping-print').textContent;w.dispatchEvent(new w.Event('afterprint'))};form.elements.shoppingExportScope.value='all';await click('[data-shopping-export="print"]');assert(printed.includes('Arroz & feijão'));assert(!d.querySelector('.shopping-print'));
 run(`juntoOnline.participantTripId='remote';compactGuestShopping=[{name:'Gelo',quantity:1,unit:'5kg',purchased:false,totalCents:900}]`);assert.deepEqual(run('shoppingExportItems().map(i=>i.name).join()'),'Gelo');run('juntoOnline.participantTripId=null');
 run(`db.simplePage='inicio';render()`);assert.match(d.querySelector('[data-share-created-event]').textContent,/Enviar link da viagem/);
 assert.deepEqual(errors,[]);await new Promise(r=>setTimeout(r,1000));dom.window.close();console.log('PASS shopping list export: WhatsApp, pending filter, prices, CSV formula guard, print, guest list');
})().catch(e=>{console.error(e);dom.window.close();process.exitCode=1});
