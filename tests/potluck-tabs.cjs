// "Cada um leva": abas por categoria, "Falta alguém", botão "Eu levo" direto na linha, categoria nova e envio da lista.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.test/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};w.open=(url)=>{w.opened=url}}});
const w=dom.window,doc=w.document,run=source=>{const s=doc.createElement('script');s.textContent=source;doc.body.append(s);s.remove()},tick=()=>new Promise(r=>setTimeout(r,35));
const tabs=()=>[...doc.querySelectorAll('[data-potluck-tab].potluck-tab')].map(t=>t.textContent.replace(/\s+/g,' ').trim());
const names=()=>[...doc.querySelectorAll('[data-potluck-list] .potluck-row-name strong')].map(n=>n.textContent);
(async()=>{try{
  await tick();
  run(`window.calls=[];window.fixture={organizer:true,can_choose:true,mode:'potluck',allow_extras:true,revision:1,items:[
     {id:'peru',name:'Peru',category:'Pratos principais',quantity:1,unit:'unidade',note:'',from_list:true,claims:[{id:'c1',label:'Vó Lia',quantity:1,scope:'family',delivered:false}]},
     {id:'arroz',name:'Arroz',category:'Acompanhamentos',quantity:2,unit:'travessas',note:'',from_list:true,claims:[]},
     {id:'farofa',name:'Farofa',category:'Acompanhamentos',quantity:1,unit:'travessa',note:'',from_list:true,claims:[]},
     {id:'pudim',name:'Pudim',category:'Sobremesas',quantity:2,unit:'unidades',note:'Sem lactose, por favor',from_list:true,claims:[{id:'c2',label:'Tia Rosa',quantity:1,scope:'person',delivered:false}]},
     {id:'coxinha',name:'Coxinha',category:'Salgados',quantity:50,unit:'unidades',note:'',from_list:true,claims:[]}]};
   juntoOnline.user={id:'owner'};juntoOnline.participantTripId='remote';purchaseTripId=()=>juntoOnline.participantTripId;
   juntoOnline.client={rpc:async(name,args)=>{window.calls.push({name,args});if(name==='get_event_potluck')return {data:structuredClone(window.fixture)};
     if(name==='change_event_potluck'){if(args.action==='claim'){const it=window.fixture.items.find(i=>i.id===args.body.item_id);it.claims.push({id:'new',own:true,label:args.body.label||'Você',quantity:Number(args.body.quantity),scope:args.body.scope,delivered:false})}
       if(args.action==='item')window.fixture.items.push({...args.body,id:'added',from_list:true,claims:[]});window.fixture.revision++;return {data:structuredClone(window.fixture)}}return {data:[]}}};
   document.querySelector('#app').innerHTML='<div class="participant-portal"><header class="participant-portal-head"><h1>Natal 2026</h1></header></div>';window.refresh=decoratePotluck(true);`);
  await w.refresh;

  // Abas com contagem: Todos, Falta alguém e as categorias usadas (padrão primeiro, nova antes de "Outros").
  assert.deepEqual(tabs(),['Todas as categorias 5','Falta alguém 4','Pratos principais 1','Acompanhamentos 2','Sobremesas 1','Salgados 1']);
  assert.deepEqual([...doc.querySelectorAll('.potluck-group-title')].map(h=>h.textContent),['Pratos principais','Acompanhamentos','Sobremesas','Salgados'],'Todos agrupado por categoria');

  // Dois filtros na mesma linha, ambos "Todos": categorias à esquerda, pessoas à direita.
  const pick=kind=>doc.querySelector(`[data-potluck-filter-open="${kind}"]`),menu=kind=>doc.querySelector(`[data-potluck-filter-menu="${kind}"]`);
  assert.equal(pick('cat').textContent.trim().replace(/\s+/g,' '),'Categorias ▾');assert.equal(pick('who').textContent.trim().replace(/\s+/g,' '),'Pessoas ▾');
  assert(pick('who').classList.contains('who'),'pessoas com cor própria');
  assert(!doc.querySelector('.potluck-filter-row').textContent.includes('Mostrar'));
  assert(menu('cat').hidden&&menu('who').hidden,'menus recolhidos');assert(!doc.querySelector('.potluck-filter-clear'));
  pick('cat').click();assert(!menu('cat').hidden&&menu('who').hidden);
  // Filtrar por categoria e por "Falta alguém"; a escolha fica lembrada.
  doc.querySelector('[data-potluck-tab="Sobremesas"]').click();
  assert.deepEqual(names(),['Pudim']);assert(doc.querySelector('[data-potluck-tab="Sobremesas"]').classList.contains('active'));
  assert(pick('cat').textContent.includes('Sobremesas'));assert(menu('cat').hidden,'menu fecha ao escolher');
  doc.querySelector('.potluck-filter-clear').click();assert.equal(names().length,5,'✕ volta para todos');
  // Pessoas: o menu da direita lista quem já escolheu; tocar no nome mostra o que a pessoa leva.
  pick('who').click();assert(!menu('who').hidden&&menu('cat').hidden);
  assert.deepEqual([...menu('who').querySelectorAll('button')].map(t=>t.textContent.replace(/\s+/g,' ').trim()),['Todas as pessoas 2','Tia Rosa 1','Vó Lia 1']);
  doc.querySelector('[data-potluck-who="person:tia rosa"]').click();
  assert.deepEqual(names(),['Pudim']);assert(pick('who').textContent.includes('Tia Rosa'));
  assert(doc.querySelector('.potluck-person-summary').textContent.includes('O que Tia Rosa vai levar'));
  assert(doc.querySelector('.potluck-person-summary').textContent.includes('Pudim · 1 unidades'));
  // Os dois filtros combinam: Tia Rosa + Acompanhamentos = nada.
  doc.querySelector('[data-potluck-tab="Acompanhamentos"]').click();assert.deepEqual(names(),[]);
  doc.querySelector('[data-potluck-tab="all"]').click();doc.querySelector('[data-potluck-who="all"]').click();
  doc.querySelector('[data-potluck-tab="pending"]').click();
  assert.deepEqual(names(),['Arroz','Farofa','Pudim','Coxinha']);
  run('window.refresh=decoratePotluck(true)');await w.refresh;
  assert(doc.querySelector('[data-potluck-tab="pending"]').classList.contains('active'),'aba lembrada depois de atualizar');

  // "Eu levo" aparece direto na linha só onde falta alguém; abre formulário curto com a quantidade que falta.
  assert.equal(doc.querySelectorAll('.potluck-quick-claim').length,4);
  doc.querySelector('[data-potluck-item="pudim"] .potluck-quick-claim').click();await tick();
  assert(!doc.querySelector('[data-potluck-item="pudim"]').open,'o botão não abre/fecha o item');
  assert.equal(doc.getElementById('modal-title').textContent,'Vou levar: Pudim');
  assert(doc.querySelector('.potluck-choose-summary').textContent.includes('Ainda faltam 1 unidades'));
  assert(doc.querySelector('.potluck-choose-summary').textContent.includes('Sem lactose'));
  assert.equal(doc.querySelector('#potluck-form [name=quantity]').value,'1');
  assert(!doc.querySelector('.potluck-more').open,'opções de casal/família recolhidas');
  assert.equal(doc.querySelector('#potluck-form .primary').textContent,'Confirmar');
  doc.querySelector('#potluck-form .primary').click();await tick();await tick();
  const claim=w.calls.find(c=>c.args?.action==='claim');assert.equal(claim.args.body.item_id,'pudim');assert.equal(Number(claim.args.body.quantity),1);
  assert(doc.querySelector('.potluck-mine').open,'"Você vai levar" aberto depois de escolher');
  assert(doc.querySelector('.potluck-mine summary').textContent.includes('Você vai levar 1 item'));
  assert(!doc.querySelector('[data-potluck-item="pudim"] .potluck-quick-claim'),'item completo some do "Eu levo"');
  doc.querySelector('[data-potluck-tab="all"]').click();doc.querySelector('[data-potluck-who="mine"]').click();
  assert.deepEqual(names(),['Pudim']);assert(doc.querySelector('.potluck-person-summary').textContent.includes('O que você vai levar'));
  doc.querySelector('[data-potluck-who="all"]').click();

  // Categoria nova no formulário do organizador.
  doc.querySelector('[data-potluck-add]').click();await tick();
  const select=doc.querySelector('#potluck-form [data-potluck-category]');
  assert([...select.options].some(o=>o.value==='Salgados'),'categorias criadas aparecem na lista');
  select.value='';select.dispatchEvent(new w.Event('change',{bubbles:true}));
  const custom=doc.querySelector('#potluck-form [name=category_new]');assert(!custom.closest('[hidden]'));assert(custom.required);
  custom.value='Descartáveis';custom.dispatchEvent(new w.Event('input',{bubbles:true}));
  doc.querySelector('#potluck-form [name=name]').value='Pratos descartáveis';
  doc.querySelector('#potluck-form .primary').click();await tick();await tick();
  const added=w.calls.find(c=>c.args?.action==='item');assert.equal(added.args.body.category,'Descartáveis');
  assert(tabs().some(t=>t.startsWith('Descartáveis')));

  // Lista em texto para o WhatsApp, por categoria.
  doc.querySelector('[data-potluck-share]').click();await tick();
  const text=decodeURIComponent(w.opened.split('text=')[1]);
  assert(w.opened.startsWith('https://wa.me/?text='));
  assert(text.startsWith('*Natal 2026 — o que cada um leva*'),text);
  assert(text.includes('*Acompanhamentos*\n🔸 Arroz — falta 2 travessas'));assert(!text.includes('⬜'),'sem símbolo que vira "?" em alguns celulares');
  assert(text.includes('✅ Peru — Vó Lia'));
  assert(text.includes('✅ Pudim — Tia Rosa, Você'));

  assert(text.endsWith('Responda aqui o que você vai levar 😊'),'sem a migration, o texto segue sem link');
  // Com a migration: o organizador recebe o link da lista e ele vai no fim do texto.
  run(`const previous=juntoOnline.client.rpc;juntoOnline.client.rpc=async(name,args)=>name==='get_potluck_share_link'?(window.linkArgs=args,{data:'${'c'.repeat(64)}',error:null}):previous(name,args);`);
  doc.querySelector('[data-potluck-share]').click();await tick();
  const withLink=decodeURIComponent(w.opened.split('text=')[1]);
  assert(withLink.endsWith('https://junto.test/lista?t='+'c'.repeat(64)),withLink.slice(-120));
  assert.equal(w.linkArgs.target_trip,'remote');assert.equal(w.linkArgs.renew,false);

  await tick();assert.deepEqual(errors,[]);
  console.log('PASS potluck tabs: category tabs with counts, pending filter remembered, quick "Eu levo", short form, custom category, WhatsApp text');
}catch(error){console.error(error,errors);process.exitCode=1}finally{w.close()}})();
