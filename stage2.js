'use strict';

/* Etapa 2 funciona sobre o mesmo estado global da aplicação. A migração é aditiva
   e só chega ao localStorage após uma ação explícita do usuário. */
function migrateV3(data){
  data.payments.forEach(payment=>{
    if(!Array.isArray(payment.allocations)){
      const ids=(payment.participantIds||[]).filter(id=>data.people.some(p=>p.id===id&&p.trip===payment.trip));
      const total=Number(payment.amountCents)||0;
      payment.allocations=ids.map((participantId,index)=>({participantId,amountCents:Math.floor(total/Math.max(1,ids.length))+(index<total%Math.max(1,ids.length)?1:0)}));
    }
    payment.participantIds=payment.allocations.map(a=>a.participantId);
    payment.referenceMonth=payment.referenceMonth||(payment.date||'').slice(0,7);
    payment.source=payment.source||{type:'manual',label:'Cadastro no Juntô'};
  });
  data.people.forEach(person=>{
    if(person.contributes==null)person.contributes=true;
    person.familyGroup=person.familyGroup||'';
    person.responsibleId=person.responsibleId||'';
  });
  if(data.financeTab==='contribuicoes')data.financeTab='participantes';
  data.version=Math.max(3,Number(data.version)||0);
  return data;
}
db=migrateV3(db);

const allocations=()=>pays().flatMap(payment=>payment.allocations.map(item=>({...item,paymentId:payment.id,date:payment.date,referenceMonth:payment.referenceMonth,payer:payment.payer})));
const allocatedFor=id=>allocations().filter(a=>a.participantId===id).reduce((sum,a)=>sum+a.amountCents,0);
const paymentMonth=p=>p.referenceMonth||p.date?.slice(0,7)||'';
const monthLabel=value=>value?new Intl.DateTimeFormat('pt-BR',{month:'short',year:'2-digit',timeZone:'UTC'}).format(new Date(value+'-15T12:00:00Z')).replace('.',''):'Sem mês';
const statusFor=(paid,goal,contributes=true)=>!contributes?'Não contribui':paid>=goal?'Quitado':paid>0?'Em andamento':'Não iniciado';
function setupGuide(){
  db.onboardingDismissed=db.onboardingDismissed||{};if(db.onboardingDismissed[db.active])return '';
  const steps=[
    {done:Boolean(trip()?.name&&trip()?.region),title:'Configure a viagem',text:'Destino, datas, hóspedes e orçamento.',page:'viagem'},
    {done:people().length>0,title:'Adicione participantes',text:'Inclua hóspedes, contribuintes e responsáveis.',page:'pessoas'},
    {done:people().some(p=>p.contributes!==false&&Number.isInteger(p.targetCents)),title:'Defina as contribuições',text:'Ajuste metas individuais quando necessário.',page:'pessoas'},
    {done:pays().length>0,title:'Registre o primeiro pagamento',text:'Distribua o valor entre um ou mais beneficiários.',action:'payment'}
  ];
  const complete=steps.filter(step=>step.done).length;
  return `<section class="card setup-guide"><div class="section-head"><div><h2>Primeiros passos</h2><p>${complete} de ${steps.length} concluídos · faça no seu ritmo</p></div><button class="button ghost small" data-dismiss-guide>Ocultar</button></div><div class="setup-steps">${steps.map((step,index)=>`<button class="setup-step ${step.done?'done':''}" ${step.action?'data-new-payment':`data-page="${step.page}"`}><span>${step.done?'✓':index+1}</span><div><strong>${step.title}</strong><small>${step.text}</small></div><b>${step.done?'Concluído':'Abrir'} →</b></button>`).join('')}</div></section>`;
}

function home(){
  if(!trip())return noTrip();
  const goal=target(),got=received(),out=spent(),future=expenses().reduce((sum,e)=>sum+Math.max(0,e.plannedCents-e.paidCents),0),due=Math.max(0,goal-got),pct=goal?Math.min(100,Math.round(got/goal*100)):0;
  const upcoming=expenses().filter(e=>e.status!=='pago'&&e.date).sort((a,b)=>a.date.localeCompare(b.date)).slice(0,4);
  return head('Seu espaço de viagem','Decisões, caixa e próximos compromissos da viagem em uma única visão.','<button class="button primary" data-new-payment>+ Novo pagamento</button>')+demo()+setupGuide()+
  `<section class="hero"><div><small>VIAGEM ATIVA</small><h2>${esc(trip().name)}</h2><p>${esc(trip().region||'Destino a escolher')} · ${trip().start?date(trip().start):'Data a definir'}</p></div><button class="button" data-page="busca">Encontrar uma casa ↗</button></section>
  <div class="grid">${metric('Orçamento total',cash(goal),'Previsto')}${metric('Total arrecadado',cash(got),'Recebido')}${metric('Despesas pagas',cash(out),'Pago')}${metric('Saldo em caixa',cash(got-out),'Recebido menos pago')}${metric('Ainda não recebido',cash(due),'Pendente')}${metric('Compromissos futuros',cash(future),'Previsto menos pago')}${metric('Participantes',people().length,`${people().filter(p=>p.contributes).length} contribuintes`)}${metric('Próximos vencimentos',upcoming.length,'Despesas pendentes')}</div>
  <div class="split">${card('Progresso financeiro',`<div class="progress"><span style="width:${pct}%"></span></div><div class="progress-line"><span>${pct}% arrecadado</span><strong>${cash(due)} pendente</strong></div><div class="actions"><button class="button primary" data-new-payment>Registrar contribuição</button><button class="button secondary" data-add-expense>Registrar despesa</button></div>`)}${card('Próximos vencimentos',upcoming.length?upcoming.map(e=>`<div class="upcoming"><div><strong>${esc(e.description)}</strong><div class="record-meta">${date(e.date)} · ${esc(e.category)}</div></div><strong>${cash(Math.max(0,e.plannedCents-e.paidCents))}</strong></div>`).join(''):empty('✓','Nada pendente','Nenhuma despesa futura foi cadastrada.'))}</div>`;
}

function participantForm(person={}){
  const responsibleOptions=[['','A própria pessoa / não definido'],...people().filter(p=>p.id!==person.id).map(p=>[p.id,p.name])];
  return `<div class="form-grid">${field('name','Nome','text',person.name||'','required maxlength="80"')}${field('familyGroup','Núcleo familiar / grupo','text',person.familyGroup||'','maxlength="80" placeholder="Ex.: Núcleo familiar"')}${select('responsibleId','Responsável financeiro',responsibleOptions,person.responsibleId||'')}${field('target','Meta individual (R$)','number',Number.isInteger(person.targetCents)?inputMoney(person.targetCents):'','min="0" step="0.01"','Vazio usa a meta sugerida da viagem.')}<div class="field full"><label class="check"><input type="checkbox" name="contributes" ${person.contributes!==false?'checked':''}> Participa financeiramente da viagem</label><p class="help">Desmarque para hóspedes que não contribuem diretamente.</p></div></div>`;
}
function participants(){
  if(!trip())return noTrip();
  const list=people().length?people().map(p=>{const responsible=people().find(x=>x.id===p.responsibleId);return `<div class="record"><div><div class="record-title">${esc(p.name)}${p.familyGroup?`<span class="family-tag">${esc(p.familyGroup)}</span>`:''} ${p.demo?'<span class="badge warn">Exemplo</span>':''}</div><div class="record-meta">${p.contributes===false?'Não contribui':`Meta: ${cash(personTarget(p))}`}${responsible?` · Responsável: ${esc(responsible.name)}`:''}</div></div><div class="record-actions"><button class="button ghost small" data-edit-person-v3="${p.id}">Editar</button><button class="button danger small" data-remove="people" data-id="${p.id}" data-label="participante">Excluir</button></div></div>`}).join(''):empty('♙','Nenhum participante','Cadastre hóspedes, contribuintes e responsáveis financeiros.');
  return head('Participantes','Organize hóspedes, núcleos familiares, responsáveis e metas individuais.')+demo()+`<div class="grid">${metric('Hóspedes previstos',trip().guests||0)}${metric('Participantes cadastrados',people().length)}${metric('Pagantes previstos',trip().payers||0)}${metric('Contribuintes marcados',people().filter(p=>p.contributes).length)}</div><div class="split">${card('Pessoas no grupo',list)}${card('Adicionar participantes em sequência',`<form id="person-v3">${participantForm()}<div class="actions"><button class="button primary">Adicionar e continuar</button></div><p class="help">Após salvar, o formulário fica pronto para a próxima pessoa. Os campos opcionais podem ser completados depois.</p></form>`)}</div>`;
}




function admin(){
  const eventPlan=trip()?.eventType==='event',kind=eventPlan?'evento':'viagem',editable=typeof canOpenPlanningSettings==='function'&&canOpenPlanningSettings();
  const settings=`${editable?`<div class="record"><div><strong>Dados d${eventPlan?'o':'a'} ${kind}</strong><div class="record-meta">Datas, local, fotos e acessos</div></div><button type="button" class="button secondary small" data-trip-settings>Editar ${kind}</button></div>`:'<p class="help">Entre na sua conta para editar datas, local e fotos.</p>'}<div class="record"><div><strong>Participantes</strong><div class="record-meta">Quem vai, pagantes e isentos</div></div><button type="button" class="button secondary small" data-simple-page="pessoas">Abrir</button></div><div class="record"><div><strong>Caixinha e rateio</strong><div class="record-meta">Valor, parcelas, vencimento e saldo anterior</div></div><button type="button" class="button secondary small" data-simple-page="contribuicoes">Abrir</button></div>`;
  const backup=`<p class="help">Inclui todos os planejamentos, participantes, pagamentos, gastos e locações deste navegador.</p><div class="stack"><button class="button secondary" id="export">Baixar backup</button><div class="field"><label for="import">Restaurar backup</label><input id="import" type="file" accept="application/json,.json"></div></div><details><summary>Apagar tudo e voltar à demonstração</summary><button class="button danger" id="reset" style="margin-top:12px">Restaurar demonstração</button></details>`;
  return head('Configurações e backup','Dados do planejamento e cópia de segurança.')+`<div class="split">${card(`Configurações d${eventPlan?'o':'a'} ${kind}`,settings)}${card('Backup',backup)}</div>`;
}
function personModal(person){modal('Editar participante','Atualize organização, responsabilidade e meta.',`<form id="person-v3-edit" data-id="${person.id}">${participantForm(person)}<div class="actions"><button type="button" class="button secondary" data-close>Cancelar</button><button class="button primary">Salvar alterações</button></div></form>`)}

document.addEventListener('click',event=>{
  
  if(event.target.closest('[data-dismiss-guide]')){db.onboardingDismissed=db.onboardingDismissed||{};db.onboardingDismissed[db.active]=true;commit('O guia foi ocultado. Você pode reativá-lo na Administração.');return}
  
  const editPerson=event.target.closest('[data-edit-person-v3]');if(editPerson){personModal(db.people.find(p=>p.id===editPerson.dataset.editPersonV3));return}
});
document.addEventListener('submit',event=>{
  const id=event.target.id;if(!['person-v3','person-v3-edit'].includes(id))return;event.preventDefault();event.stopImmediatePropagation();const formData=new FormData(event.target);
  const targetValue=formData.get('target')?cents(formData.get('target')):null,data={name:formData.get('name').trim(),familyGroup:formData.get('familyGroup').trim(),responsibleId:formData.get('responsibleId'),targetCents:targetValue,contributes:formData.has('contributes'),contributionStatus:'configured',share:formData.has('contributes')?1:0};
  if(id==='person-v3')db.people.push({id:uid(),trip:db.active,...data});else Object.assign(db.people.find(p=>p.id===event.target.dataset.id),data);const simplePlan=trip()?.contributionPlan;if(simplePlan){const payers=people().filter(person=>person.contributes!==false);simplePlan.participantIds=payers.map(person=>person.id);simplePlan.payerCount=payers.length;if(simplePlan.mode==='cost_split'&&simplePlan.goalCents&&payers.length)simplePlan.monthlyCents=Math.ceil(Math.max(0,simplePlan.goalCents-(simplePlan.openingBalanceCents||0))/(payers.length*Math.max(1,simplePlan.monthCount||1)))}closeModal();commit(id==='person-v3'?'Participante adicionado. Você pode incluir a próxima pessoa.':'Participante atualizado e grade de contribuições recalculada.');if(id==='person-v3')setTimeout(()=>$('#name')?.focus());
},true);

document.addEventListener('click',event=>{const reset=event.target.closest('#reset');if(reset){event.preventDefault();event.stopImmediatePropagation();if(confirm('Apagar todos os dados e restaurar a demonstração?')){let restored=migrateV3(clone(DEMO));if(typeof migrateV4==='function')restored=migrateV4(restored);if(typeof migrateV5==='function')restored=migrateV5(restored);if(typeof migrateV7==='function')restored=migrateV7(restored);if(typeof migrateV8==='function')restored=migrateV8(restored);else if(typeof migrateV6==='function')restored=migrateV6(restored);db=restored;commit('Demonstração restaurada.')}return}const button=event.target.closest('[data-remove="people"]');if(!button)return;const linked=db.payments.some(payment=>payment.trip===db.active&&payment.allocations?.some(a=>a.participantId===button.dataset.id));if(linked){event.preventDefault();event.stopImmediatePropagation();toast('Este participante possui pagamentos vinculados. Remova ou edite esses vínculos primeiro.','error')}},true);

async function importData(file){
  if(!file)return;
  try{const parsed=JSON.parse(await file.text());if(!parsed||!['trips','people','payments','houses'].every(key=>Array.isArray(parsed[key])))throw Error('estrutura incompatível');if(!confirm('Substituir os dados locais pelo backup?'))return;db=migrateV3(migrate(parsed));commit('Backup importado e migrado com sucesso.')}catch(error){toast('Não foi possível importar: '+error.message,'error')}
}

render();
