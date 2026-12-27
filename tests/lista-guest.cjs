// Página /lista: link pessoal (recebido depois da primeira escolha) e pedido para participar pelo Juntô.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..');
const LIST='a'.repeat(64),GUEST='9'.repeat(64);
function page(query,storage={}){
  const html=fs.readFileSync(path.join(root,'lista.html'),'utf8').replace(/<script src="([^"]+)"><\/script>/g,(m,src)=>`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8')}</script>`);
  const errors=[],vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e.message));
  const items=()=>[
    {id:'pudim',name:'Pudim',category:'Sobremesas',quantity:3,unit:'un',note:'',can_choose:true,remaining:2,claims:[{id:'c-beto',label:'Beto',quantity:1,mine:query.startsWith('?g=')}]},
    {id:'farofa',name:'Farofa',category:'Acompanhamentos',quantity:1,unit:'travessa',note:'',can_choose:true,remaining:1,claims:[]}];
  const server={calls:[],guest:{name:'Beto',join_status:'none',in_event:false,member:false},items:items()};
  const view=extra=>({status:'open',allow_extras:true,categories:['Sobremesas','Salgados e petiscos'],name:'Natal 2026',date:'2026-12-24',people:[{ref:'p-lia',name:'Vó Lia'}],items:JSON.parse(JSON.stringify(server.items)),...extra});
  const dom=new JSDOM(html,{url:`https://junto.test/lista${query}`,runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){
    w.scrollTo=()=>{};w.confirm=()=>true;Object.entries(storage).forEach(([k,v])=>w.localStorage.setItem(k,v));
    w.fetch=async(url,options)=>{const name=url.split('/rpc/')[1],args=JSON.parse(options.body);server.calls.push({name,args});
      if(name==='claim_potluck_by_link'){server.items[1].claims.push({id:'c-new',label:args.person_name,quantity:1,mine:true});server.items[1].remaining=0;return {ok:true,json:async()=>view({guest_token:GUEST,guest_name:args.person_name})}}
      if(name==='add_potluck_extra_by_link'){server.items.push({id:'extra1',name:args.item.name,category:args.item.category,quantity:args.item.quantity,unit:args.item.unit,note:'',can_choose:true,remaining:0,claims:[{id:'c-x',label:args.person_name,quantity:args.item.quantity,mine:true}]});return {ok:true,json:async()=>view({guest_token:GUEST,guest_name:args.person_name})}}
      if(name==='add_potluck_extra_by_guest'){server.items.push({id:'extra2',name:args.item.name,category:args.item.category,quantity:args.item.quantity,unit:args.item.unit,note:'',can_choose:true,remaining:0,claims:[{id:'c-y',label:'Beto',quantity:args.item.quantity,mine:true}]})}
      if(name==='claim_potluck_by_guest'){server.items[1].claims.push({id:'c-g',label:'Beto',quantity:1,mine:true});server.items[1].remaining=0}
      if(name==='unclaim_potluck_by_guest'){server.items[0].claims=server.items[0].claims.filter(c=>c.id!==args.claim_id);server.items[0].remaining=3}
      if(name==='get_potluck_by_guest'&&args.guest_token!==GUEST)return {ok:true,json:async()=>({status:'invalid'})};
      return {ok:true,json:async()=>view(name.endsWith('by_guest')?{guest:server.guest}:{})}};
  }});
  return {w:dom.window,doc:dom.window.document,server,errors};
}
const tick=()=>new Promise(r=>setTimeout(r,20));
(async()=>{
  let ctx;
  try{
    // 1) Pelo link do grupo: depois de escolher, aparece o link pessoal e o convite para participar.
    ctx=page(`?t=${LIST}`);let {doc,server,w}=ctx;await tick();
    doc.querySelector('[data-toggle="farofa"]').click();doc.querySelector('[data-next]').click();
    const name=doc.querySelector('#lista-name');name.value='Beto';name.dispatchEvent(new w.Event('input'));
    doc.querySelector('.lista-person.new').click();await tick();
    const done=doc.querySelector('.lista-done');
    assert(done.textContent.includes('Seu link pessoal'));
    assert(done.textContent.includes('Não compartilhe'),'aviso para não compartilhar o link pessoal');
    assert(!done.querySelector('.lista-whatsapp'),'sem botão de enviar o link pessoal para outros');
    assert.equal(done.querySelector('.lista-card.join a').getAttribute('href'),`/?participar=${GUEST}`);
    assert.equal(JSON.parse(w.localStorage.getItem('junto_lista_guest:'+LIST.slice(0,16))).token,GUEST);
    doc.querySelector('[data-again]').click();
    assert(doc.querySelector('.lista-banner').getAttribute('href').endsWith(`?g=${GUEST}`),'atalho para o link pessoal na lista do grupo');
    assert.deepEqual(ctx.errors,[]);w.close();

    // 1b) Item fora da lista pelo link do grupo, sem login.
    ctx=page(`?t=${LIST}`);({doc,server,w}=ctx);await tick();
    doc.querySelector('[data-extra]').click();await tick();
    doc.querySelector('#lista-extra-name').value='Pastel';
    doc.querySelector('[data-extra-next]').click();await tick();
    const extraName=doc.querySelector('#lista-name');extraName.value='Samantha';extraName.dispatchEvent(new w.Event('input'));
    doc.querySelector('.lista-person.new').click();await tick();
    const extraCall=server.calls.find(c=>c.name==='add_potluck_extra_by_link');
    assert(extraCall&&extraCall.args.item.name==='Pastel'&&extraCall.args.person_name==='Samantha','extra pelo link com nome');
    assert(doc.querySelector('.lista-done').textContent.includes('Pastel'));
    assert.deepEqual(ctx.errors,[]);w.close();

    // 2) Link pessoal: sem passo de nome, troca e desiste; convite para participar.
    ctx=page(`?g=${GUEST}`);({doc,server,w}=ctx);await tick();
    assert(doc.body.textContent.includes('Este é o link pessoal de Beto'),'portão de identidade no link pessoal');
    doc.querySelector('[data-identity-no]').click();await tick();
    assert(doc.body.textContent.includes('Não escolha por aqui'),'quem não é a pessoa é barrado');
    assert(!doc.querySelector('[data-toggle]'),'sem itens para escolher no nome de outro');
    doc.querySelector('[data-identity-back]').click();await tick();
    doc.querySelector('[data-identity-yes]').click();await tick();
    assert(doc.querySelector('.lista-hello').textContent.includes('Olá, Beto!'));
    assert(doc.querySelector('.lista-mine').textContent.includes('Pudim'));
    assert.equal(doc.querySelector('.lista-card.join a').getAttribute('href'),`/?participar=${GUEST}`);
    doc.querySelector('[data-toggle="farofa"]').click();
    assert.equal(doc.querySelector('[data-next]').textContent,'Confirmar · 1 item');
    doc.querySelector('[data-next]').click();await tick();
    const claim=server.calls.find(c=>c.name==='claim_potluck_by_guest');
    assert.deepEqual(claim.args,{guest_token:GUEST,selections:[{item_id:'farofa',quantity:1}]});
    assert(!server.calls.some(c=>c.name==='claim_potluck_by_link'));
    assert(doc.querySelector('.lista-done h1').textContent.includes('Pronto, Beto!'));
    doc.querySelector('[data-again]').click();
    doc.querySelector('[data-unclaim="c-beto"]').click();await tick();
    assert.deepEqual(server.calls.find(c=>c.name==='unclaim_potluck_by_guest').args,{guest_token:GUEST,claim_id:'c-beto'});
    // Pedido já enviado / já participa.
    server.guest.join_status='requested';doc.defaultView.listaLoad();await tick();
    assert(doc.querySelector('.lista-card.join').textContent.includes('Pedido enviado'));
    server.guest.join_status='approved';doc.defaultView.listaLoad();await tick();
    assert(doc.querySelector('.lista-card.join').textContent.includes('Você participa deste evento'));
    assert.deepEqual(ctx.errors,[]);w.close();

    // 3) Link pessoal inválido.
    ctx=page(`?g=${'1'.repeat(64)}`);await tick();
    assert(ctx.doc.querySelector('.lista-notice').textContent.includes('Link inválido'));
    console.log('PASS lista guest: personal link after first choice, banner, guest page claim/unclaim without name step, join card states, invalid link');
  }catch(error){console.error(error,ctx?.errors);process.exitCode=1}finally{ctx?.w.close()}
})();
