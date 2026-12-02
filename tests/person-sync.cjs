// Um cadastro, duas visões: nome e nascimento iguais no cadastro e nos eventos em aberto; encerrados guardam histórico.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.test/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,doc=w.document,run=source=>{const s=doc.createElement('script');s.textContent=source;doc.body.append(s);s.remove()},tick=()=>new Promise(r=>setTimeout(r,35));
const get=expr=>JSON.parse(w.eval(`JSON.stringify(${expr})`));
(async()=>{try{
  await tick();
  run(`window.synced=[];syncTripSnapshotById=async id=>{window.synced.push(id);return true};
    db.groups=[{id:'g1',name:'Família'}];db.activeGroupId='g1';
    db.members=[{id:'m-luan',groupId:'g1',name:'Luan',nickname:'Lu',phone:'21999990000',birthDate:'2022-02-17',active:true}];
    db.trips=[{id:'t-natal',name:'Natal 2026',groupId:'g1',eventType:'event',eventDate:'2099-12-24',ageRules:defaultAgeRules()},{id:'t-old',name:'Páscoa 2020',groupId:'g1',eventType:'event',eventDate:'2020-04-12',ageRules:defaultAgeRules()},{id:'t-trip',name:'Serra',groupId:'g1',start:'2099-01-10',end:'2099-01-15',ageRules:defaultAgeRules()}];
    db.people=[{id:'p-natal',trip:'t-natal',memberId:'m-luan',name:'Luan',birthDate:'2022-02-17',participantType:'child',share:0,contributes:true},
      {id:'p-old',trip:'t-old',memberId:'m-luan',name:'Luan',birthDate:'2022-02-17',participantType:'child',share:0,contributes:true},
      {id:'p-trip',trip:'t-trip',memberId:'m-luan',name:'Luan',birthDate:'2022-02-17',participantType:'child',share:0,contributes:true}];
    db.families=[];db.active='t-natal';db.legacyPage=false;db.simplePage='pessoas';render();`);
  await tick();

  // No evento: o cartão do cadastro aparece e salvar o nome atualiza cadastro e eventos em aberto.
  run(`personModal(db.people.find(p=>p.id==='p-natal'))`);
  const card=doc.querySelector('#person-v4-edit .person-sync-card');assert(card.textContent.includes('Cadastro de Luan'));assert(card.textContent.includes('Lu · 21999990000'));
  doc.querySelector('#person-v4-edit [name=name]').value='Luan Silva';doc.querySelector('#person-v4-edit [name=birthDate]').value='2022-02-18';
  doc.querySelector('#person-v4-edit .primary').click();await tick();
  assert.equal(get(`db.members[0].name`),'Luan Silva');assert.equal(get(`db.members[0].birthDate`),'2022-02-18');
  assert.equal(get(`db.people.find(p=>p.id==='p-natal').name`),'Luan Silva');
  assert.equal(get(`db.people.find(p=>p.id==='p-trip').name`),'Luan Silva','outro evento em aberto atualizado');
  assert.equal(get(`db.people.find(p=>p.id==='p-old').name`),'Luan','evento encerrado guarda o histórico');
  await new Promise(r=>setTimeout(r,1300));assert.deepEqual(get('window.synced'),['t-trip'],'evento em aberto alterado é salvo online');

  // No cadastro: "Participa de" lista os eventos e salvar também atualiza os eventos em aberto.
  run(`openPermanentMember(db.members[0])`);
  assert(doc.getElementById('modal-subtitle').textContent.includes('eventos em aberto'));
  const trips=[...doc.querySelectorAll('.person-sync-trips li')].map(li=>li.textContent.replace(/\s+/g,' ').trim());
  assert(trips.some(t=>t.startsWith('Páscoa 2020 · encerrado')));assert(trips.some(t=>t.startsWith('Natal 2026')));
  doc.querySelector('#member-v5 [name=memberName]').value='Luan S.';
  doc.querySelector('#member-v5 .primary').click();await tick();
  assert.equal(get(`db.people.find(p=>p.id==='p-natal').name`),'Luan S.');assert.equal(get(`db.people.find(p=>p.id==='p-trip').name`),'Luan S.');
  assert.equal(get(`db.people.find(p=>p.id==='p-old').name`),'Luan');
  assert(doc.querySelector('#toasts').textContent.includes('também nos eventos em aberto'));

  // Atalhos entre as telas.
  run(`openPermanentMember(db.members[0])`);
  doc.querySelector('[data-person-sync-participation="p-trip"]').click();await tick();
  assert.equal(get('db.active'),'t-trip');assert.equal(doc.getElementById('modal-title').textContent,'Editar participante');
  doc.querySelector('[data-person-sync-member="m-luan"]').click();await tick();
  assert.equal(doc.getElementById('modal-title').textContent,'Editar pessoa');

  await new Promise(r=>setTimeout(r,100));assert.deepEqual(errors,[]);
  console.log('PASS person sync: name/birth synced to member and open events (not ended), participation list, shortcuts between editors');
}catch(error){console.error(error,errors);process.exitCode=1}finally{w.close()}})();
