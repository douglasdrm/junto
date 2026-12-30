'use strict';

function migrateV6(data){
  if(!Array.isArray(data.competencies))data.competencies=[];
  if(!Array.isArray(data.planChanges))data.planChanges=[];
  data.trips.forEach(current=>{current.financialPlan=current.financialPlan||{mode:'budget',status:'confirmed',startMonth:'',endMonth:'',dueDay:null,defaultMonthlyCents:null,splitBudget:false,monthlyAmounts:{},turmaMonthlyAmounts:{},updatedAt:''};current.financialPlan.turmaMonthlyAmounts=current.financialPlan.turmaMonthlyAmounts||{}});
  data.payments.forEach(payment=>{if(!Array.isArray(payment.competencyAllocations))payment.competencyAllocations=[];payment.unclassifiedCents=Math.max(0,payment.amountCents-payment.competencyAllocations.reduce((sum,item)=>sum+item.amountCents,0))});
  data.competencies.forEach(item=>{item.active=item.active!==false;item.plannedCents=Math.max(0,Math.round(Number(item.plannedCents)||0));item.dueDate=item.dueDate||''});
  data.version=Math.max(8,Number(data.version)||0);return data;
}
function migrateV8(data){return migrateV6(data)}
db=migrateV8(db);

const competencies=()=>db.competencies.filter(item=>item.trip===db.active);
const activeCompetencies=()=>competencies().filter(item=>item.active!==false);
const paidForCompetency=id=>pays().flatMap(payment=>payment.competencyAllocations||[]).filter(item=>item.competencyId===id).reduce((sum,item)=>sum+item.amountCents,0);
const competencyState=item=>{const paid=paidForCompetency(item.id);return {...item,paidCents:paid,pendingCents:Math.max(0,item.plannedCents-paid)}};
const planGoal=()=>{const plan=trip()?.financialPlan;if(plan?.mode==='monthly')return activeCompetencies().reduce((sum,item)=>sum+item.plannedCents,0);return people().reduce((sum,person)=>sum+personTarget(person),0)};
const planLabel=mode=>({monthly:'Caixinha mensal',budget:'Rateio por orçamento',custom:'Metas personalizadas'}[mode]||'Não definido');
const classifiedTotal=payment=>(payment.competencyAllocations||[]).reduce((sum,item)=>sum+item.amountCents,0);







async function importData(file){if(!file)return;try{const parsed=JSON.parse(await file.text());if(!parsed||!['trips','people','payments','houses'].every(key=>Array.isArray(parsed[key])))throw Error('estrutura incompatível');if(!confirm('Substituir os dados locais pelo backup?'))return;db=migrateV8(migrateV5(migrateV4(migrateV3(migrate(parsed)))));commit('Backup importado e migrado para o esquema financeiro v8.')}catch(error){toast('Não foi possível importar: '+error.message,'error')}}

render();
