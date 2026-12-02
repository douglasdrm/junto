// Organizador: pedidos para participar (aprovar incluindo/ligando o cadastro, recusar) e link pessoal.
// Convidado: /?participar=<token> leva ao pedido depois do login.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
const GUEST='9'.repeat(64);
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:`https://junto.test/?participar=${GUEST}`,runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,doc=w.document,run=source=>{const s=doc.createElement('script');s.textContent=source;doc.body.append(s);s.remove()},tick=()=>new Promise(r=>setTimeout(r,35));
const reopen=async()=>{run(`document.querySelector('#app').innerHTML='<header class="page-head"><h1>Natal</h1></header>';window.refresh=decoratePotluck(true);`);await w.refresh;await tick()};
const same=(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b));
const confirmOk=async()=>{doc.querySelector('.confirm-bg [data-confirm-ok]').click();await tick();await tick()};
(async()=>{try{
  await tick();
  // O endereço /?participar= é guardado e some da barra.
  assert.equal(w.localStorage.getItem('junto_pending_potluck_join'),GUEST);assert.equal(w.location.search,'');
  run(`window.calls=[];window.synced=0;
    db.groups=[{id:'g1',name:'Família'}];db.members=[{id:'m-lia',groupId:'g1',name:'Vó Lia'}];
    db.trips=[{id:'local',name:'Natal',groupId:'g1',eventType:'celebration'}];db.active='local';db.activeGroupId='g1';db.simplePage='inicio';
    db.people=[{id:'p-lia',memberId:'m-lia',trip:'local',name:'Vó Lia',participantType:'adult',contributes:true,share:1}];
    window.fixture={organizer:true,can_choose:true,mode:'potluck',allow_extras:true,revision:1,
      join_requests:[{id:'req-beto',label:'Beto',participant_ref:null,requester_name:'Roberto',requester_email:'rob@example.test'},{id:'req-lia',label:'Vó Lia',participant_ref:'p-lia',requester_name:'Lia',requester_email:'lia@example.test'},{id:'req-x',label:'Fulano',participant_ref:null,requester_name:'X',requester_email:'x@example.test'}],
      items:[{id:'pudim',name:'Pudim',category:'Sobremesas',quantity:3,unit:'un',note:'',from_list:true,claims:[{id:'c1',label:'Beto',quantity:1,scope:'person',via:'link',via_link:true,participant_ref:null,delivered:false}]}]};
    juntoOnline.user={id:'owner'};juntoOnline.participantTripId=null;activeOnlineLink=()=>({tripId:'remote',revision:1});scheduleOnlineSync=()=>{};
    syncTripSnapshotById=async()=>{window.synced++;return true};
    juntoOnline.client={rpc:async(name,args)=>{window.calls.push({name,args:JSON.parse(JSON.stringify(args||{}))});const f=window.fixture;
      if(name==='review_potluck_join')f.join_requests=f.join_requests.filter(r=>r.id!==args.guest_id);
      if(name==='potluck_guest_link')return {data:'${'7'.repeat(64)}',error:null};
      if(name==='get_potluck_by_guest')return {data:{status:'open',name:'Natal 2026',guest:{name:'Beto',join_status:'none',member:false},items:[{name:'Pudim',unit:'un',claims:[{label:'Beto',quantity:1,mine:true}]}]},error:null};
      if(name==='request_potluck_join')return {data:{status:'requested'},error:null};
      return {data:JSON.parse(JSON.stringify(f)),error:null}}};`);
  await reopen();
  const calls=name=>w.calls.filter(c=>c.name===name);

  // Pedidos aparecem para o organizador.
  const box=doc.querySelector('.potluck-requests');assert(box.textContent.includes('Beto pediu para participar com a conta Roberto (rob@example.test)'));

  // Quem já está no evento (participant_ref): aprovar só liga a conta, sem formulário.
  doc.querySelector('[data-potluck-approve="req-lia"]').click();await tick();await tick();
  same(calls('review_potluck_join')[0].args,{target_trip:'remote',guest_id:'req-lia',approve:true,local_participant_id:'p-lia'});
  assert.equal(w.synced,1,'salva o evento antes de aprovar');

  // Pessoa nova: abre "Aprovar Beto no evento", inclui (você decide o rateio), liga o nome e aprova.
  doc.querySelector('[data-potluck-approve="req-beto"]').click();await tick();
  assert.equal(doc.getElementById('modal-title').textContent,'Aprovar Beto no evento');
  doc.querySelector('#potluck-include-form [name=mode][value=new]').checked=true;
  doc.querySelector('#potluck-include-form [name=newName]').value='Roberto Silva';
  doc.querySelector('#potluck-include-form [name=contributes]').checked=false;
  doc.querySelector('#potluck-include-form .primary').click();await tick();await tick();await tick();
  const beto=JSON.parse(w.eval(`JSON.stringify(db.people.find(p=>p.name==='Roberto Silva'))`));
  assert.equal(beto.contributes,false,'rateio decidido pelo organizador');
  assert.equal(calls('assign_potluck_name')[0].args.old_label,'Beto');
  same(calls('review_potluck_join')[1].args,{target_trip:'remote',guest_id:'req-beto',approve:true,local_participant_id:beto.id});
  assert(doc.querySelector('#toasts').textContent.includes('Pedido aprovado'));
  assert(!doc.querySelector('[data-potluck-approve="req-beto"]'));

  // Recusar.
  doc.querySelector('[data-potluck-reject="req-x"]').click();await tick();await confirmOk();
  same(calls('review_potluck_join')[2].args,{target_trip:'remote',guest_id:'req-x',approve:false,local_participant_id:null});
  assert(!doc.querySelector('.potluck-requests'),'sem pedidos, a caixa some');

  // Link pessoal de quem está só com o nome.
  run(`document.querySelector('[data-potluck-item="pudim"]').open=true`);
  doc.querySelector('[data-potluck-guest-link="Beto"]').click();await tick();await confirmOk();
  same(calls('potluck_guest_link')[0].args,{target_trip:'remote',person_label:'Beto'});
  assert.equal(doc.getElementById('potluck-guest-url').value,`https://junto.test/lista?g=${'7'.repeat(64)}`);
  assert(decodeURIComponent(doc.querySelector('.modal a[href^="https://wa.me"]').href).includes('Beto, este é o seu link da lista'));
  run('closeModal()');

  // Convidado logado com o pedido pendente: modal com o que escolheu e "Pedir para participar".
  run('window.offer=offerPotluckJoin()');await w.offer;await tick();
  assert.equal(doc.getElementById('modal-title').textContent,'Participar de “Natal 2026”?');
  assert(doc.querySelector('.potluck-join-items').textContent.includes('Pudim · 1 un'));
  doc.querySelector('[data-potluck-join-send]').click();await tick();await tick();
  same(calls('request_potluck_join')[0].args,{guest_token:GUEST});
  assert.equal(doc.getElementById('modal-title').textContent,'Pedido enviado');
  assert.equal(w.localStorage.getItem('junto_pending_potluck_join'),null);
  run('closeModal()');

  // Sem conta: oferece entrar ou criar conta.
  run(`localStorage.setItem('junto_pending_potluck_join','${GUEST}');juntoOnline.user=null;window.offer=offerPotluckJoin()`);await w.offer;await tick();
  assert(doc.querySelector('[data-potluck-join-auth="signup"]'));assert(doc.querySelector('[data-potluck-join-auth="login"]'));
  run('closeModal()');

  await new Promise(r=>setTimeout(r,120));assert.deepEqual(errors,[]);
  console.log('PASS potluck guests: join requests approve (link only / include new person) and reject, personal link, pending join after login, signup offer');
}catch(error){console.error(error,errors);process.exitCode=1}finally{w.close()}})();
