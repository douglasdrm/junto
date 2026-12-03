'use strict';
/* Um cadastro só para a pessoa, aberto tanto do evento quanto de Grupos e família.
   - Nome e data de nascimento: com a data, o sistema já sabe se é criança ou adulto; sem ela, você escolhe.
   - Dentro de um evento aparece também "Neste evento" (caixinha, núcleo, quem paga, cota personalizada).
   - Contatos, preferências de quarto e vínculos ficam recolhidos, para abrir quando precisar.
   Nome e data de nascimento ficam iguais no cadastro e nos eventos em aberto; eventos encerrados guardam o histórico. */

const PERSON_ADULT_AGE=18;
function personSyncToday(){const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`}
function personSyncTripEnded(item){
  const last=String(item?.end||item?.eventDate||item?.start||'').slice(0,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(last))return false;
  return last<personSyncToday();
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
    if(values.birthDate!==undefined&&(person.birthDate||'')!==values.birthDate){
      person.birthDate=values.birthDate;
      const kind=personAgeKind(values.birthDate,personRefDate(personSyncTrip(person.trip)));if(kind)person.participantType=kind;
      touched=true;
    }
    if(touched)changed.add(person.trip);
  });
  changed.delete(db.active);
  return [...changed];
}
function personSyncOtherTrips(tripIds){
  if(!tripIds.length||typeof syncTripSnapshotById!=='function')return;
  setTimeout(()=>tripIds.forEach(id=>void syncTripSnapshotById(id).catch(()=>{})),1200);
}

// Idade e faixa etária a partir da data de nascimento (na data do evento, ou hoje).
function personRefDate(item){const value=String(item?.start||item?.eventDate||'').slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(value)?value:personSyncToday()}
function personAgeAt(birthDate,refDate){return JuntoRateEngine.ageAt(birthDate,refDate)}
function personAgeKind(birthDate,refDate){const age=personAgeAt(birthDate,refDate);return age==null?'':age<PERSON_ADULT_AGE?'child':'adult'}
function personAgeText(birthDate,refDate,inEvent){
  const age=personAgeAt(birthDate,refDate);if(age==null)return '';
  return `${age<PERSON_ADULT_AGE?'Criança':'Adulto'} · ${age} ano${age===1?'':'s'}${inEvent?' no evento':''}`;
}

const personSegments=(name,options,value)=>`<div class="quick-segments">${options.map(([v,label])=>`<label><input type="radio" name="${name}" value="${v}" ${v===value?'checked':''}><span>${label}</span></label>`).join('')}</div>`;
const personDetails=(key,title,hint,body,open=false)=>`<details class="person-form-more" data-person-section="${key}" ${open?'open':''}><summary><b>${title}</b>${hint?`<small>${hint}</small>`:''}</summary><div class="person-form-more-body">${body}</div></details>`;

function personFormMarkup({member=null,person=null}){
  const item=person?personSyncTrip(person.trip):null,refDate=personRefDate(item);
  const name=person?.name||member?.name||'',birthDate=member?.birthDate||person?.birthDate||'';
  const kind=person?.participantType||member?.classification||'adult';
  const ageText=personAgeText(birthDate,refDate,!!person);
  const prefs=member?.lodgingPreferences||{};
  const contact=member?[member.nickname,member.email,member.phone].filter(Boolean).length:0;
  const main=`<div class="person-form-main">${field('personName','Nome','text',name,'required maxlength="80" autocomplete="off"')}
<div class="field"><label for="personBirthDate">Data de nascimento <small>(opcional)</small></label><input id="personBirthDate" name="personBirthDate" type="date" value="${esc(birthDate)}"><p class="help person-age" data-person-age aria-live="polite">${ageText||'Com a data, o Juntô já sabe se é criança ou adulto.'}</p></div>
<div class="field person-kind" data-person-kind ${ageText?'hidden':''}><span class="simple-label">Faixa etária</span>${personSegments('personKind',[['adult','Adulto'],['child','Criança']],kind)}</div>
${member?field('personPhone','WhatsApp / telefone <small>(opcional)</small>','tel',member.phone||'','autocomplete="tel" maxlength="30" inputmode="tel"'):''}</div>`;

  let eventPart='';
  if(person){
    const pays=person.contributes!==false,custom=Number.isInteger(person.customTargetCents);
    const others=people().filter(other=>other.id!==person.id);
    const ageRule=person.useAgeRule!==false&&person.weightOverride!==true;
    const share=Number(person.share)>0?Number(person.share):1;
    const customized=custom||ageRule||(pays&&share!==1);
    eventPart=`<fieldset class="person-form-event"><legend>Neste evento <small>· ${esc(item?.name||'')}</small></legend>
<div class="field"><span class="simple-label">Participação na caixinha</span>${personSegments('personPays',[['yes','Pagante'],['no','Não pagante']],pays?'yes':'no')}</div>
<div class="person-form-pair"><div class="field"><label for="familyId">Núcleo familiar</label><div class="field-inline-action"><select id="familyId" name="familyId">${familyOptions(person.familyId||'')}</select><button type="button" class="button ghost small" data-create-family-inline aria-label="Criar núcleo">+ Núcleo</button></div></div>
${others.length?select('responsibleId','Quem paga por ela',[['','A própria pessoa'],...others.map(other=>[other.id,other.name])],person.responsibleId||''):''}</div>
${personDetails('quota','Cota personalizada',customized?'em uso':'peso, meta ou regra por idade',`<div class="form-grid">${field('share','Peso da cota','number',share,'min="0" step="0.01"','1 = cota inteira, 0,5 = meia cota.')}${field('customTarget','Meta personalizada (R$)','number',custom?inputMoney(person.customTargetCents):'','min="0" step="0.01"','Vazio: o rateio calcula.')}</div><label class="check"><input type="checkbox" name="useAgeRule" ${ageRule?'checked':''}> Calcular a cota de criança pela idade (regras do evento)</label>`,false)}
</fieldset>`;
  }

  let memberPart='';
  if(member){
    const others=groupMembers(member.groupId||db.activeGroupId).filter(item=>item.id!==member.id);
    const roomCount=(prefs.sameRoomWith||[]).length+(prefs.suite?1:0)+(prefs.bed&&prefs.bed!=='indiferente'?1:0)+(prefs.accessibility?1:0);
    memberPart=personDetails('more','Mais dados',[member.nickname,member.email].filter(Boolean).map(esc).join(' · ')||'apelido, e-mail, status',`<div class="form-grid">${field('nickname','Apelido','text',member.nickname||'','maxlength="50"')}${field('memberEmail','E-mail para convites','email',member.email||'','autocomplete="email" maxlength="254"')}${select('memberStatus','Status no grupo',[['active','Ativo'],['inactive','Inativo']],member.active===false?'inactive':'active')}</div>`)
      +personDetails('room','Preferências de quarto',roomCount?`${roomCount} preferência${roomCount===1?'':'s'}`:'cama, suíte, com quem dividir',`<div class="form-grid">${select('bedPreference','Cama',[['indiferente','Indiferente'],['individual','Individual'],['casal','Casal']],prefs.bed||'indiferente')}${field('accessibility','Acessibilidade / observações','text',prefs.accessibility||'','maxlength="180"')}</div><label class="check"><input type="checkbox" name="suite" ${prefs.suite?'checked':''}> Prefere suíte</label>${others.length?`<p class="simple-label">Prefere dividir quarto com</p><div class="checks person-room-with">${others.map(other=>`<label class="check"><input type="checkbox" name="sameRoomWith" value="${esc(other.id)}" ${(prefs.sameRoomWith||[]).includes(other.id)?'checked':''}> ${esc(other.name)}</label>`).join('')}</div>`:''}<p class="help">Só referência para organizar quartos; nada é gerado automaticamente.</p>`)
      +(member.id&&typeof familyLinksSection==='function'?personDetails('links','Vínculos familiares',(()=>{const count=(db.relationships||[]).filter(r=>r.fromMemberId===member.id||r.toMemberId===member.id).length;return count?`${count} vínculo${count===1?'':'s'}`:'pais, filhos, irmãos…'})(),familyLinksSection(member)):'');
    if(member.id&&!person){
      const participations=(db.people||[]).filter(entry=>entry.memberId===member.id&&entry.removedFromTrip!==true).map(entry=>({entry,item:personSyncTrip(entry.trip)})).filter(row=>row.item);
      if(participations.length)memberPart+=`<section class="person-sync-card"><div><b>Participa de</b><ul class="person-sync-trips">${participations.map(({entry,item})=>`<li><span>${esc(item.name)}${personSyncTripEnded(item)?' <small>· encerrado</small>':''}</span><button type="button" class="button ghost small" data-person-sync-participation="${esc(entry.id)}">Caixinha e cota</button></li>`).join('')}</ul></div></section>`;
    }
  }
  return `<form id="person-form" class="person-form" data-member="${esc(member?.id||'')}" data-person="${esc(person?.id||'')}" data-ref-date="${refDate}" data-in-event="${person?'1':''}">${main}${eventPart}${memberPart}<div class="actions"><button type="button" class="button secondary" data-close>Cancelar</button><button class="button primary">${member&&!member.id?'Adicionar pessoa':'Salvar'}</button></div></form>`;
}

function openPersonForm({member=null,person=null}){
  const title=member&&!member.id?'Nova pessoa':'Editar pessoa';
  const subtitle=person?'Dados da pessoa e como ela participa deste evento.':member?.id?'Nome e data de nascimento valem também nos eventos em aberto.':'Cadastro reutilizável em todos os eventos do grupo.';
  modal(title,subtitle,personFormMarkup({member,person}));
  document.querySelector('.modal')?.classList.remove('wide');
}

personModal=function(person){
  if(!person)return;
  const member=person.memberId?(db.members||[]).find(item=>item.id===person.memberId)||null:null;
  openPersonForm({member,person});
};
openPermanentMember=function(member={}){openPersonForm({member:member||{}})};

// Data de nascimento: mostra a faixa e esconde a escolha manual.
document.addEventListener('input',event=>{
  const input=event.target.closest?.('#person-form [name=personBirthDate]');if(!input)return;
  const form=input.form,text=personAgeText(input.value,form.dataset.refDate,!!form.dataset.inEvent);
  form.querySelector('[data-person-age]').textContent=text||'Com a data, o Juntô já sabe se é criança ou adulto.';
  form.querySelector('[data-person-kind]').hidden=!!text;
  const kind=personAgeKind(input.value,form.dataset.refDate);
  if(kind){const radio=form.querySelector(`[name=personKind][value=${kind}]`);if(radio)radio.checked=true}
});
document.addEventListener('change',event=>{
  if(event.target.matches?.('#person-form [name=personBirthDate]'))event.target.dispatchEvent(new Event('input',{bubbles:true}));
  // Criança passa a não pagante por padrão, como no cadastro rápido.
  const kind=event.target.closest?.('#person-form [name=personKind]');if(!kind)return;
  const pays=kind.form.querySelector(`[name=personPays][value=${kind.value==='child'?'no':'yes'}]`);if(pays)pays.checked=true;
});

window.addEventListener('submit',event=>{
  const form=event.target;if(form.id!=='person-form')return;
  event.preventDefault();event.stopImmediatePropagation();
  const data=new FormData(form),name=String(data.get('personName')||'').trim();if(!name)return toast('Informe o nome.','error');
  const birthDate=String(data.get('personBirthDate')||'');
  const person=form.dataset.person?(db.people||[]).find(item=>item.id===form.dataset.person):null;
  const refDate=form.dataset.refDate||personSyncToday();
  const kind=personAgeKind(birthDate,refDate)||String(data.get('personKind')||'adult');
  let message='',others=[];

  if(person){
    const pays=data.get('personPays')!=='no',useAgeRule=data.has('useAgeRule');
    const custom=data.get('customTarget')?cents(data.get('customTarget')):null;
    let share=Number(data.get('share'));
    if(!Number.isFinite(share)||share<0||custom!=null&&custom<0)return toast('Revise o peso e a meta personalizada.','error');
    if(pays&&share===0)share=1;
    Object.assign(person,{name,birthDate,participantType:kind,familyId:data.get('familyId')||'',responsibleId:String(data.get('responsibleId')||''),contributes:pays,share:pays?share:0,useAgeRule,weightOverride:!useAgeRule,customTargetCents:pays?custom:null});
    if(trip())trip().rateNeedsReview=true;
    if(typeof syncSimplePeoplePlan==='function')syncSimplePeoplePlan();
    message='Pessoa atualizada.';
  }

  const memberId=form.dataset.member;
  let member=memberId?(db.members||[]).find(item=>item.id===memberId):null;
  const isNew=!person&&!memberId;
  if(member||isNew){
    const age=personAgeAt(birthDate,personSyncToday());
    const record={name,birthDate,classification:personAgeKind(birthDate,personSyncToday())||kind,phone:String(data.get('personPhone')||'').trim(),nickname:String(data.get('nickname')||'').trim(),email:String(data.get('memberEmail')||'').trim().toLowerCase(),active:data.get('memberStatus')!=='inactive',
      lodgingPreferences:{sameRoomWith:data.getAll('sameRoomWith'),bed:String(data.get('bedPreference')||'indiferente'),suite:data.has('suite'),accessibility:String(data.get('accessibility')||'').trim()}};
    if(age!=null)record.age=age;
    if(isNew){
      member={id:uid(),groupId:db.activeGroupId,createdAt:new Date().toISOString(),relationships:[],defaultContributes:kind!=='child',age:null,...record};
      db.members.push(member);message='Pessoa adicionada ao grupo.';
    }else{
      const sharedChanged=member.name!==name||(member.birthDate||'')!==birthDate;
      Object.assign(member,record);
      others=personSyncApply(member.id,{name,birthDate},person?.id||'');
      if(!person){
        const current=(db.people||[]).some(entry=>entry.memberId===member.id&&entry.trip===db.active);
        if(current&&typeof activeOnlineLink==='function'&&activeOnlineLink())scheduleOnlineSync?.();
      }
      message=sharedChanged&&(others.length||!person)?'Cadastro atualizado, também nos eventos em aberto.':(person?'Pessoa atualizada.':'Cadastro atualizado.');
    }
  }
  closeModal();commit(message);
  personSyncOtherTrips(others);
},true);

// Atalho: do cadastro para a participação em um evento.
window.addEventListener('click',event=>{
  const toTrip=event.target.closest('[data-person-sync-participation]');if(!toTrip)return;
  event.preventDefault();event.stopImmediatePropagation();
  const person=(db.people||[]).find(item=>item.id===toTrip.dataset.personSyncParticipation);if(!person)return;
  closeModal();
  if(db.active!==person.trip){db.active=person.trip;db.legacyPage=false;db.simplePage='pessoas';if(typeof commit==='function')commit();else render()}
  personModal(person);
},true);
