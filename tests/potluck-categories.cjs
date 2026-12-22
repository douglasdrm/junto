// "Cada um leva": o organizador cria, renomeia, ordena e remove categorias; as abas seguem a ordem salva.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.test/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,doc=w.document,run=source=>{const s=doc.createElement('script');s.textContent=source;doc.body.append(s);s.remove()},tick=()=>new Promise(r=>setTimeout(r,35));
const reopen=async()=>{run(`document.querySelector('#app').innerHTML='<header class="page-head"><h1>Natal</h1></header>';window.refresh=decoratePotluck(true);`);await w.refresh;await tick()};
const tabs=()=>[...doc.querySelectorAll('[data-potluck-tab].potluck-tab')].map(t=>t.dataset.potluckTab).filter(t=>!['all','pending'].includes(t));
const rows=()=>[...doc.querySelectorAll('#potluck-categories-form .potluck-category-row:not([hidden]) input')].map(i=>i.value);
(async()=>{try{
  await tick();
  run(`window.calls=[];window.missing=false;
    db.trips=[{id:'local',name:'Natal',eventType:'celebration'}];db.active='local';db.simplePage='inicio';
    window.fixture={organizer:true,can_choose:true,mode:'potluck',allow_extras:true,revision:1,categories:null,items:[
      {id:'pudim',name:'Pudim',category:'Sobremesas',quantity:2,unit:'un',note:'',from_list:true,claims:[]},
      {id:'refri',name:'Refri',category:'Bebidas',quantity:2,unit:'un',note:'',from_list:true,claims:[]},
      {id:'farofa',name:'Farofa',category:'Acompanhamentos',quantity:1,unit:'un',note:'',from_list:true,claims:[]},
      {id:'copos',name:'Copos',category:'Outros',quantity:1,unit:'pct',note:'',from_list:true,claims:[]}]};
    juntoOnline.user={id:'owner'};juntoOnline.participantTripId=null;activeOnlineLink=()=>({tripId:'remote',revision:1});scheduleOnlineSync=()=>{};
    juntoOnline.client={rpc:async(name,args)=>{window.calls.push({name,args:JSON.parse(JSON.stringify(args||{}))});
      if(window.missing&&name!=='get_event_potluck')return {data:null,error:{code:'PGRST202',message:'Could not find the function'}};
      const f=window.fixture;
      if(name==='save_potluck_categories'){args.renames.forEach(r=>f.items.forEach(i=>{if(i.category===r.from)i.category=r.to}));f.items.forEach(i=>{if(i.category!=='Outros'&&!args.categories.includes(i.category))i.category='Outros'});f.categories=args.categories}
      return {data:JSON.parse(JSON.stringify(f)),error:null}}};`);
  await reopen();
  assert.deepEqual(tabs(),['Acompanhamentos','Sobremesas','Bebidas','Outros'],'sem categorias salvas: ordem padrão');

  doc.querySelector('[data-potluck-settings]').click();await tick();doc.querySelector('[data-potluck-categories]').click();await tick();
  assert.equal(doc.getElementById('modal-title').textContent,'Categorias da lista');
  assert.deepEqual(rows(),['Pratos principais','Acompanhamentos','Sobremesas','Bebidas'],'padrões aparecem mesmo vazias; Outros fica fora');
  const row=name=>[...doc.querySelectorAll('#potluck-categories-form .potluck-category-row')].find(r=>r.dataset.original===name);
  row('Sobremesas').querySelector('input').value='Doces';                       // renomear
  row('Bebidas').querySelector('[data-category-move="-1"]').click();             // subir Bebidas
  row('Bebidas').querySelector('[data-category-move="-1"]').click();
  row('Pratos principais').querySelector('[data-category-remove]').click();      // remover vazia
  row('Acompanhamentos').querySelector('[data-category-remove]').click();        // remover com item
  doc.querySelector('[data-category-add]').click();
  doc.querySelector('#potluck-categories-form .potluck-category-row:last-child input').value='  Salgados ';
  assert.deepEqual(rows(),['Bebidas','Doces','  Salgados ']);
  doc.querySelector('#potluck-categories-form .primary').click();await tick();
  assert(doc.querySelector('.confirm-bg').textContent.includes('1 item vai para “Outros”'));
  doc.querySelector('.confirm-bg [data-confirm-ok]').click();await tick();await tick();
  const saved=w.calls.filter(c=>c.name==='save_potluck_categories')[0].args;
  assert.equal(saved.target_trip,'remote');
  assert.equal(JSON.stringify(saved.categories),JSON.stringify(['Bebidas','Doces','Salgados']));
  assert.equal(JSON.stringify(saved.renames),JSON.stringify([{from:'Sobremesas',to:'Doces'}]));
  assert.deepEqual(tabs(),['Bebidas','Doces','Outros'],'abas seguem a ordem salva');
  assert(doc.querySelector('#toasts').textContent.includes('Categorias salvas.'));

  // Formulário de item oferece todas as categorias na ordem, inclusive a vazia.
  doc.querySelector('[data-potluck-add]').click();await tick();
  assert.deepEqual([...doc.querySelectorAll('#potluck-form [name=category] option')].map(o=>o.textContent),['Bebidas','Doces','Salgados','Outros','Outra categoria…']);
  run(`closeModal()`);

  // Nome repetido é recusado antes de enviar.
  doc.querySelector('[data-potluck-settings]').click();await tick();doc.querySelector('[data-potluck-categories]').click();await tick();
  doc.querySelector('[data-category-add]').click();doc.querySelector('#potluck-categories-form .potluck-category-row:last-child input').value='doces';
  doc.querySelector('#potluck-categories-form .primary').click();await tick();
  assert(doc.querySelector('#toasts').textContent.includes('mesmo nome'));
  assert.equal(w.calls.filter(c=>c.name==='save_potluck_categories').length,1);
  run(`closeModal()`);

  // Sem a migration: aviso com o nome certo.
  run(`window.missing=true`);
  doc.querySelector('[data-potluck-settings]').click();await tick();doc.querySelector('[data-potluck-categories]').click();await tick();
  doc.querySelector('#potluck-categories-form .primary').click();await tick();
  assert(doc.querySelector('#toasts').textContent.includes('migration 20261204120000'));
  run(`closeModal();window.missing=false`);

  await new Promise(r=>setTimeout(r,120));assert.deepEqual(errors,[]);
  console.log('PASS potluck categories: rename, reorder, remove to Outros, create, item form order, duplicate check, missing-migration notice');
}catch(error){console.error(error,errors);process.exitCode=1}finally{w.close()}})();
