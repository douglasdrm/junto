const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.unodev.com.br/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,d=w.document,run=source=>w.eval(source),tick=()=>new Promise(r=>setTimeout(r,40));
const click=async selector=>{const node=d.querySelector(selector);assert(node,'Missing '+selector);node.click();await tick()};
(async()=>{await tick();
 run(`openDemoWorkspace('trip');db.legacyPage='';db.simplePage='inicio';render()`);const app=()=>d.querySelector('#app');
 const labels=[...app().querySelectorAll('.simple-metrics .metric-label')].map(node=>node.textContent);assert.deepEqual(labels,['Disponível','Falta arrecadar','Gastos']);

 // Contribuições: duas abas, e as visões antigas salvas continuam abrindo.
 for(const [saved,active] of [['monthly','monthly'],['costs','monthly'],['people','monthly'],['history','history'],['evolution','history']]){
  run(`db.simplePage='contribuicoes';db.contributionViewByTrip[db.active]='${saved}';render()`);const tabs=[...d.querySelectorAll('[data-contribution-view]')];assert.equal(tabs.length,2);assert.equal(tabs.find(tab=>tab.classList.contains('selected')).dataset.contributionView,active);
 }
 assert(d.querySelector('#simple-balance'),'O saldo com rendimento continua editável');
 run(`db.contributionViewByTrip[db.active]='monthly';render()`);assert.match(app().textContent,/Quanto cada pessoa custa/);

 // Participantes: cadastro recolhido, e fica aberto enquanto se cadastra em sequência.
 run(`db.simplePage='pessoas';render()`);let add=d.querySelector('[data-people-add]');assert.equal(add.open,false);assert(add.querySelector('#simple-person')&&add.querySelector('[data-saved-people]'));
 add.open=true;await tick();const form=d.querySelector('#simple-person');form.elements.simplePersonName.value='Gabi';form.querySelector('.button.primary').click();await tick();
 assert.equal(d.querySelector('[data-people-add]').open,true);assert.match(d.querySelector('.people-list').textContent,/Gabi/);

 // Mais: dois cartões; páginas antigas salvas não quebram; nenhum botão morto nas configurações.
 run(`db.simplePage='mais';db.legacyPage='busca';render()`);assert.equal(d.querySelectorAll('.optional-grid button').length,2);assert(!d.querySelector('[data-close-legacy]'));
 await click('[data-open-legacy="admin"]');assert(d.querySelector('#export')&&d.querySelector('#import')&&d.querySelector('#reset'));assert.equal(app().querySelectorAll('[data-page]').length,0);
 await click('.card [data-simple-page="pessoas"]');assert.equal(run('db.simplePage+"|"+db.legacyPage'),'pessoas|');
 // Quem tinha uma página antiga salva abre o app normalmente.
 run(`db.page='busca';db.legacyPage='financeiro';render()`);assert(app().textContent.length>100);
 assert.deepEqual(errors,[]);await new Promise(r=>setTimeout(r,1000));dom.window.close();console.log('PASS lean overview, contributions, participants and settings');
})().catch(e=>{console.error(e);dom.window.close();process.exitCode=1});
