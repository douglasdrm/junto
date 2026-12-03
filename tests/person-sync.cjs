// Cadastro único de pessoa: o mesmo formulário no evento e em Grupos e família.
// Nascimento define criança/adulto; sem data, a pessoa escolhe. Nome e nascimento valem nos eventos em aberto.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.test/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,doc=w.document,run=source=>{const s=doc.createElement('script');s.textContent=source;doc.body.append(s);s.remove()},tick=()=>new Promise(r=>setTimeout(r,35));
const get=expr=>JSON.parse(w.eval(`JSON.stringify(${expr})`));
const $=sel=>doc.querySelector(sel),set=(sel,value)=>{const el=$(sel);el.value=value;el.dispatchEvent(new w.Event('input',{bubbles:true}));el.dispatchEvent(new w.Event('change',{bubbles:true}))};
const pick=(name,value)=>{const el=$(`#person-form [name=${name}][value=${value}]`);el.checked=true;el.dispatchEvent(new w.Event('change',{bubbles:true}))};
(async()=>{try{
  await tick();
  run(`window.synced=[];syncTripSnapshotById=async id=>{window.synced.push(id);return true};
    db.groups=[{id:'g1',name:'Família'}];db.activeGroupId='g1';
    db.members=[{id:'m-luan',groupId:'g1',name:'Luan',nickname:'Lu',phone:'21999990000',birthDate:'2022-02-17',active:true,lodgingPreferences:{sameRoomWith:[],bed:'casal',suite:true,accessibility:''}},{id:'m-ana',groupId:'g1',name:'Ana',active:true}];
    db.trips=[{id:'t-natal',name:'Natal 2026',groupId:'g1',eventType:'event',eventDate:'2026-12-24',ageRules:defaultAgeRules()},{id:'t-old',name:'Páscoa 2020',groupId:'g1',eventType:'event',eventDate:'2020-04-12',ageRules:defaultAgeRules()},{id:'t-trip',name:'Serra',groupId:'g1',start:'2027-01-10',end:'2027-01-15',ageRules:defaultAgeRules()}];
    db.people=[{id:'p-natal',trip:'t-natal',memberId:'m-luan',name:'Luan',birthDate:'2022-02-17',participantType:'child',share:0,contributes:false,useAgeRule:false,weightOverride:true},
      {id:'p-ana',trip:'t-natal',memberId:'m-ana',name:'Ana',participantType:'adult',share:1,contributes:true,useAgeRule:false,weightOverride:true},
      {id:'p-old',trip:'t-old',memberId:'m-luan',name:'Luan',birthDate:'2022-02-17',participantType:'child',share:0,contributes:true},
      {id:'p-trip',trip:'t-trip',memberId:'m-luan',name:'Luan',birthDate:'2022-02-17',participantType:'child',share:0,contributes:true}];
    db.families=[];db.active='t-natal';db.legacyPage=false;db.simplePage='pessoas';render();`);
  await tick();

  // No evento: mesmo formulário, com "Neste evento"; extras recolhidos.
  run(`personModal(db.people.find(p=>p.id==='p-natal'))`);
  assert.equal($('#modal-title').textContent,'Editar pessoa');
  assert($('#person-form .person-form-event').textContent.includes('Natal 2026'));
  assert.equal($('[data-person-age]').textContent,'Criança · 4 anos no evento');
  assert($('[data-person-kind]').hidden,'com data, não pergunta adulto/criança');
  ['quota','more','room','links'].forEach(key=>assert.equal($(`[data-person-section=${key}]`).open,false,`${key} recolhido`));
  assert($('[data-person-section=room] summary').textContent.includes('2 preferências'));
  assert.equal($('#person-form [name=personPhone]').value,'21999990000');
  // Sem data: aparece a escolha; criança passa a não pagante e vice-versa.
  set('#person-form [name=personBirthDate]','');assert(!$('[data-person-kind]').hidden);
  pick('personKind','adult');assert($('#person-form [name=personPays][value=yes]').checked);
  set('#person-form [name=personBirthDate]','2022-02-18');assert($('[data-person-kind]').hidden);
  set('#person-form [name=personName]','Luan Silva');
  $('#person-form > .actions .primary').click();await tick();
  assert.equal(get(`db.members[0].name`),'Luan Silva');assert.equal(get(`db.members[0].birthDate`),'2022-02-18');assert.equal(get(`db.members[0].phone`),'21999990000');
  const natal=get(`db.people.find(p=>p.id==='p-natal')`);
  assert.equal(natal.name,'Luan Silva');assert.equal(natal.participantType,'child','data define criança');
  assert.equal(natal.contributes,true);assert.equal(natal.share,1,'virou pagante com cota inteira');
  assert.equal(get(`db.people.find(p=>p.id==='p-trip').name`),'Luan Silva','outro evento em aberto atualizado');
  assert.equal(get(`db.people.find(p=>p.id==='p-old').name`),'Luan','evento encerrado guarda o histórico');
  assert(get(`db.members[0].lodgingPreferences.suite`),'preferências preservadas');
  await new Promise(r=>setTimeout(r,1300));assert.deepEqual(get('window.synced'),['t-trip'],'evento em aberto alterado é salvo online');

  // Adulto pela data; não pagante zera a cota.
  run(`personModal(db.people.find(p=>p.id==='p-ana'))`);
  assert(!$('[data-person-kind]').hidden,'sem data: escolhe');
  set('#person-form [name=personBirthDate]','1990-05-01');assert.equal($('[data-person-age]').textContent,'Adulto · 36 anos no evento');
  pick('personPays','no');$('#person-form > .actions .primary').click();await tick();
  const ana=get(`db.people.find(p=>p.id==='p-ana')`);assert.equal(ana.contributes,false);assert.equal(ana.share,0);assert.equal(ana.participantType,'adult');

  // No grupo: o mesmo formulário, sem "Neste evento", com "Participa de".
  run(`openPermanentMember(db.members[0])`);
  assert.equal($('#modal-title').textContent,'Editar pessoa');assert(!$('#person-form .person-form-event'));
  assert($('#modal-subtitle').textContent.includes('eventos em aberto'));
  const trips=[...doc.querySelectorAll('.person-sync-trips li')].map(li=>li.textContent.replace(/\s+/g,' ').trim());
  assert(trips.some(t=>t.startsWith('Páscoa 2020 · encerrado')));assert(trips.some(t=>t.startsWith('Natal 2026')));
  set('#person-form [name=personName]','Luan S.');$('#person-form > .actions .primary').click();await tick();
  assert.equal(get(`db.people.find(p=>p.id==='p-natal').name`),'Luan S.');assert.equal(get(`db.people.find(p=>p.id==='p-trip').name`),'Luan S.');
  assert.equal(get(`db.people.find(p=>p.id==='p-old').name`),'Luan');
  assert($('#toasts').textContent.includes('também nos eventos em aberto'));

  // Atalho para a participação no evento abre o mesmo formulário com "Neste evento".
  run(`openPermanentMember(db.members[0])`);
  $('[data-person-sync-participation="p-trip"]').click();await tick();
  assert.equal(get('db.active'),'t-trip');assert($('#person-form .person-form-event').textContent.includes('Serra'));
  run('closeModal()');

  // Nova pessoa no grupo: sem data, escolhe criança.
  run(`db.active='t-natal';openPermanentMember()`);
  assert.equal($('#modal-title').textContent,'Nova pessoa');
  set('#person-form [name=personName]','Bia');pick('personKind','child');$('#person-form > .actions .primary').click();await tick();
  const bia=get(`db.members.find(m=>m.name==='Bia')`);assert.equal(bia.classification,'child');assert.equal(bia.groupId,'g1');assert.equal(bia.defaultContributes,false);

  await new Promise(r=>setTimeout(r,100));assert.deepEqual(errors,[]);
  console.log('PASS person form: one form for event and group, birth date classifies, manual choice without date, payer toggle, collapsed extras, sync to open events');
}catch(error){console.error(error,errors);process.exitCode=1}finally{w.close()}})();
