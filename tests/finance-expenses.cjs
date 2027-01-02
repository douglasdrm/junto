const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.unodev.com.br/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,d=w.document,run=source=>w.eval(source),tick=()=>new Promise(r=>setTimeout(r,40));
const click=async selector=>{const node=d.querySelector(selector);assert(node,'Missing '+selector);node.click();await tick()};
async function addExpense({name,value,people=[],category='outros',installments=1}){
 await click('[data-add-finance-expense]');const form=d.querySelector('#simple-expense');
 form.elements.expenseDescription.value=name;form.elements.expenseCategory.value=category;form.elements.expensePlanned.value=value;
 if(installments>1){form.elements.expenseSchedule.value='monthly';form.elements.expenseInstallments.value=String(installments)}
 if(people.length){form.querySelector('[name="expenseAudience"][value="some"]').click();assert.equal(form.querySelector('[data-expense-people]').hidden,false);people.forEach(id=>form.querySelector(`[name="expensePerson"][value="${id}"]`).click())}
 form.querySelector('[data-expense-action="save"]').click();await tick();
}
const rowOf=name=>[...d.querySelectorAll('.expense-row')].find(row=>row.textContent.includes(name));
(async()=>{await tick();
 run(`juntoOnline.user=null;juntoOnline.client=null;activeOnlineLink=()=>null;db.trips=[{id:'t',name:'Serra',contributionPlan:{mode:'cost_split',costSource:'finance',months:['2027-01']}}];db.active='t';db.people=[{id:'ana',trip:'t',name:'Ana'},{id:'bia',trip:'t',name:'Bia'},{id:'leo',trip:'t',name:'Leo',contributes:false}];db.payments=[];db.expenses=[];db.shoppingItems=[];db.consumptionGroups=[];db.simplePage='financeiro';db.simpleFinanceTab='extras';render()`);

 // O gasto lançado aparece na mesma tela, com a pessoa.
 await addExpense({name:'Remédio',value:'50,00',people:['ana']});
 assert.match(rowOf('Remédio').textContent,/Para Ana/);
 assert.deepEqual(JSON.parse(run('JSON.stringify(personContributionGoals())')),{ana:5000,bia:0});
 await addExpense({name:'Casa',value:'100,00'});
 assert.match(rowOf('Casa').textContent,/Dividido entre todos/);
 assert.deepEqual(JSON.parse(run('JSON.stringify(personContributionGoals())')),{ana:10000,bia:5000});

 // "Só algumas pessoas" sem ninguém marcado não salva; quem não paga não é opção.
 await click('[data-add-finance-expense]');let form=d.querySelector('#simple-expense');form.elements.expenseDescription.value='Sem dono';form.elements.expensePlanned.value='10,00';form.querySelector('[value="some"]').click();
 assert(!form.querySelector('[name="expensePerson"][value="leo"]'));form.querySelector('[data-expense-action="save"]').click();await tick();assert.equal(run('db.expenses.length'),2);run('closeModal()');

 // Trocar a pessoa pela edição vale para todas as parcelas, e grupos sem uso são descartados.
 await addExpense({name:'Passeio',value:'90,00',people:['ana'],installments:3});assert.equal(run('db.consumptionGroups.length'),1);
 rowOf('Passeio').querySelector('[data-edit-simple-expense]').click();await tick();form=d.querySelector('#simple-expense-item-edit');
 assert(form.querySelector('[name="expensePerson"][value="ana"]').checked);form.querySelector('[name="expensePerson"][value="ana"]').click();form.querySelector('[name="expensePerson"][value="bia"]').click();form.querySelector('.button.primary').click();await tick();
 assert.equal([...d.querySelectorAll('.expense-row')].filter(row=>/Passeio/.test(row.textContent)&&/Para Bia/.test(row.textContent)).length,3);

 // Excluir pede confirmação e remove o parcelamento inteiro.
 rowOf('Passeio').querySelector('[data-edit-simple-expense]').click();await tick();await click('[data-delete-expense]');await click('[data-confirm-cancel]');assert.equal(run('db.expenses.length'),5);
 await click('[data-delete-expense]');await click('[data-confirm-ok]');assert.equal(run('db.expenses.length'),2);assert.equal(run('db.consumptionGroups.length'),1);assert(!rowOf('Passeio'));

 // Quem deixou de pagar não some em silêncio.
 run(`db.people[0].contributes=false;render()`);assert.match(rowOf('Remédio').textContent,/Sem pagante/);run(`delete db.people[0].contributes;render()`);

 // Total de mercado só substitui a lista depois de confirmar.
 run(`db.shoppingItems=[{id:'i',trip:'t',year:2027,name:'Arroz',quantity:1,unitPriceCents:30000,purchased:false}];db.shoppingYear=2027;render()`);assert(rowOf('Lista de mercado'));
 await addExpense({name:'Pão',value:'20,00',category:'mercado'});assert(d.querySelector('.confirm-bg'));await click('[data-confirm-cancel]');assert.equal(run('hasMarketTotal()'),false);
 d.querySelector('#simple-expense [data-expense-action="save"]').click();await tick();await click('[data-confirm-ok]');assert.equal(run('hasMarketTotal()'),true);assert.match(d.querySelector('#app').textContent,/lista de compras não entram nas contas/);

 // Grupos de consumo podem ser reabertos; os automáticos não aparecem ali nem no item de compra.
 run(`db.consumptionGroups.push({id:'beb',trip:'t',name:'Bebidas',personIds:[]});db.simpleFinanceTab='mercado';render()`);await click('[data-add-consumption-group]');
 assert.equal(d.querySelectorAll('[data-edit-consumption-group]').length,1);assert(!d.querySelector('#modal-root').textContent.includes('Gasto direcionado'));
 await click('[data-edit-consumption-group]');assert.equal(d.querySelector('#consumptionGroupName').value,'Bebidas');

 // Crédito de uma pessoa não abate o que falta das outras.
 run(`closeModal();db.expenses=[];db.shoppingItems=[];trip().contributionPlan={mode:'fund_first',monthlyCents:10000,months:['2027-01']};db.payments=[{id:'p',trip:'t',date:'2026-12-01',amountCents:15000,allocations:[{participantId:'ana',amountCents:15000}]}];db.contributionViewByTrip.t='evolution';db.simplePage='contribuicoes';render()`);
 const missing=[...d.querySelectorAll('.contribution-summary .metric-card')].find(card=>card.textContent.includes('Falta arrecadar'));assert.match(missing.textContent,/100,00/);
 assert.deepEqual(errors,[]);await new Promise(r=>setTimeout(r,1000));dom.window.close();console.log('PASS expenses show who they are for, can be redirected and deleted, and market totals ask first');
})().catch(e=>{console.error(e);dom.window.close();process.exitCode=1});
