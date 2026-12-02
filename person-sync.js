'use strict';
/* Um cadastro, duas visões: "Editar pessoa" (Grupos e família) guarda os dados da pessoa; "Editar participante"
   (dentro do evento) guarda como ela participa daquele evento (núcleo, cota, rateio).
   Nome e data de nascimento ficam iguais no cadastro e nos eventos em aberto, editando em qualquer um dos dois.
   Eventos encerrados guardam o histórico (nome e idade como eram). */

function personSyncTripEnded(item){
  const last=String(item?.end||item?.eventDate||item?.start||'').slice(0,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(last))return false;
  const now=new Date(),today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  return last<today;
}
function personSyncTrip(id){return (db.trips||[]).find(item=>item.id===id)}
// Aplica nome/nascimento ao cadastro e aos participantes desse cadastro em eventos em aberto.
// Devolve os eventos (além do ativo) que mudaram, para salvar online.
function personSyncApply(memberId,values,skipPersonId=''){
  const member=(db.members||[]).find(item=>item.id===memberId);if(!member)return [];
  if(values.name)member.name=values.name;
  if(values.birthDate!==undefined)member.birthDate=values.birthDate;
  const changed=new Set();
  (db.people||[]).filter(person=>person.memberId===memberId&&person.id!==skipPersonId&&!personSyncTripEnded(personSyncTrip(person.trip))).forEach(person=>{
    let touched=false;
    if(values.name&&person.name!==values.name){person.name=values.name;touched=true}
    if(values.birthDate!==undefined&&(person.birthDate||'')!==values.birthDate){person.birthDate=values.birthDate;touched=true}
    if(touched)changed.add(person.trip);
  });
  changed.delete(db.active);
  return [...changed];
}
function personSyncOtherTrips(tripIds){
  if(!tripIds.length||typeof syncTripSnapshotById!=='function')return;
  setTimeout(()=>tripIds.forEach(id=>void syncTripSnapshotById(id).catch(()=>{})),1200);
}

// Salvar no evento: também atualiza o cadastro e os outros eventos em aberto.
window.addEventListener('submit',event=>{
  const form=event.target;if(form.id!=='person-v4-edit')return;
  const person=(db.people||[]).find(item=>item.id===form.dataset.id);if(!person?.memberId)return;
  const data=new FormData(form),name=String(data.get('name')||'').trim();if(!name)return;
  personSyncOtherTrips(personSyncApply(person.memberId,{name,birthDate:String(data.get('birthDate')||'')},person.id));
},true);
// Salvar o cadastro: também atualiza os eventos em aberto.
window.addEventListener('submit',event=>{
  const form=event.target;if(form.id!=='member-v5'||!form.dataset.id)return;
  const data=new FormData(form),name=String(data.get('memberName')||'').trim();if(!name)return;
  const others=personSyncApply(form.dataset.id,{name,birthDate:String(data.get('memberBirthDate')||'')});
  const current=(db.people||[]).some(person=>person.memberId===form.dataset.id&&person.trip===db.active);
  if(current&&activeOnlineLink?.())scheduleOnlineSync?.();
  personSyncOtherTrips(others);
},true);

// Ligações entre as duas telas.
const personSyncModal=personModal;
personModal=function(person,...args){
  const result=personSyncModal(person,...args);
  const member=person?.memberId&&(db.members||[]).find(item=>item.id===person.memberId),form=document.querySelector('#person-v4-edit');
  if(member&&form){
    const contact=[member.nickname,member.phone,member.email].filter(Boolean).map(esc).join(' · ');
    form.querySelector(':scope > .actions')?.insertAdjacentHTML('beforebegin',`<div class="person-sync-card"><div><b>Cadastro de ${esc(member.name)}</b><p>${contact?contact+' · ':''}Nome e data de nascimento ficam iguais no cadastro e nos eventos em aberto.</p></div><button type="button" class="button secondary small" data-person-sync-member="${esc(member.id)}">Contatos, quarto e vínculos</button></div>`);
  }
  return result;
};
const personSyncPermanent=openPermanentMember;
openPermanentMember=function(member={},...args){
  const result=personSyncPermanent(member,...args);
  const sub=document.getElementById('modal-subtitle');
  if(sub&&member.id)sub.textContent='Nome e data de nascimento valem também nos eventos em aberto. Eventos encerrados guardam o histórico.';
  const form=document.querySelector('#member-v5');
  if(form&&member.id){
    const participations=(db.people||[]).filter(person=>person.memberId===member.id&&person.removedFromTrip!==true).map(person=>({person,item:personSyncTrip(person.trip)})).filter(entry=>entry.item);
    if(participations.length)form.querySelector(':scope > .form-grid')?.insertAdjacentHTML('afterend',`<section class="person-sync-card"><div><b>Participa de</b><ul class="person-sync-trips">${participations.map(({person,item})=>`<li><span>${esc(item.name)}${personSyncTripEnded(item)?' <small>· encerrado</small>':''}</span><button type="button" class="button ghost small" data-person-sync-participation="${esc(person.id)}">Cota e rateio neste evento</button></li>`).join('')}</ul></div></section>`);
  }
  return result;
};
window.addEventListener('click',event=>{
  const toMember=event.target.closest('[data-person-sync-member]'),toTrip=event.target.closest('[data-person-sync-participation]');
  if(!toMember&&!toTrip)return;
  event.preventDefault();event.stopImmediatePropagation();
  if(toMember){
    const member=(db.members||[]).find(item=>item.id===toMember.dataset.personSyncMember);if(!member)return;
    db.activeGroupId=member.groupId;closeModal();openPermanentMember(member);return;
  }
  const person=(db.people||[]).find(item=>item.id===toTrip.dataset.personSyncParticipation);if(!person)return;
  closeModal();
  if(db.active!==person.trip){db.active=person.trip;db.legacyPage=false;db.simplePage='pessoas';if(typeof commit==='function')commit();else render()}
  personModal(person);
},true);
