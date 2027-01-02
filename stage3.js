'use strict';

function defaultAgeRules(){return [{id:'child-free',label:'Isenção infantil',minAge:0,maxAge:5,weight:0},{id:'child-half',label:'Meia cota infantil',minAge:6,maxAge:12,weight:.5},{id:'child-full',label:'Cota integral',minAge:13,maxAge:null,weight:1}]}
function migrateV4(data){
  if(!Array.isArray(data.families))data.families=[];
  data.trips.forEach(current=>{
    if(!Number.isInteger(current.totalBudgetCents))current.totalBudgetCents=(current.budgetCents||0)+(current.extrasCents||0);
    current.distributionRule=current.distributionRule||'weights';
    current.monthlyContributionCents=Number.isInteger(current.monthlyContributionCents)?current.monthlyContributionCents:null;
    current.fundraisingDeadline=current.fundraisingDeadline||'';
    if(!Array.isArray(current.ageRules)||!current.ageRules.length)current.ageRules=defaultAgeRules();
  });
  data.people.forEach(person=>{
    const currentTrip=data.trips.find(item=>item.id===person.trip);
    if(!person.familyId&&person.familyGroup){
      let family=data.families.find(item=>item.trip===person.trip&&item.name.toLocaleLowerCase('pt-BR')===person.familyGroup.toLocaleLowerCase('pt-BR'));
      if(!family){family={id:'family-'+person.trip+'-'+data.families.length,trip:person.trip,name:person.familyGroup,responsibleId:'',notes:''};data.families.push(family)}
      person.familyId=family.id;
    }
    person.familyId=person.familyId||'';
    person.participantType=person.participantType||'adult';
    person.birthDate=person.birthDate||'';
    person.useAgeRule=person.useAgeRule!==false;
    person.weightOverride=person.weightOverride===true;
    if(!Number.isFinite(Number(person.share)))person.share=person.contributes===false?0:1;
    if(person.customTargetCents==null&&Number.isInteger(person.targetCents)&&data.version<4)person.customTargetCents=person.targetCents;
    if(person.customTargetCents!=null&&!Number.isInteger(person.customTargetCents))person.customTargetCents=null;
    if(!Number.isInteger(person.targetCents)&&currentTrip?.totalBudgetCents===0)person.targetCents=0;
  });
  data.version=Math.max(4,Number(data.version)||0);return data;
}
db=migrateV4(db);

const families=()=>own(db.families);
const familyFor=person=>families().find(family=>family.id===person.familyId);
const ageOf=person=>JuntoRateEngine.ageAt(person.birthDate,trip()?.start);
const effectiveWeight=person=>JuntoRateEngine.weightFor(person,trip());
const ratePreview=()=>JuntoRateEngine.calculate({budgetCents:target(),people:people(),trip:trip()});
const contributorCount=()=>people().filter(person=>effectiveWeight(person)>0).length;
const targetConfirmed=()=>people().length>0&&!trip()?.rateNeedsReview&&people().every(person=>Number.isInteger(person.targetCents));

function setupGuide(){
  db.onboardingDismissed=db.onboardingDismissed||{};if(db.onboardingDismissed[db.active])return '';
  const steps=[
    {done:Boolean(trip()?.name&&target()>=0),title:'Configure a viagem',text:'Informe orçamento, datas e regra de divisão.',page:'viagem'},
    {done:families().length>0,title:'Crie os núcleos',text:'Agrupe famílias e responsáveis financeiros.',page:'pessoas'},
    {done:people().length>0,title:'Adicione participantes',text:'Configure adultos, crianças e cotas.',page:'pessoas'},
    {done:targetConfirmed(),title:'Confirme o rateio',text:'Revise as metas antes de aplicá-las.',action:'rate'}
  ];
  const complete=steps.filter(step=>step.done).length;
  return `<section class="card setup-guide"><div class="section-head"><div><h2>Primeiros passos</h2><p>${complete} de ${steps.length} concluídos · você pode completar depois</p></div><button class="button ghost small" data-dismiss-guide>Ocultar</button></div><div class="setup-steps">${steps.map((step,index)=>`<button class="setup-step ${step.done?'done':''}" ${step.action?'data-preview-rate':`data-page="${step.page}"`}><span>${step.done?'✓':index+1}</span><div><strong>${step.title}</strong><small>${step.text}</small></div><b>${step.done?'Concluído':'Abrir'} →</b></button>`).join('')}</div></section>`;
}

function home(){
  if(!trip())return noTrip();
  const goal=target(),got=received(),out=spent(),due=Math.max(0,goal-got),pct=goal?Math.min(100,Math.round(got/goal*100)):0,familyPending=families().filter(family=>familyTotals(family.id).remaining>0).length;
  return head('Seu espaço de viagem','Orçamento, rateio e caixa da viagem em uma única visão.','<button class="button primary" data-new-payment>+ Novo pagamento</button>')+demo()+setupGuide()+`<section class="hero"><div><small>VIAGEM ATIVA</small><h2>${esc(trip().name)}</h2><p>${esc(trip().region||'Destino a escolher')} · ${trip().start?date(trip().start):'Data a definir'}</p></div><button class="button" data-preview-rate>Revisar rateio</button></section><div class="grid">${metric('Orçamento total',cash(goal),'Previsto para rateio')}${metric('Total arrecadado',cash(got),'Recebido')}${metric('Saldo em caixa',cash(got-out),'Recebido menos gasto')}${metric('Ainda necessário',cash(due),'Até a meta')}${metric('Hóspedes',people().length,`${trip().guests||people().length} previstos`)}${metric('Cotas',formatWeight(people().reduce((sum,p)=>sum+effectiveWeight(p),0)),'Peso total')}${metric('Núcleos familiares',families().length,`${familyPending} com saldo pendente`)}${metric('Contribuintes',contributorCount(),'Calculado pelas cotas')}</div><div class="split">${card('Progresso da arrecadação',`<div class="progress"><span style="width:${pct}%"></span></div><div class="progress-line"><span>${pct}% arrecadado</span><strong>${cash(due)} pendente</strong></div><div class="actions"><button class="button primary" data-new-payment>Registrar contribuição</button><button class="button secondary" data-page="pessoas">Famílias e pessoas</button></div>`)}${card('Rateio atual',targetConfirmed()?`<div class="notice info">Metas confirmadas somam <b>${cash(people().reduce((sum,p)=>sum+personTarget(p),0))}</b>. Alterações de orçamento ou cotas exigem uma nova confirmação.</div>`:`<div class="notice">Cadastre as pessoas e confirme o rateio para gerar as metas individuais.</div><button class="button primary" data-preview-rate style="margin-top:14px">Calcular rateio</button>`)}</div>`;
}

function formatWeight(value){return new Intl.NumberFormat('pt-BR',{maximumFractionDigits:3}).format(Number(value)||0)}
function travel(){
  const current=trip(),options=db.trips.map(item=>`<option value="${item.id}" ${item.id===db.active?'selected':''}>${esc(item.name)}</option>`).join('');
  const picker=db.trips.length?`<div class="field"><label for="active-trip">Viagem ativa</label><select id="active-trip">${options}</select></div>`:empty('◇','Nenhuma viagem','Crie sua primeira viagem ao lado.');
  const editor=current?`<form id="trip-v4"><div class="form-grid">${field('name','Nome','text',current.name,'required maxlength="80"')}${field('region','Destino / região','text',current.region||'','maxlength="100"')}${field('start','Data de início','date',current.start||'')}${field('end','Data de saída','date',current.end||'')}${field('guests','Total de hóspedes previsto','number',current.guests||people().length,'min="0" step="1"')}${field('totalBudget','Valor total previsto (R$)','number',inputMoney(target()),'required min="0" step="0.01"')}${select('distributionRule','Regra de divisão',[['weights','Por cotas / pesos'],['equal','Igual entre participantes do rateio']],current.distributionRule||'weights')}${field('monthlyContribution','Contribuição mensal sugerida (R$)','number',Number.isInteger(current.monthlyContributionCents)?inputMoney(current.monthlyContributionCents):'','min="0" step="0.01"','Opcional; não registra pagamentos.')}${field('fundraisingDeadline','Data-limite de arrecadação','date',current.fundraisingDeadline||'')}<div class="field full"><label for="notes">Observações</label><textarea id="notes" name="notes" maxlength="500">${esc(current.notes||'')}</textarea></div></div><fieldset class="age-rules"><legend>Regras para crianças</legend><p class="help">Aplicadas somente quando a criança tem nascimento informado e não possui peso sobrescrito.</p><div class="form-grid compact-age">${field('freeMaxAge','Isenção até (anos)','number',current.ageRules[0]?.maxAge??5,'min="0" step="1"')}${field('freeWeight','Peso da faixa isenta', 'number',current.ageRules[0]?.weight??0,'min="0" step="0.01"')}${field('halfMaxAge','Meia cota até (anos)','number',current.ageRules[1]?.maxAge??12,'min="1" step="1"')}${field('halfWeight','Peso da faixa intermediária','number',current.ageRules[1]?.weight??.5,'min="0" step="0.01"')}${field('fullWeight','Peso acima das faixas','number',current.ageRules[2]?.weight??1,'min="0" step="0.01"')}</div></fieldset><div class="actions"><button class="button secondary" type="button" data-preview-rate>Visualizar rateio</button><button class="button primary">Salvar configuração</button></div></form>`:empty('✎','Nada para editar','Crie uma viagem primeiro.');
  return head('Minhas viagens','Configure o orçamento e as regras sem precisar definir previamente um número de pagantes.')+`<div class="split">${card('Viagem ativa',picker,'Trocar a seleção atualiza todo o painel')}${card('Criar outra viagem',`<form id="trip-v4-create"><div class="stack">${field('newname','Nome','text','','required maxlength="80"')}${field('newregion','Destino','text','','required maxlength="100"')}<button class="button primary">Criar viagem</button></div></form>`)}</div><div style="margin-top:16px">${card('Orçamento e regras',editor,'Salvar não altera metas já confirmadas')}</div>`;
}

function familyOptions(selected=''){return [['','Sem núcleo familiar'],...families().map(family=>[family.id,family.name])].map(([value,label])=>`<option value="${value}" ${value===selected?'selected':''}>${esc(label)}</option>`).join('')}
function participantForm(person={}){
  const responsibleOptions=[['','A própria pessoa / não definido'],...people().filter(item=>item.id!==person.id).map(item=>[item.id,item.name])];
  const age=ageOf(person),custom=Number.isInteger(person.customTargetCents);
  return `<div class="form-grid">${field('name','Nome','text',person.name||'','required maxlength="80"')}<div class="field"><label for="familyId">Núcleo familiar</label><div class="field-inline-action"><select id="familyId" name="familyId">${familyOptions(person.familyId||'')}</select><button type="button" class="button secondary" data-create-family-inline>+ Criar núcleo</button></div><p class="help">Opcional. Crie um núcleo para agrupar pessoas da mesma família.</p></div>${select('participantType','Tipo',[['adult','Adulto'],['child','Criança']],person.participantType||'adult')}${field('birthDate','Data de nascimento (opcional)','date',person.birthDate||'','',age==null?'Informe apenas se necessário para a regra etária.':'Idade na viagem: '+age+' anos.')}${select('responsibleId','Responsável financeiro',responsibleOptions,person.responsibleId||'')}${field('share','Peso da cota','number',person.share??1,'required min="0" step="0.01"','Aceita 0, 0,5, 1 ou outro peso.')}${field('customTarget','Meta personalizada (R$)','number',custom?inputMoney(person.customTargetCents):'','min="0" step="0.01"','Vazio permite que o rateio calcule a meta.')}<div class="field full option-grid"><label class="check"><input type="checkbox" name="contributes" ${person.contributes!==false?'checked':''}> Entra no rateio</label><label class="check"><input type="checkbox" name="useAgeRule" ${person.useAgeRule!==false?'checked':''}> Aplicar regra etária quando possível</label><label class="check"><input type="checkbox" name="weightOverride" ${person.weightOverride===true?'checked':''}> Sobrescrever regra com o peso informado</label></div></div>`;
}
function familyForm(family={}){const options=[['','Não definido'],...people().map(person=>[person.id,person.name])];return `<form id="family-v4" data-id="${family.id||''}"><div class="form-grid">${field('familyName','Nome do núcleo','text',family.name||'','required maxlength="80"')}${select('familyResponsible','Responsável financeiro',options,family.responsibleId||'')}${field('familyNotes','Observações','text',family.notes||'','maxlength="180"')}</div><div class="actions"><button type="button" class="button secondary" data-close>Cancelar</button><button class="button primary">Salvar núcleo</button></div></form>`}
function openFamily(family={}){modal(family.id?'Editar núcleo familiar':'Novo núcleo familiar','O responsável por pagar não altera a obrigação individual.',familyForm(family))}

function participants(){
  if(!trip())return noTrip();
  const familyList=families().length?families().map(family=>{const totals=familyTotals(family.id),responsible=people().find(person=>person.id===family.responsibleId);return `<div class="record"><div><div class="record-title">${esc(family.name)}</div><div class="record-meta">${totals.guests} hóspede${totals.guests===1?'':'s'} · ${formatWeight(totals.weight)} cotas · Meta ${cash(totals.target)}${responsible?` · Responsável: ${esc(responsible.name)}`:''}</div></div><div class="record-actions"><button class="button ghost small" data-edit-family="${family.id}">Editar</button><button class="button danger small" data-remove-family="${family.id}">Excluir</button></div></div>`}).join(''):empty('⌂','Nenhum núcleo familiar','Crie núcleos opcionais ou cadastre pessoas sem agrupamento.');
  const list=people().length?people().map(person=>{const family=familyFor(person),responsible=people().find(item=>item.id===person.responsibleId),age=ageOf(person),weight=effectiveWeight(person);return `<div class="record"><div><div class="record-title">${esc(person.name)}${family?`<span class="family-tag">${esc(family.name)}</span>`:''}${person.demo?'<span class="badge warn">Exemplo</span>':''}</div><div class="record-meta">${person.participantType==='child'?'Criança':'Adulto'}${age==null?' · idade não informada':` · ${age} anos na viagem`} · Peso ${formatWeight(weight)} · ${person.contributes===false?'Fora do rateio':`Meta ${Number.isInteger(person.targetCents)?cash(personTarget(person)):'não confirmada'}`}${Number.isInteger(person.customTargetCents)?' (personalizada)':''}${responsible?` · Pagador: ${esc(responsible.name)}`:''}</div></div><div class="record-actions"><button class="button ghost small" data-edit-person-v3="${person.id}">Editar</button><button class="button danger small" data-remove="people" data-id="${person.id}" data-label="participante">Excluir</button></div></div>`}).join(''):empty('♙','Nenhum participante','Cadastre adultos e crianças em sequência.');
  return head('Famílias e participantes','Organize hóspedes, responsabilidades e cotas sem confundir pagador com obrigação financeira.','<button class="button primary" data-preview-rate>Revisar rateio</button>')+demo()+`<div class="grid">${metric('Hóspedes previstos',trip().guests||0)}${metric('Pessoas cadastradas',people().length)}${metric('Participantes no rateio',contributorCount())}${metric('Cotas totais',formatWeight(people().reduce((sum,p)=>sum+effectiveWeight(p),0)))}</div><div class="split">${card('Núcleos familiares',familyList,'Agrupamento opcional')}${card('Novo núcleo',familyForm())}</div><div class="split">${card('Pessoas no grupo',list)}${card('Adicionar pessoas em sequência',`<form id="person-v4">${participantForm()}<div class="actions"><button class="button primary">Adicionar e continuar</button></div><p class="help">Após salvar, o formulário fica pronto para a próxima pessoa. Confirme o rateio quando terminar.</p></form>`)}</div>`;
}

function familyTotals(familyId){const members=people().filter(person=>person.familyId===familyId),ids=new Set(members.map(person=>person.id)),paid=allocations().filter(item=>ids.has(item.participantId)).reduce((sum,item)=>sum+item.amountCents,0),goal=members.reduce((sum,person)=>sum+personTarget(person),0);return {guests:members.length,weight:members.reduce((sum,p)=>sum+effectiveWeight(p),0),target:goal,paid,remaining:Math.max(0,goal-paid)}}

function showRatePreview(){
  if(!trip())return toast('Crie uma viagem antes de calcular o rateio.','error');
  const preview=ratePreview();
  if(!preview.ok)return modal('Rateio não disponível','Revise as configurações antes de continuar.',`<div class="notice import-danger">${esc(preview.error)}</div><div class="actions"><button class="button secondary" data-close>Fechar</button></div>`);
  const rows=preview.rows.map(row=>{const person=people().find(item=>item.id===row.participantId),family=familyFor(person);return `<div class="rate-row"><div><strong>${esc(person.name)}</strong><small>${family?esc(family.name)+' · ':''}${row.custom?'Meta personalizada':formatWeight(row.weight)+' cotas'}</small></div><strong>${cash(row.targetCents)}</strong></div>`}).join('');
  const changed=preview.rows.filter(row=>row.targetCents!==personTarget(people().find(person=>person.id===row.participantId))).length;
  modal('Prévia do rateio','Confira todos os valores antes de atualizar as metas.',`<div class="grid rate-metrics">${metric('Orçamento',cash(preview.budgetCents))}${metric('Cotas distribuídas',formatWeight(preview.totalWeight))}${metric('Metas personalizadas',cash(preview.customTotalCents))}${metric('Metas alteradas',changed)}</div><div class="rate-list">${rows}</div><div class="allocation-total ${preview.distributedCents===preview.budgetCents?'':'invalid'}"><span>Total das metas</span><strong>${cash(preview.distributedCents)} de ${cash(preview.budgetCents)}</strong></div><div class="notice info" style="margin-top:12px">Pagamentos e alocações existentes não serão alterados.</div><div class="actions"><button class="button secondary" data-close>Cancelar</button><button class="button primary" data-confirm-rate ${preview.distributedCents!==preview.budgetCents?'disabled':''}>Confirmar metas</button></div>`);
}
function confirmRate(){const preview=ratePreview();if(!preview.ok||preview.distributedCents!==preview.budgetCents)return toast('O rateio deixou de ser válido. Gere uma nova prévia.','error');preview.rows.forEach(row=>{const person=people().find(item=>item.id===row.participantId);person.targetCents=row.targetCents});trip().payers=contributorCount();trip().rateConfirmedAt=new Date().toISOString();trip().rateNeedsReview=false;closeModal();commit('Rateio confirmado. Nenhum pagamento foi alterado.')}

function personModal(person){modal('Editar participante','Atualize núcleo, regra de cota e responsabilidade.',`<form id="person-v4-edit" data-id="${person.id}">${participantForm(person)}<div class="actions"><button type="button" class="button secondary" data-close>Cancelar</button><button class="button primary">Salvar alterações</button></div></form>`)}


document.addEventListener('click',event=>{
  const createFamilyInline=event.target.closest('[data-create-family-inline]');if(createFamilyInline){event.preventDefault();event.stopImmediatePropagation();const name=prompt('Nome do novo núcleo familiar:')?.trim();if(!name)return;const existing=families().find(family=>family.name.localeCompare(name,'pt-BR',{sensitivity:'base'})===0),family=existing||{id:uid(),trip:db.active,name,responsibleId:'',notes:''};if(!existing){db.families.push(family);save()}const selectElement=createFamilyInline.closest('.field')?.querySelector('[name="familyId"]');if(selectElement){if(![...selectElement.options].some(option=>option.value===family.id))selectElement.add(new Option(family.name,family.id));selectElement.value=family.id}toast(existing?'Núcleo já existente selecionado.':'Núcleo criado e selecionado.');return}
  const preview=event.target.closest('[data-preview-rate]');if(preview){event.preventDefault();event.stopImmediatePropagation();showRatePreview();return}
  if(event.target.closest('[data-confirm-rate]')){event.preventDefault();event.stopImmediatePropagation();confirmRate();return}
  const edit=event.target.closest('[data-edit-family]');if(edit){event.preventDefault();event.stopImmediatePropagation();openFamily(families().find(family=>family.id===edit.dataset.editFamily));return}
  const removeFamily=event.target.closest('[data-remove-family]');if(removeFamily){event.preventDefault();event.stopImmediatePropagation();const family=families().find(item=>item.id===removeFamily.dataset.removeFamily);if(confirm(`Excluir o núcleo ${family?.name||''}? Os participantes ficarão sem núcleo.`)){people().filter(person=>person.familyId===family.id).forEach(person=>person.familyId='');db.families=db.families.filter(item=>item.id!==family.id);commit('Núcleo excluído; participantes preservados.')}return}
  const removePerson=event.target.closest('[data-remove="people"]');if(removePerson&&!db.payments.some(payment=>payment.trip===db.active&&payment.allocations?.some(item=>item.participantId===removePerson.dataset.id)))trip().rateNeedsReview=true;
},true);

document.addEventListener('submit',event=>{
  const id=event.target.id;if(!['trip-v4','trip-v4-create','family-v4','person-v4','person-v4-edit'].includes(id))return;
  event.preventDefault();event.stopImmediatePropagation();const formData=new FormData(event.target);
  if(id==='trip-v4-create'){const tripId=uid();db.trips.push({id:tripId,name:formData.get('newname').trim(),region:formData.get('newregion').trim(),start:'',end:'',guests:0,payers:0,budget:0,extras:0,budgetCents:0,extrasCents:0,totalBudgetCents:0,distributionRule:'weights',monthlyContributionCents:null,fundraisingDeadline:'',ageRules:defaultAgeRules(),notes:'',demo:false});db.active=tripId;commit('Viagem criada. Complete o orçamento e as regras quando quiser.');return}
  if(id==='trip-v4'){
    if(formData.get('start')&&formData.get('end')&&formData.get('end')<formData.get('start'))return toast('A saída não pode ser anterior à entrada.','error');
    const freeMax=Number(formData.get('freeMaxAge')),halfMax=Number(formData.get('halfMaxAge'));if(!Number.isInteger(freeMax)||!Number.isInteger(halfMax)||halfMax<=freeMax)return toast('As faixas etárias precisam ser crescentes.','error');
    const budget=cents(formData.get('totalBudget')),monthly=formData.get('monthlyContribution')?cents(formData.get('monthlyContribution')):null;if(!Number.isInteger(budget)||budget<0||monthly!=null&&monthly<0)return toast('Revise os valores monetários.','error');
    Object.assign(trip(),{name:formData.get('name').trim(),region:formData.get('region').trim(),start:formData.get('start'),end:formData.get('end'),guests:Math.max(0,Number(formData.get('guests'))||0),totalBudgetCents:budget,distributionRule:formData.get('distributionRule'),monthlyContributionCents:monthly,fundraisingDeadline:formData.get('fundraisingDeadline'),notes:formData.get('notes').trim(),rateNeedsReview:true,ageRules:[{id:'child-free',label:'Faixa inicial',minAge:0,maxAge:freeMax,weight:Number(formData.get('freeWeight'))||0},{id:'child-half',label:'Faixa intermediária',minAge:freeMax+1,maxAge:halfMax,weight:Number(formData.get('halfWeight'))||0},{id:'child-full',label:'Faixa final',minAge:halfMax+1,maxAge:null,weight:Number(formData.get('fullWeight'))||0}]});commit('Configuração salva. Revise o rateio para atualizar as metas.');return;
  }
  if(id==='family-v4'){const familyId=event.target.dataset.id,record={trip:db.active,name:formData.get('familyName').trim(),responsibleId:formData.get('familyResponsible'),notes:formData.get('familyNotes').trim()},existing=db.families.find(family=>family.id===familyId);existing?Object.assign(existing,record):db.families.push({id:uid(),...record});closeModal();commit(existing?'Núcleo atualizado.':'Núcleo criado.');return}
  const custom=formData.get('customTarget')?cents(formData.get('customTarget')):null,share=Number(formData.get('share'));if(!Number.isFinite(share)||share<0||custom!=null&&custom<0)return toast('Revise o peso e a meta personalizada.','error');
  const record={name:formData.get('name').trim(),familyId:formData.get('familyId'),familyGroup:'',participantType:formData.get('participantType'),birthDate:formData.get('birthDate'),responsibleId:formData.get('responsibleId'),share,contributes:formData.has('contributes'),useAgeRule:formData.has('useAgeRule'),weightOverride:formData.has('weightOverride'),customTargetCents:custom};
  if(id==='person-v4')db.people.push({id:uid(),trip:db.active,targetCents:null,...record});else Object.assign(db.people.find(person=>person.id===event.target.dataset.id),record);trip().rateNeedsReview=true;
  closeModal();commit(id==='person-v4'?'Participante adicionado. Inclua a próxima pessoa ou revise o rateio.':'Participante atualizado. Revise o rateio para aplicar a nova cota.');if(id==='person-v4')setTimeout(()=>$('#name')?.focus());
},true);

async function importData(file){
  if(!file)return;try{const parsed=JSON.parse(await file.text());if(!parsed||!['trips','people','payments','houses'].every(key=>Array.isArray(parsed[key])))throw Error('estrutura incompatível');if(!confirm('Substituir os dados locais pelo backup?'))return;db=migrateV4(migrateV3(migrate(parsed)));commit('Backup importado e migrado com sucesso.')}catch(error){toast('Não foi possível importar: '+error.message,'error')}
}

render();
