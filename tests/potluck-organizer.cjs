// Organizador: anotar o que alguém vai levar, incluir no evento quem escolheu pelo link e renomear grupo.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.test/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,doc=w.document,run=source=>{const s=doc.createElement('script');s.textContent=source;doc.body.append(s);s.remove()},tick=()=>new Promise(r=>setTimeout(r,35));
const set=(selector,value)=>{const el=doc.querySelector(selector);el.value=value;el.dispatchEvent(new w.Event('change',{bubbles:true}));return el};
const reopen=async()=>{run(`document.querySelector('#app').innerHTML='<header class="page-head"><h1>Natal</h1></header>';window.refresh=decoratePotluck(true);`);await w.refresh;await tick()};
(async()=>{try{
  await tick();
  run(`window.calls=[];window.missing=false;
    db.groups=[{id:'g1',name:'Família'},{id:'g2',name:'Amigos do futebol'}];
    db.members=[{id:'m-lia',groupId:'g1',name:'Vó Lia'},{id:'m-ana',groupId:'g1',name:'Ana'},{id:'m-rob',groupId:'g2',name:'Roberto Silva',phone:'21999990000'}];
    db.trips=[{id:'local',name:'Natal',groupId:'g1',eventType:'celebration'}];db.active='local';db.activeGroupId='g1';db.simplePage='inicio';
    db.people=[{id:'p-lia',memberId:'m-lia',trip:'local',name:'Vó Lia',participantType:'adult',contributes:true,share:1}];
    window.fixture={organizer:true,can_choose:true,mode:'potluck',allow_extras:true,revision:1,items:[
      {id:'pudim',name:'Pudim',category:'Sobremesas',quantity:2,unit:'unidades',note:'',from_list:true,claims:[{id:'c1',label:'Beto',quantity:1,scope:'person',via:'link',via_link:true,participant_ref:null,delivered:false}]},
      {id:'farofa',name:'Farofa',category:'Acompanhamentos',quantity:1,unit:'travessa',note:'',from_list:true,claims:[]}]};
    juntoOnline.user={id:'owner'};juntoOnline.participantTripId=null;activeOnlineLink=()=>({tripId:'remote',revision:1});scheduleOnlineSync=()=>{};
    juntoOnline.client={rpc:async(name,args)=>{window.calls.push({name,args:JSON.parse(JSON.stringify(args||{}))});
      if(window.missing&&name!=='get_event_potluck')return {data:null,error:{code:'PGRST202',message:'Could not find the function'}};
      const f=window.fixture;
      if(name==='claim_potluck_for_person'){args.selections.forEach(s=>f.items.find(i=>i.id===s.item_id).claims.push({id:'n'+Math.random(),label:args.person_name,quantity:s.quantity,scope:'person',via:'organizer',participant_ref:args.person_ref||null}))}
      if(name==='assign_potluck_name'){f.items.forEach(i=>i.claims.forEach(c=>{if(c.label.toLowerCase()===args.old_label.toLowerCase()){c.label=args.new_label;c.participant_ref=args.participant_ref}}))}
      return {data:JSON.parse(JSON.stringify(f)),error:null}}};`);
  await reopen();
  const calls=name=>w.calls.filter(c=>c.name===name);

  // Escolha pelo link ainda sem participante (legado): "Incluir no evento" continua disponível.
  assert(doc.querySelector('[data-potluck-include="Beto"]'));assert(!doc.querySelector('.potluck-not-in-event'));
  // Lista minimizável: some o corpo, fica o cabeçalho, e lembra a escolha.
  doc.querySelector('[data-potluck-collapse]').click();await tick();
  assert(doc.querySelector('[data-potluck-body]').hidden,'minimizar esconde a lista');
  assert.equal(doc.querySelector('[data-potluck-collapse]').getAttribute('aria-label'),'Expandir lista');
  await reopen();
  assert(doc.querySelector('[data-potluck-body]').hidden,'minimizado persiste ao recarregar a seção');
  doc.querySelector('[data-potluck-collapse]').click();await tick();
  assert(!doc.querySelector('[data-potluck-body]').hidden,'expandir mostra a lista');
  assert(doc.querySelector('#event-potluck').textContent.includes('Escolhido pelo link do WhatsApp'));

  // Quem já entrou no evento pelo link: "Vincular cadastro" aparece sempre para o organizador.
  run(`window.fixture.items[0].claims[0].participant_ref='p-auto';`);await reopen();
  assert(doc.querySelector('[data-potluck-include="Beto"][data-potluck-auto-ref="p-auto"]'),'Vincular cadastro visível sem depender de sincronização');
  run(`window.fixture.items[0].claims[0].participant_ref=null;`);await reopen();

  // Anotar para participante: vários itens de uma vez.
  doc.querySelector('.section-head [data-potluck-assign]').click();await tick();
  assert.equal(doc.getElementById('modal-title').textContent,'Anotar para alguém');
  set('#potluck-assign-form [name=person_ref]','p-lia');
  doc.querySelectorAll('#potluck-assign-form [name=item]').forEach(box=>box.checked=true);
  doc.querySelector('#potluck-assign-form [name=qty_pudim]').value='1';
  doc.querySelector('#potluck-assign-form .primary').click();await tick();await tick();
  const first=calls('claim_potluck_for_person')[0].args;
  assert.equal(first.person_ref,'p-lia');assert.equal(first.person_name,'Vó Lia');assert.equal(first.target_trip,'remote');
  assert.equal(JSON.stringify(first.selections),JSON.stringify([{item_id:'farofa',quantity:1},{item_id:'pudim',quantity:1}]));
  assert(doc.querySelector('#event-potluck').textContent.includes('Anotado pelo organizador'));

  // Nome livre: exige o nome; fica fora do rateio até ser incluído.
  run(`window.fixture.items[0].quantity=4;`);await reopen();
  doc.querySelector('[data-potluck-assign="pudim"]').click();await tick();
  assert(doc.querySelector('#potluck-assign-form [name=item][value=pudim]').checked,'item do detalhe já marcado');
  set('#potluck-assign-form [name=person_ref]','__other__');
  assert(!doc.querySelector('[data-potluck-other-name]').hidden);assert(doc.querySelector('#potluck-assign-form [name=person_name]').required);
  doc.querySelector('#potluck-assign-form [name=person_name]').value='Tio Zé';
  doc.querySelector('#potluck-assign-form .primary').click();await tick();await tick();
  assert.equal(calls('claim_potluck_for_person')[1].args.person_ref,'');assert.equal(calls('claim_potluck_for_person')[1].args.person_name,'Tio Zé');

  // "Beto" é o Roberto, de outro grupo: entra no grupo do evento como cópia ligada e o nome é atualizado na lista.
  doc.querySelector('[data-potluck-include="Beto"]').click();await tick();
  assert(doc.querySelector('#potluck-include-form [value="other:m-rob"]'),'pessoas de outros grupos aparecem');
  assert(doc.querySelector('#potluck-include-form optgroup[label="No grupo Amigos do futebol"]'));
  assert(!doc.querySelector('#potluck-include-form [value="member:m-lia"]'),'quem já está no evento não aparece como membro do grupo');
  set('#potluck-include-form [name=existing]','other:m-rob');
  assert(doc.querySelector('#potluck-include-form [name=mode][value=existing]').checked,'escolher a pessoa marca "Já está cadastrada"');
  doc.querySelector('#potluck-include-form .primary').click();await tick();await tick();
  const copy=JSON.parse(w.eval(`JSON.stringify(db.members.find(m=>m.linkedMemberId==='m-rob')||null)`));
  assert(copy&&copy.groupId==='g1'&&copy.phone==='21999990000','cópia no grupo do evento, ligada ao cadastro original');
  const roberto=JSON.parse(w.eval(`JSON.stringify(db.people.find(p=>p.memberId===${JSON.stringify(copy.id)}))`));
  assert(roberto&&roberto.contributes===true,'entra no rateio');
  const assigned=calls('assign_potluck_name')[0].args;
  assert.equal(assigned.old_label,'Beto');assert.equal(assigned.participant_ref,roberto.id);assert.equal(assigned.new_label,'Roberto Silva');
  assert(!doc.querySelector('[data-potluck-include="Beto"]'));

  // Pessoa nova (criança, fora do rateio).
  doc.querySelector('[data-potluck-include="Tio Zé"]').click();await tick();
  assert(doc.querySelector('#potluck-include-form [name=mode][value=new]').checked,'sem cadastro parecido, sugere pessoa nova');
  assert.equal(doc.querySelector('#potluck-include-form [name=newName]').value,'Tio Zé');
  doc.querySelector('#potluck-include-form [name=newType]').value='child';doc.querySelector('#potluck-include-form [name=contributes]').checked=false;
  doc.querySelector('#potluck-include-form .primary').click();await tick();await tick();
  const ze=JSON.parse(w.eval(`JSON.stringify(db.people.find(p=>p.name==='Tio Zé'))`));
  assert.equal(ze.participantType,'child');assert.equal(ze.contributes,false);
  assert.equal(w.eval(`db.members.find(m=>m.name==='Tio Zé').groupId`),'g1');

  // Sem a migration: aviso claro, nada quebra.
  run(`window.fixture.items[0].quantity=10;`);await reopen();
  run(`window.missing=true;`);
  doc.querySelector('.section-head [data-potluck-assign]').click();await tick();
  set('#potluck-assign-form [name=person_ref]','p-lia');doc.querySelector('#potluck-assign-form [name=item]').checked=true;
  doc.querySelector('#potluck-assign-form .primary').click();await tick();
  assert(doc.querySelector('#toasts').textContent.includes('migration 20261203120000'));
  run(`closeModal();window.missing=false;`);

  // Renomear grupo.
  doc.body.insertAdjacentHTML('beforeend','<button type="button" data-rename-group="g2" id="rename-test">✎</button>');
  doc.getElementById('rename-test').click();await tick();
  assert.equal(doc.querySelector('#group-rename-form [name=groupName]').value,'Amigos do futebol');
  doc.querySelector('#group-rename-form [name=groupName]').value='  Futebol   de quinta ';
  doc.querySelector('#group-rename-form .primary').click();await tick();
  assert.equal(w.eval(`db.groups.find(g=>g.id==='g2').name`),'Futebol de quinta');

  await new Promise(r=>setTimeout(r,120));assert.deepEqual(errors,[]);
  console.log('PASS potluck organizer: assign for participant/free name, include from other group as linked copy, new person, missing-migration notice, group rename');
}catch(error){console.error(error,errors);process.exitCode=1}finally{w.close()}})();
