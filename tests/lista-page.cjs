// Página pública /lista: escolher vários itens, informar o nome (participante ou novo), lembrar a pessoa e desistir.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..');
const TOKEN='a'.repeat(64);
function page(token=TOKEN,categories){
  const html=fs.readFileSync(path.join(root,'lista.html'),'utf8').replace(/<script src="([^"]+)"><\/script>/g,(m,src)=>`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8')}</script>`);
  const errors=[],vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));
  const server={calls:[],fail:null,data:{status:'open',name:'Natal 2026',date:'2026-12-24',people:[{ref:'p-lia',name:'Vó Lia'},{ref:'p-ric',name:'Ricardo'}],items:[
    {id:'pudim',name:'Pudim <b>caseiro</b>',category:'Sobremesas',quantity:2,unit:'unidades',note:'Sem lactose',can_choose:true,remaining:2,claims:[]},
    {id:'farofa',name:'Farofa',category:'Acompanhamentos',quantity:1,unit:'travessa',note:'',can_choose:true,remaining:1,claims:[]},
    {id:'peru',name:'Peru',category:'Pratos principais',quantity:1,unit:'unidade',note:'',can_choose:true,remaining:0,claims:[{id:'c0',label:'Tia Rosa',quantity:1,mine:false}]},
    {id:'refri',name:'Refrigerante',category:'Bebidas',quantity:6,unit:'garrafas',note:'',can_choose:true,remaining:6,claims:[]}]}};
  if(categories)server.data.categories=categories;
  const dom=new JSDOM(html,{url:`https://junto.test/lista?t=${token}`,runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){
    w.scrollTo=()=>{};w.confirm=()=>true;
    w.fetch=async(url,options)=>{const name=url.split('/rpc/')[1],args=JSON.parse(options.body);server.calls.push({name,args});
      if(server.fail){const message=server.fail;server.fail=null;return {ok:false,status:400,json:async()=>({message})}}
      if(name==='claim_potluck_by_link'){args.selections.forEach(s=>{const it=server.data.items.find(i=>i.id===s.item_id);it.remaining-=s.quantity;it.claims.push({id:'n-'+s.item_id,label:args.person_ref?server.data.people.find(p=>p.ref===args.person_ref).name:args.person_name,quantity:s.quantity,mine:true})})}
      if(name==='unclaim_potluck_by_link'){server.data.items.forEach(it=>{const c=it.claims.find(c=>c.id===args.claim_id);if(c){it.remaining+=c.quantity;it.claims=it.claims.filter(x=>x!==c)}})}
      return {ok:true,status:200,json:async()=>JSON.parse(JSON.stringify(server.data))}};
  }});
  return {w:dom.window,doc:dom.window.document,server,errors};
}
const tick=()=>new Promise(r=>setTimeout(r,20));
(async()=>{
  let ctx;
  try{
    ctx=page();const {w,doc,server}=ctx;await tick();
    // Lista: título, data, categorias, item completo travado, HTML escapado.
    assert.equal(doc.querySelector('.lista-question').textContent,'O que você vai levar?');
    assert(doc.querySelector('.lista-event').textContent.includes('24 de dezembro'));
    assert(!doc.querySelector('.lista-items b b'),'nome do item escapado');
    assert(doc.querySelector('[data-toggle="peru"]').disabled);assert(doc.querySelector('.lista-item.full').textContent.includes('Tia Rosa'));
    assert.deepEqual([...doc.querySelectorAll('.lista-group')].map(h=>h.textContent),['Pratos principais','Acompanhamentos','Sobremesas','Bebidas']);
    assert(!doc.querySelector('.lista-menu'),'filtros recolhidos');assert(!doc.querySelector('.lista-filter').textContent.includes('Mostrar'));
    assert.deepEqual([...doc.querySelectorAll('.lista-filter-toggle b')].map(b=>b.textContent),['Categorias','Pessoas']);
    doc.querySelector('[data-menu="cat"]').click();
    doc.querySelector('[data-tab="Bebidas"]').click();assert.deepEqual([...doc.querySelectorAll('.lista-item-text b')].map(b=>b.textContent),['Refrigerante']);
    assert(!doc.querySelector('.lista-menu'));assert(doc.querySelector('[data-menu="cat"]').textContent.includes('Bebidas'));
    doc.querySelector('.lista-filter-clear').click();assert.equal(doc.querySelectorAll('.lista-item').length,4);
    // Pessoas: menu da direita; tocar no nome mostra o que a pessoa leva.
    doc.querySelector('[data-menu="who"]').click();
    doc.querySelector('[data-who="person:tia rosa"]').click();
    assert(doc.querySelector('.lista-person-summary').textContent.includes('O que Tia Rosa vai levar'));
    assert.deepEqual([...doc.querySelectorAll('.lista-item-text b')].map(b=>b.textContent),['Peru']);
    doc.querySelector('[data-who="all"]').click();
    assert(doc.querySelector('[data-next]').disabled,'sem item escolhido não continua');

    // Escolher dois itens e ajustar a quantidade.
    doc.querySelector('[data-toggle="pudim"]').click();doc.querySelector('[data-toggle="refri"]').click();
    assert.equal(doc.querySelector('[data-next]').textContent,'Continuar · 2 itens');
    const minus=()=>doc.querySelector('[data-qty="refri"][data-step="-1"]');
    for(let i=0;i<4;i++)minus().click();
    assert.equal(doc.querySelector('[data-qty-input="refri"]').value,'2');
    const typed=doc.querySelector('[data-qty-input="refri"]');typed.value='99';typed.dispatchEvent(new w.Event('change',{bubbles:true}));
    assert.equal(doc.querySelector('[data-qty-input="refri"]').value,'6','digitar acima do que falta fica no máximo');
    for(let i=0;i<4;i++)minus().click();
    doc.querySelector('[data-next]').click();

    // Nome: digitar "li" encontra Vó Lia (sem acento/maiúscula); tocar envia as escolhas.
    assert.equal(doc.querySelector('.lista-question').textContent,'Qual é o seu nome?');
    const input=doc.querySelector('#lista-name');input.value='li';input.dispatchEvent(new w.Event('input'));
    const lia=[...doc.querySelectorAll('[data-person-ref]')].find(b=>b.textContent==='Vó Lia');assert(lia);
    assert(!doc.querySelector('.lista-person.new'),'com 2 letras e nome encontrado, não oferece nome novo');
    assert(!doc.querySelector('[data-person-ref="p-ric"]'),'filtra pelo que foi digitado');
    lia.click();await tick();
    const claim=server.calls.find(c=>c.name==='claim_potluck_by_link');
    assert.equal(claim.args.person_ref,'p-lia');assert.equal(claim.args.raw_token,'a'.repeat(64));
    assert.deepEqual(claim.args.selections,[{item_id:'pudim',quantity:2},{item_id:'refri',quantity:2}]);
    assert(/^[a-f0-9]{64}$/.test(claim.args.device_key));
    assert(doc.querySelector('.lista-done h1').textContent.includes('Pronto, Vó Lia!'));

    // Volta: "Você vai levar" com Desistir; próxima escolha já oferece "Sou Vó Lia".
    doc.querySelector('[data-again]').click();
    assert(doc.querySelector('.lista-mine').textContent.includes('Refrigerante'));
    doc.querySelector('[data-menu="who"]').click();doc.querySelector('[data-who="mine"]').click();
    assert(doc.querySelector('.lista-person-summary').textContent.includes('O que você vai levar'));
    assert.deepEqual([...doc.querySelectorAll('.lista-item-text b')].map(b=>b.textContent),['Pudim <b>caseiro</b>','Refrigerante']);
    doc.querySelector('[data-who="all"]').click();
    doc.querySelector('[data-unclaim="n-refri"]').click();await tick();
    assert(!doc.querySelector('.lista-mine').textContent.includes('Refrigerante'));
    doc.querySelector('[data-toggle="farofa"]').click();doc.querySelector('[data-next]').click();
    assert(doc.querySelector('.lista-person.remembered').textContent.includes('Vó Lia'));

    // Outra pessoa pegou antes: aviso e volta para a lista atualizada.
    server.fail='not enough remaining: Farofa';
    doc.querySelector('.lista-person.remembered').click();await tick();await tick();
    assert(doc.querySelector('.lista-error').textContent.includes('Farofa'));assert(doc.querySelector('.lista-question').textContent==='O que você vai levar?');
    w.close();

    // Nome novo (não cadastrado) e link inválido.
    ctx=page();await tick();
    ctx.doc.querySelector('[data-toggle="farofa"]').click();ctx.doc.querySelector('[data-next]').click();
    const name=ctx.doc.querySelector('#lista-name');name.value='  Tio   Beto ';name.dispatchEvent(new ctx.w.Event('input'));
    const novo=ctx.doc.querySelector('.lista-person.new');assert(novo.textContent.includes('“Tio Beto”'));novo.click();await tick();
    const c2=ctx.server.calls.find(c=>c.name==='claim_potluck_by_link');assert.equal(c2.args.person_ref,'');assert.equal(c2.args.person_name,'Tio Beto');
    ctx.w.close();
    // Ordem de categorias definida pelo organizador.
    ctx=page(TOKEN,['Bebidas','Sobremesas']);await tick();
    assert.deepEqual([...ctx.doc.querySelectorAll('.lista-group')].map(h=>h.textContent),['Bebidas','Sobremesas','Acompanhamentos','Pratos principais']);
    ctx.w.close();
    ctx=page('nada');await tick();
    assert(ctx.doc.querySelector('.lista-notice').textContent.includes('Link inválido'));assert.equal(ctx.server.calls.length,0);
    assert.deepEqual(ctx.errors,[]);
    console.log('PASS lista page: categories, multi-select with quantity, name search, new name, remembered person, unclaim, conflict message, invalid link');
  }catch(error){console.error(error,ctx?.errors);process.exitCode=1}finally{ctx?.w.close()}
})();
