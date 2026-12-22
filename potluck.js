'use strict';
// Choices live on the server; snapshot imports never overwrite them.
let potluckState=null,potluckKey='',potluckLoading=null;
function potluckContext(){return `${juntoOnline.user?.id||''}:${purchaseTripId()}`}
const potluckCategories=['Pratos principais','Acompanhamentos','Sobremesas','Bebidas','Outros'];
function potluckPolicyFields(mode='off',extras=true){return `<label class="field"><span>Como organizar o que cada um leva?</span><select name="potluckMode"><option value="off" ${mode==='off'?'selected':''}>Compras e rateio · padrão atual</option><option value="potluck" ${mode==='potluck'?'selected':''}>Cada um leva · pratos, bebidas e outros itens</option><option value="mixed" ${mode==='mixed'?'selected':''}>Misto · cada um leva e há gastos comuns</option></select></label><label class="check"><input type="checkbox" name="potluckAllowExtras" ${extras?'checked':''}> Permitir que participantes adicionem algo fora da lista</label><p class="help">Desmarque para aceitar somente itens cadastrados pelo administrador. Sem lista, deixe marcado para cada pessoa escolher o que levar. As contribuições em itens não geram créditos financeiros.</p>`}
const potluckCreationDetails=creationDetails;
creationDetails=function(){const html=potluckCreationDetails();return quickMeta.type==='event'?html+`<section class="card"><h3>O que cada um leva</h3>${potluckPolicyFields(creationExtras().potluckMode||'off',creationExtras().potluckAllowExtras!==false)}</section>`:html};
const potluckSyncMeta=quickSyncMeta;
quickSyncMeta=function(){potluckSyncMeta();const form=document.querySelector('#quick-trip');if(form?.elements.potluckMode){creationExtras().potluckMode=form.elements.potluckMode.value;creationExtras().potluckAllowExtras=form.elements.potluckAllowExtras.checked}};
const potluckApplySettings=applyCreationSettings;
applyCreationSettings=function(state,id){potluckApplySettings(state,id);const item=state.trips.find(t=>t.id===id);if(item?.eventType==='event'){item.potluckMode=creationExtras().potluckMode||'off';item.potluckAllowExtras=creationExtras().potluckAllowExtras!==false}};
async function loadPotluck(force=false){
 const key=potluckContext();if(!juntoOnline.user||!purchaseTripId())return null;
 if(!force&&potluckKey===key&&potluckState)return potluckState;
 if(potluckLoading?.key===key)return potluckLoading.promise;
 const promise=(async()=>{const {data,error}=await juntoOnline.client.rpc('get_event_potluck',{target_trip:purchaseTripId()});if(error)throw error;if(key!==potluckContext())return null;potluckKey=key;potluckState=data;return data})();
 potluckLoading={key,promise};try{return await promise}finally{if(potluckLoading?.promise===promise)potluckLoading=null}
}
function potluckClaimFields(claim={}){const companions=(potluckState?.companions?.items||[]).filter(c=>c.own||potluckState.organizer);return `<label class="field"><span>Quem vai levar?</span><select name="companion_id"><option value="">Eu / meu casal ou família</option>${companions.map(c=>`<option value="${esc(c.id)}" ${claim.companion_id===c.id?'selected':''}>${esc(c.name)} · acompanhante de ${esc(c.responsible_name)}</option>`).join('')}</select></label><p class="help">Ao selecionar um acompanhante, o prato fica no nome dele e você gerencia a escolha.</p><div class="form-grid">${field('quantity','Quantidade que vou levar','number',claim.quantity||1,'required min="0.01" max="10000" step="0.01"')}<label class="field"><span>Responsabilidade</span><select name="scope"><option value="person" ${claim.scope!=='family'?'selected':''}>Por mim</option><option value="family" ${claim.scope==='family'?'selected':''}>Pelo casal / família</option></select></label></div>${field('label','Nome do casal ou família (opcional)','text',claim.label||'','maxlength="100" placeholder="Ex.: Ricardo e família"')}`}
// Categorias: na ordem definida pelo organizador (ou as padrão), depois as que só existem nos itens; "Outros" por último.
function potluckCategoryOf(item){return String(item?.category||'Outros').trim()||'Outros'}
function potluckCategoryBase(){const saved=potluckState?.categories;return Array.isArray(saved)?saved:potluckCategories.filter(c=>c!=='Outros')}
function potluckCategoryOrder(items,includeEmpty=false){
  const base=potluckCategoryBase(),custom=[...new Set(items.map(potluckCategoryOf))].filter(c=>c!=='Outros'&&!base.includes(c)).sort((a,b)=>a.localeCompare(b,'pt-BR'));
  return [...base,...custom,'Outros'].filter(c=>includeEmpty||items.some(i=>potluckCategoryOf(i)===c));
}
function potluckRemaining(item){return Math.max(0,Number(item.quantity)-(item.claims||[]).reduce((sum,c)=>sum+Number(c.quantity),0))}
function potluckFilterKey(){return 'junto_potluck_tab:'+purchaseTripId()}
// Filtros da lista, na mesma linha: categorias à esquerda e pessoas à direita, ambos começando em "Todos".
// Categoria: all | pending | <categoria>. Pessoa: all | mine | person:<nome em minúsculas>.
function potluckPeople(items){
  const people=new Map();
  items.forEach(i=>(i.claims||[]).forEach(c=>{const label=String(c.label||'').trim();if(!label)return;const key=label.toLowerCase(),entry=people.get(key)||{key,label,items:[]};entry.items.push({item:i,claim:c});people.set(key,entry)}));
  return [...people.values()].sort((a,b)=>a.label.localeCompare(b.label,'pt-BR'));
}
function potluckMine(items){return items.flatMap(i=>(i.claims||[]).filter(c=>c.own).map(c=>({item:i,claim:c})))}
function potluckWhoKey(){return 'junto_potluck_who:'+purchaseTripId()}
// Filtros valem enquanto a página está aberta; ao abrir de novo, voltam para "Categorias" e "Pessoas".
const potluckFilters=new Map();
function potluckFilter(items){
  const value=potluckFilters.get(potluckFilterKey())||'all';
  return value==='all'||value==='pending'||items.some(i=>potluckCategoryOf(i)===value)?value:'all';
}
function potluckWho(items){
  const value=potluckFilters.get(potluckWhoKey())||'all';
  if(value==='mine')return potluckMine(items).length?value:'all';
  return value.startsWith('person:')&&potluckPeople(items).some(p=>'person:'+p.key===value)?value:'all';
}
function potluckWhoEntries(items,who){return who==='mine'?potluckMine(items):potluckPeople(items).find(p=>'person:'+p.key===who)?.items||[]}
function potluckTabsMarkup(items){
  const current=potluckFilter(items),who=potluckWho(items),pending=items.filter(i=>potluckRemaining(i)>0).length,people=potluckPeople(items),mine=potluckMine(items);
  const option=(attr,selected,value,label,count)=>`<button type="button" class="potluck-tab ${selected===value?'active':''}" aria-pressed="${selected===value}" data-${attr}="${esc(value)}">${esc(label)} <span class="potluck-tab-count">${count}</span></button>`;
  const catLabel=current==='all'?'Categorias':current==='pending'?'Falta alguém':current;
  const whoLabel=who==='all'?'Pessoas':who==='mine'?'Minha seleção':people.find(p=>'person:'+p.key===who)?.label||'Pessoas';
  const button=(kind,label,active,aria)=>`<span class="potluck-filter-pick"><button type="button" class="potluck-filter-toggle ${kind} ${active?'active':''}" data-potluck-filter-open="${kind}" aria-expanded="false" aria-label="${aria}: ${esc(label)}"><b>${esc(label)}</b> <span aria-hidden="true">▾</span></button>${active?`<button type="button" class="potluck-filter-clear" data-potluck-${kind==='cat'?'tab':'who'}="all" aria-label="Voltar para todos">✕</button>`:''}</span>`;
  return `<div class="potluck-tabs" data-potluck-filter>
    <div class="potluck-filter-row">${button('cat',catLabel,current!=='all','Categorias')}${people.length||mine.length?button('who',whoLabel,who!=='all','Pessoas'):''}</div>
    <div class="potluck-filter-menu" data-potluck-filter-menu="cat" hidden>${option('potluck-tab',current,'all','Todas as categorias',items.length)}${pending?option('potluck-tab',current,'pending','Falta alguém',pending):''}${potluckCategoryOrder(items).map(c=>option('potluck-tab',current,c,c,items.filter(i=>potluckCategoryOf(i)===c).length)).join('')}</div>
    <div class="potluck-filter-menu right who" data-potluck-filter-menu="who" hidden>${option('potluck-who',who,'all','Todas as pessoas',people.length)}${mine.length?option('potluck-who',who,'mine','Minha seleção',mine.length):''}${people.map(p=>option('potluck-who',who,'person:'+p.key,p.label,p.items.length)).join('')}</div>
  </div>`;
}
function potluckListMarkup(items,data){
  const current=potluckFilter(items),who=potluckWho(items),entries=who==='all'?[]:potluckWhoEntries(items,who);
  const owned=new Set(entries.map(e=>e.item));
  const visible=items.filter(i=>(who==='all'||owned.has(i))&&(current==='all'||(current==='pending'?potluckRemaining(i)>0:potluckCategoryOf(i)===current)));
  const name=who==='mine'?'':potluckPeople(items).find(p=>'person:'+p.key===who)?.label;
  const summary=who==='all'?'':`<section class="potluck-person-summary"><h3>${who==='mine'?'O que você vai levar':`O que ${esc(name)} vai levar`}</h3><ul>${entries.map(({item,claim})=>`<li><b>${esc(item.name)}</b> · ${Number(claim.quantity).toLocaleString('pt-BR')} ${esc(item.unit)}${claim.delivered?' · entregue':''}</li>`).join('')}</ul></section>`;
  if(!visible.length)return summary+'<p class="help">Nada por aqui com esses filtros.</p>';
  if(current!=='all'&&current!=='pending')return summary+visible.map(i=>potluckCard(i,data)).join('');
  return summary+potluckCategoryOrder(visible).map(c=>`<h3 class="potluck-group-title">${esc(c)}</h3>${visible.filter(i=>potluckCategoryOf(i)===c).map(i=>potluckCard(i,data)).join('')}`).join('');
}
function potluckCategoryField(selected){
  const known=potluckCategoryOrder(potluckState?.items||[],true);
  const value=selected||known[0];
  return `<label class="field"><span>Categoria</span><select name="category" data-potluck-category>${known.map(c=>`<option value="${esc(c)}" ${c===value?'selected':''}>${esc(c)}</option>`).join('')}<option value="" data-potluck-new-category>Outra categoria…</option></select></label><label class="field" data-potluck-new-category-field hidden><span>Nome da nova categoria</span><input name="category_new" maxlength="40" placeholder="Ex.: Salgados, Descartáveis"></label>`;
}
function potluckChooseForm(item){
  const own=item.claims.find(c=>c.own),remaining=potluckRemaining(item),amount=own?Number(own.quantity):remaining||1;
  const companions=(potluckState?.companions?.items||[]).filter(c=>c.own||potluckState.organizer);
  potluckForm(`Vou levar: ${item.name}`,`<input type="hidden" name="item_id" value="${esc(item.id)}"><p class="potluck-choose-summary">${remaining>0?`Ainda faltam <b>${remaining.toLocaleString('pt-BR')} ${esc(item.unit)}</b>.`:'A quantidade pedida já está combinada.'}${item.note?` <span>${esc(item.note)}</span>`:''}</p>${field('quantity',`Quanto você vai levar? (em ${item.unit})`,'number',amount,'required min="0.01" max="10000" step="0.01" inputmode="decimal"')}${companions.length?`<label class="field"><span>Quem vai levar?</span><select name="companion_id"><option value="">Eu / minha família</option>${companions.map(c=>`<option value="${esc(c.id)}" ${own?.companion_id===c.id?'selected':''}>${esc(c.name)} · acompanhante de ${esc(c.responsible_name)}</option>`).join('')}</select></label>`:''}<details class="potluck-more"><summary>Levar em nome do casal ou da família</summary><label class="field"><span>Responsabilidade</span><select name="scope"><option value="person" ${own?.scope!=='family'?'selected':''}>Só eu</option><option value="family" ${own?.scope==='family'?'selected':''}>Casal / família</option></select></label>${field('label','Nome do casal ou da família (opcional)','text',own?.label||'','maxlength="100" placeholder="Ex.: Ricardo e família"')}</details>`,'claim','Confirmar');
}
// Texto simples para mandar no grupo da família.
function potluckShareText(data,link=''){
  const items=data.items||[],event=(typeof trip==='function'&&trip()?.name)||document.querySelector('.participant-portal-head h1,.participant-portal-head h2')?.textContent?.trim()||'Nosso encontro';
  const lines=[`*${event} — o que cada um leva*`];
  potluckCategoryOrder(items).forEach(c=>{
    lines.push('',`*${c}*`);
    items.filter(i=>potluckCategoryOf(i)===c).forEach(i=>{
      const left=potluckRemaining(i),who=(i.claims||[]).map(cl=>cl.label).filter(Boolean).join(', ');
      lines.push(left>0?`🔸 ${i.name} — falta ${left.toLocaleString('pt-BR')} ${i.unit}${who?` (já: ${who})`:''}`:`✅ ${i.name} — ${who||'combinado'}`);
    });
  });
  if(link)lines.push('','👉 Para escolher o que você vai levar, toque no link (não precisa de senha):',link);
  else lines.push('','Responda aqui o que você vai levar 😊');
  return lines.join('\n');
}

function potluckForm(title,body,action,submitLabel='Salvar'){modal(title,'Cada um leva · escolhas salvas online',`<form id="potluck-form" data-action="${action}" data-context="${esc(potluckContext())}" data-revision="${potluckState.revision}"><div class="stack">${body}<div class="actions"><button class="button secondary" type="button" data-close>Cancelar</button><button class="button primary" type="submit">${esc(submitLabel)}</button></div></div></form>`);syncPotluckRecipient(document.querySelector('#potluck-form'))}
function syncPotluckRecipient(form){if(!form?.elements.companion_id)return;const selected=Boolean(form.elements.companion_id.value);if(form.elements.scope)form.elements.scope.disabled=selected;if(form.elements.label)form.elements.label.disabled=selected}
window.addEventListener('change',event=>{if(event.target.matches('#potluck-form [name=companion_id]'))syncPotluckRecipient(event.target.form)});
function potluckItemForm(item,extra=false){potluckForm(extra?'Vou levar outra coisa':item?'Editar item da lista':'Adicionar item à lista',`<input type="hidden" name="id" value="${esc(item?.id||'')}">${field('name','Prato, bebida ou item','text',item?.name||'','required maxlength="100"')}${potluckCategoryField(item?.category)}${extra?potluckClaimFields():field('quantity','Quantidade necessária','number',item?.quantity||1,'required min="0.01" max="10000" step="0.01"')}${field('unit','Unidade','text',item?.unit||'travessas','required maxlength="40" placeholder="travessas, garrafas de 2 L…"')}${field('note','Porções, preparo ou restrições alimentares','text',item?.note||'','maxlength="500" placeholder="Ex.: serve 8 pessoas; sem leite"')}`,extra?'extra':'item')}
const potluckIcons={
 send:'<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4Z"/>',
 gear:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.51 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.24.6.86 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z"/>',
 refresh:'<path d="M20 7V3l-3 3A8 8 0 1 0 20 16"/><path d="M20 3h-5"/>',
 chevron:'<path d="m6 9 6 6 6-6"/>'
};
function potluckIcon(name){return `<svg class="potluck-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${potluckIcons[name]}</svg>`}
function potluckIconButton(attrs,icon,label,extra=''){return `<button type="button" class="potluck-icon-btn ${extra}" ${attrs} aria-label="${label}" title="${label}">${potluckIcon(icon)}</button>`}
function potluckCard(item,data){
 const claims=item.claims||[],reserved=claims.reduce((sum,c)=>sum+Number(c.quantity),0),remaining=Math.max(0,Number(item.quantity)-reserved),own=claims.find(c=>c.own),progress=Math.min(100,Math.round(reserved/Number(item.quantity)*100)),names=claims.map(c=>c.label).filter(Boolean),who=names.length?claims.map(c=>`${c.label} · ${Number(c.quantity).toLocaleString('pt-BR')} ${item.unit}`).join(' / '):'Ninguém escolheu ainda';
 return `<details class="potluck-item ${remaining===0?'potluck-covered':''}" data-potluck-item="${esc(item.id)}"><summary class="potluck-row"><span class="potluck-row-name"><strong>${esc(item.name)}</strong><small>${Number(item.quantity).toLocaleString('pt-BR')} ${esc(item.unit)} · ${esc(item.category)}${own?' · Você vai levar':''}</small></span><span class="potluck-row-who">${esc(who)}</span><span class="potluck-status ${remaining>0?'pending':'complete'}"><span aria-hidden="true">${remaining>0?'◷':'✓'}</span><span>${remaining>0?`Falta: ${remaining.toLocaleString('pt-BR')} ${esc(item.unit)}`:'Combinado'}</span></span>${data.can_choose&&(data.allow_extras||item.from_list)&&remaining>0&&!own?`<button type="button" class="button primary potluck-quick-claim" data-potluck-choose="${esc(item.id)}" aria-label="Eu levo ${esc(item.name)}">Eu levo</button>`:''}<span class="potluck-row-arrow" aria-hidden="true">⌄</span></summary><div class="potluck-item-details"><div class="potluck-quantity-summary"><span><strong>${reserved.toLocaleString('pt-BR')}</strong> de ${Number(item.quantity).toLocaleString('pt-BR')} ${esc(item.unit)} combinadas</span><b>${progress}%</b></div><div class="potluck-progress" role="progressbar" aria-label="Quantidade combinada de ${esc(item.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}"><span style="width:${progress}%"></span></div>${item.note?`<p class="potluck-item-note">${esc(item.note)}</p>`:''}<ul class="potluck-claims">${claims.map(c=>`<li><div><strong>${esc(c.label)}</strong><small>${c.via==='organizer'?'Anotado pelo organizador':c.via_link?'Escolhido pelo link do WhatsApp':esc(c.responsible_name||'')} · ${c.scope==='family'?'Pelo casal / família':'Individual'} · ${Number(c.quantity)} ${esc(item.unit)} · ${c.delivered?'Entregue':'Combinou de levar'}${c.own?' · Você':''}</small></div>${c.own||data.organizer?`<div class="record-actions">${data.organizer&&(c.via==='link'||c.via==='organizer')&&!c.participant_ref?`<button type="button" class="button primary small" data-potluck-include="${esc(c.label)}">Incluir no evento</button>`:''}${data.organizer&&(c.via==='link'||c.via==='organizer')&&c.participant_ref&&(db.people||[]).find(person=>person.id===c.participant_ref)?.joinedByLink?`<button type="button" class="button secondary small" data-potluck-include="${esc(c.label)}" data-potluck-auto-ref="${esc(c.participant_ref)}">Vincular cadastro</button>`:''}${data.organizer&&(c.via==='link'||c.via==='organizer')?`<button type="button" class="button secondary small" data-potluck-guest-link="${esc(c.label)}">Link pessoal</button>`:''}<button type="button" class="button secondary small" data-potluck-deliver="${esc(c.id)}" data-value="${!c.delivered}">${c.delivered?'Desfazer entrega':'Marcar entregue'}</button><button type="button" class="button ghost small" data-potluck-unclaim="${esc(c.id)}">${c.own?'Desistir':'Retirar responsabilidade'}</button></div>`:''}</li>`).join('')||'<li>Ninguém escolheu ainda.</li>'}</ul><div class="record-actions">${data.can_choose&&(data.allow_extras||item.from_list)&&(remaining>0||own)?`<button type="button" class="button primary small" data-potluck-choose="${esc(item.id)}">${own?'Alterar o que vou levar':'Vou levar'}</button>`:''}${data.organizer&&remaining>0?`<button type="button" class="button secondary small" data-potluck-assign="${esc(item.id)}">Anotar para alguém</button>`:''}${data.organizer?`<button type="button" class="button secondary small" data-potluck-edit="${esc(item.id)}">Editar item</button>${!claims.length?`<button type="button" class="button ghost small" data-potluck-delete="${esc(item.id)}">Excluir</button>`:''}`:''}</div></div></details>`
}
function positionPotluck(section,guest){
 const host=guest?document.querySelector('.participant-portal'):document.querySelector('#app');if(!host)return;
 const header=guest?host.querySelector('.participant-portal-head'):host.querySelector('.planning-hero,.page-head');
 if(header&&header.parentElement===host){if(header.nextElementSibling!==section)header.after(section)}else if(host.firstElementChild!==section)host.prepend(section);
}
async function decoratePotluck(force=false){
 const guest=Boolean(juntoOnline.participantTripId),app=document.querySelector('#app');
 if(!app||!juntoOnline.user||!purchaseTripId()||(!guest&&!['inicio','visao','visao-geral','viagem','pessoas','financeiro'].includes(db.simplePage)))return;
 const key=potluckContext();let section=app.querySelector('#event-potluck');if(!section){app.insertAdjacentHTML('beforeend','<section class="card potluck-panel" id="event-potluck"><p>Consultando o que cada um leva…</p></section>');section=app.querySelector('#event-potluck')}
 try{const data=await loadPotluck(force);if(!data||!section.isConnected||key!==potluckContext())return;
 document.body.classList.toggle('potluck-only',data.mode==='potluck');
 if(guest&&!document.querySelector('[data-guest-section="event-potluck"]')&&data.mode!=='off')eventTabsBar()?.insertAdjacentHTML('beforeend','<button type="button" class="event-tab" data-guest-section="event-potluck">O que vamos levar</button>');
 if(data.mode==='off'){document.querySelectorAll('.event-tabs [data-potluck-open],.event-tabs [data-guest-section="event-potluck"]').forEach(tab=>tab.remove());if(section.parentElement!==app||app.lastElementChild!==section)app.append(section);section.innerHTML=data.organizer?'<div class="section-head"><div><h2>Cada um leva</h2><p>Organize pratos, bebidas e itens por pessoa ou família.</p></div><button class="button secondary" type="button" data-potluck-settings>Ativar / configurar</button></div>':'';section.hidden=!data.organizer;return}
 section.hidden=false;positionPotluck(section,guest);if(!guest&&data.organizer&&!document.querySelector('.event-tabs [data-potluck-open]'))eventTabsBar()?.querySelector('[data-simple-page="pessoas"]')?.insertAdjacentHTML('afterend','<button type="button" class="event-tab" data-potluck-open>Cada um leva</button>');const items=data.items||[],mine=items.filter(i=>i.claims.some(c=>c.own));
 const expanded=new Set([...section.querySelectorAll('[data-potluck-item][open]')].map(node=>node.dataset.potluckItem)),mineExpanded=section.querySelector('.potluck-mine')?.open;
 const collapsed=localStorage.getItem('junto_potluck_collapsed:'+purchaseTripId())==='1';
 section.innerHTML=`<div class="section-head"><div><span class="potluck-eyebrow">CADA UM LEVA</span><h2>O que vamos levar</h2><p>${data.allow_extras?'Escolha um item ou acrescente o que você quer levar.':'Escolha entre os itens definidos pelo organizador. Itens fora da lista estão bloqueados.'}</p></div><div class="record-actions potluck-actions">${items.length?potluckIconButton('data-potluck-share','send','Enviar lista no WhatsApp','potluck-icon-send'):''}${data.organizer?potluckIconButton('data-potluck-settings','gear','Configurar a lista'):''}${potluckIconButton('data-potluck-refresh','refresh','Atualizar a lista')}${potluckIconButton(`data-potluck-collapse aria-expanded="${!collapsed}"`,'chevron',collapsed?'Expandir lista':'Minimizar lista','potluck-icon-collapse'+(collapsed?' is-collapsed':''))}${data.organizer?(items.length?'<button type="button" class="button secondary small" data-potluck-assign>Anotar para alguém</button>':'')+'<button type="button" class="button primary small" data-potluck-add>Adicionar à lista</button>':''}${data.can_choose&&data.allow_extras?'<button type="button" class="button secondary small" data-potluck-extra>Vou levar outra coisa</button>':''}</div></div><div data-potluck-body ${collapsed?'hidden':''}>${potluckRequestsMarkup(data)}<details class="potluck-mine" ${mine.length?'open':''}><summary>${mine.length?`Você vai levar ${mine.length} ${mine.length===1?'item':'itens'}`:'Você ainda não escolheu o que levar'}</summary>${mine.length?mine.map(i=>{const c=i.claims.find(c=>c.own);return `<p><b>${esc(i.name)}</b> · ${Number(c.quantity)} ${esc(i.unit)} · ${esc(c.label)} · ${c.delivered?'Entregue':'Combinado'}</p>`}).join(''):'<p>Você ainda não escolheu o que levar.</p>'}</details>${!data.can_choose?'<p class="notice info">Vincule seu cadastro a um participante para escolher o que levar.</p>':''}${items.length?`${potluckTabsMarkup(items)}<div class="potluck-grid" data-potluck-list>${potluckListMarkup(items,data)}</div>`:`<div class="potluck-grid"><p class="help">${data.allow_extras?'A lista está aberta. Seja a primeira pessoa a informar o que vai levar.':'O organizador ainda não adicionou itens à lista.'}</p></div>`}<p class="help">Quem escolhe pelo link já entra no evento e no rateio. Pratos e itens levados não geram pagamentos, reembolsos ou créditos.</p></div>`;
 section.querySelectorAll('[data-potluck-item]').forEach(node=>node.open=expanded.has(node.dataset.potluckItem));if(mineExpanded)section.querySelector('.potluck-mine').open=true;
 }catch(error){if(section.isConnected&&key===potluckContext())section.innerHTML='<p class="notice warn">Não foi possível consultar a lista online.</p><button type="button" class="button secondary" data-potluck-refresh>Tentar novamente</button>'}
}
function potluckFailure(error){const messages={'list changed':'A lista mudou em outro aparelho. Confira a versão atual e tente novamente.','only listed items':'Este evento só permite itens da lista do administrador.','not enough remaining':'Outra pessoa já escolheu essa quantidade. Confira o que ainda falta.','quantity below reserved':'A quantidade não pode ser menor que o que as pessoas já combinaram de levar.','remove reservations first':'Retire as responsabilidades antes de excluir o item.','access denied':'Seu acesso não permite essa alteração.','list disabled':'A lista foi desativada pelo organizador.'};toast(messages[error?.message]||'Não foi possível salvar. Confira os dados e sua conexão.','error')}
async function changePotluck(action,body,revision=potluckState?.revision){const key=potluckContext(),{data,error}=await juntoOnline.client.rpc('change_event_potluck',{target_trip:purchaseTripId(),action,body,expected_revision:revision});if(key!==potluckContext())return false;if(error){potluckFailure(error);await decoratePotluck(true);return false}potluckState=data;potluckKey=key;return true}
const potluckRender=render;render=function(...args){document.body.classList.remove('potluck-only');potluckRender(...args);void decoratePotluck()};
const potluckShowParticipant=showParticipantTrip;showParticipantTrip=async function(...args){document.body.classList.remove('potluck-only');const result=await potluckShowParticipant(...args);if(result)void decoratePotluck(true);return result};
window.addEventListener('click',event=>{
 const toggle=event.target.closest('[data-potluck-collapse]');if(!toggle)return;
 event.preventDefault();event.stopImmediatePropagation();
 const body=toggle.closest('#event-potluck')?.querySelector('[data-potluck-body]');if(!body)return;
 body.hidden=!body.hidden;
 localStorage.setItem('junto_potluck_collapsed:'+purchaseTripId(),body.hidden?'1':'0');
 const label=body.hidden?'Expandir lista':'Minimizar lista';
 toggle.setAttribute('aria-label',label);toggle.title=label;
 toggle.classList.toggle('is-collapsed',body.hidden);
 toggle.setAttribute('aria-expanded',String(!body.hidden));
},true);
window.addEventListener('click',async event=>{const button=event.target.closest('[data-potluck-open],[data-potluck-settings],[data-potluck-refresh],[data-potluck-add],[data-potluck-extra],[data-potluck-edit],[data-potluck-choose],[data-potluck-unclaim],[data-potluck-deliver],[data-potluck-delete]');if(!button)return;event.preventDefault();event.stopImmediatePropagation();if(button.hasAttribute('data-potluck-open')){closeMenu();if(!document.querySelector('#event-potluck')&&!juntoOnline.participantTripId){db.simplePage='inicio';db.legacyPage='';saveLocal();render()}const startedAt=Date.now(),scroll=()=>{const section=document.querySelector('#event-potluck');if(section&&!section.querySelector(':scope > p:only-child'))section.scrollIntoView({behavior:'smooth',block:'start'});else if(Date.now()-startedAt<4000)setTimeout(scroll,120)};scroll();return}if(button.hasAttribute('data-potluck-refresh'))return void decoratePotluck(true);if(!potluckState||potluckKey!==potluckContext())return;
 if(button.hasAttribute('data-potluck-settings'))return potluckForm('Configurar o que cada um leva',potluckPolicyFields(potluckState.mode,potluckState.allow_extras)+'<div class="potluck-link-settings"><b>Link da lista no WhatsApp</b><p class="help">Quem recebe o link escolhe o que vai levar sem senha. Se o link foi parar onde não devia, gere outro: o anterior para de funcionar.</p><button type="button" class="button secondary small" data-potluck-renew-link>Gerar novo link</button></div><div class="potluck-link-settings"><b>Categorias da lista</b><p class="help">Crie, renomeie e mude a ordem das abas (Sobremesas, Bebidas…).</p><button type="button" class="button secondary small" data-potluck-categories>Editar categorias</button></div>','settings');
 if(button.hasAttribute('data-potluck-add'))return potluckItemForm(null);
 if(button.hasAttribute('data-potluck-extra'))return potluckItemForm(null,true);
 const item=potluckState.items.find(i=>i.id===(button.dataset.potluckEdit||button.dataset.potluckChoose));
 if(button.hasAttribute('data-potluck-edit'))return potluckItemForm(item);
 if(button.hasAttribute('data-potluck-choose'))return potluckChooseForm(item);
 const action=button.hasAttribute('data-potluck-unclaim')?'unclaim':button.hasAttribute('data-potluck-delete')?'delete':'delivered',id=button.dataset.potluckUnclaim||button.dataset.potluckDelete||button.dataset.potluckDeliver;
 if(action!=='delivered'&&!await askConfirm(action==='delete'?'O item e as responsabilidades ligadas a ele saem da lista.':'A quantidade fica disponível de novo para outra pessoa.',action==='delete'?{title:'Excluir item da lista?',confirmLabel:'Excluir item',danger:true}:{title:'Retirar responsabilidade?',confirmLabel:'Retirar',danger:true}))return;
 button.disabled=true;try{if(await changePotluck(action,{id,delivered:button.dataset.value==='true'}))await decoratePotluck()}catch(error){potluckFailure(error)}finally{if(button.isConnected)button.disabled=false}
},true);
window.addEventListener('submit',async event=>{if(event.target.getAttribute('id')!=='potluck-form')return;event.preventDefault();event.stopImmediatePropagation();const form=event.target;if(form.dataset.context!==potluckContext())return;const body=Object.fromEntries(new FormData(form));if(form.dataset.action==='settings'){body.mode=body.potluckMode;body.allow_extras=form.elements.potluckAllowExtras.checked}const button=event.submitter;if(button)button.disabled=true;try{if(await changePotluck(form.dataset.action,body,Number(form.dataset.revision))){closeModal();await decoratePotluck();toast('Salvo online.')}}catch(error){potluckFailure(error)}finally{if(button?.isConnected)button.disabled=false}},true);
window.addEventListener('focus',()=>{if(document.querySelector('#event-potluck'))void decoratePotluck(true)});

// Link público da lista (página /lista). Sem a migration no banco, devolve '' e o texto segue sem link.
async function potluckShareLink(renew=false){
  try{const {data,error}=await juntoOnline.client.rpc('get_potluck_share_link',{target_trip:purchaseTripId(),renew});if(error||!/^[a-f0-9]{64}$/.test(data||''))return '';return `${location.origin}/lista?t=${data}`}
  catch{return ''}
}

// Abas da lista, categoria nova e envio da lista.
window.addEventListener('click',async event=>{
  const tab=event.target.closest('[data-potluck-tab],[data-potluck-who]');
  if(tab){
    event.preventDefault();
    const isWho=tab.hasAttribute('data-potluck-who');
    potluckFilters.set(isWho?potluckWhoKey():potluckFilterKey(),isWho?tab.dataset.potluckWho:tab.dataset.potluckTab);
    const section=document.querySelector('#event-potluck'),items=potluckState?.items||[];if(!section||!potluckState)return;
    const open=new Set([...section.querySelectorAll('[data-potluck-item][open]')].map(node=>node.dataset.potluckItem));
    section.querySelector('.potluck-tabs').outerHTML=potluckTabsMarkup(items);
    section.querySelector('[data-potluck-list]').innerHTML=potluckListMarkup(items,potluckState);
    section.querySelectorAll('[data-potluck-item]').forEach(node=>node.open=open.has(node.dataset.potluckItem));
    section.querySelector(`[data-potluck-filter-open="${isWho?'who':'cat'}"]`)?.focus();
    return;
  }
  const toggle=event.target.closest('[data-potluck-filter-open]');
  if(toggle){
    event.preventDefault();const root=toggle.closest('[data-potluck-filter]'),kind=toggle.dataset.potluckFilterOpen;
    root.querySelectorAll('[data-potluck-filter-menu]').forEach(menu=>{const show=menu.dataset.potluckFilterMenu===kind&&menu.hidden;menu.hidden=!show});
    root.querySelectorAll('[data-potluck-filter-open]').forEach(b=>b.setAttribute('aria-expanded',String(!root.querySelector(`[data-potluck-filter-menu="${b.dataset.potluckFilterOpen}"]`).hidden)));
    root.querySelector(`[data-potluck-filter-menu="${kind}"]:not([hidden]) .active`)?.focus();
    return}
  if(event.target.closest('[data-potluck-share]')){
    event.preventDefault();if(!potluckState)return;
    const touch=navigator.share&&matchMedia('(pointer:coarse)').matches;
    // No PC, abrir a janela já no clique: depois do await o navegador bloqueia o popup.
    const popup=touch?null:window.open('about:blank','_blank');
    const text=potluckShareText(potluckState,potluckState.organizer?await potluckShareLink():'');
    if(touch){try{await navigator.share({text});return}catch(error){if(error?.name==='AbortError')return}}
    const url='https://wa.me/?text='+encodeURIComponent(text);
    if(popup&&!popup.closed)popup.location.href=url;
    else if(!window.open(url,'_blank','noopener'))toast('O navegador bloqueou a janela do WhatsApp. Permita popups para o Juntô e tente de novo.','error');
  }
},true);
window.addEventListener('change',event=>{
  const select=event.target.closest('#potluck-form [data-potluck-category]');if(!select)return;
  const isNew=select.selectedOptions[0]?.hasAttribute('data-potluck-new-category'),wrap=select.form.querySelector('[data-potluck-new-category-field]'),input=wrap?.querySelector('input');
  if(!wrap)return;wrap.hidden=!isNew;input.required=isNew;if(isNew)input.focus();
});
window.addEventListener('input',event=>{
  const input=event.target.closest('#potluck-form [name=category_new]');if(!input)return;
  const option=input.form.querySelector('[data-potluck-new-category]');if(option)option.value=input.value.trim();
});

window.addEventListener('click',async event=>{
  const button=event.target.closest('[data-potluck-renew-link]');if(!button)return;
  event.preventDefault();event.stopImmediatePropagation();
  if(!await askConfirm('Quem tem o link atual não vai mais conseguir abrir a lista. Depois envie o novo link no grupo.',{title:'Gerar novo link?',confirmLabel:'Gerar novo link',danger:true}))return;
  button.disabled=true;const link=await potluckShareLink(true);if(button.isConnected)button.disabled=false;
  toast(link?'Novo link gerado. Use “Enviar lista no WhatsApp” para mandar no grupo.':'Não foi possível gerar o link agora.',link?'':'error');
},true);

// Organizador: anotar o que alguém vai levar (combinado fora do app) e incluir no evento quem escolheu só com o nome.
function potluckMissingFeature(error,migration='20261203120000'){
  if(error?.code==='PGRST202'||/could not find the function|does not exist/i.test(error?.message||'')){toast(`Este recurso precisa da atualização do banco de dados (migration ${migration}). Peça para aplicá-la no Supabase.`,'error');return true}
  return false;
}
function potluckFold(value){return String(value||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().trim()}
function potluckAssignForm(itemId=''){
  const items=(potluckState?.items||[]).filter(item=>potluckRemaining(item)>0||item.id===itemId);
  const everyone=people().slice().sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
  const rows=potluckCategoryOrder(items).map(c=>`<h4 class="potluck-group-title">${esc(c)}</h4>${items.filter(i=>potluckCategoryOf(i)===c).map(item=>{const left=potluckRemaining(item);return `<label class="potluck-assign-row"><input type="checkbox" name="item" value="${esc(item.id)}" ${item.id===itemId?'checked':''}><span><b>${esc(item.name)}</b><small>Falta ${left.toLocaleString('pt-BR')} ${esc(item.unit)}</small></span><input type="number" name="qty_${esc(item.id)}" value="${left||1}" min="0.01" max="${left||item.quantity}" step="0.01" inputmode="decimal" aria-label="Quantidade de ${esc(item.name)}"></label>`}).join('')}`).join('');
  modal('Anotar para alguém','Para quem combinou com você fora do app (ex.: no WhatsApp).',`<form id="potluck-assign-form"><div class="stack"><label class="field"><span>Quem vai levar?</span><select name="person_ref" required><option value="">Selecione</option>${everyone.map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}<option value="__other__">Outra pessoa (escrever o nome)</option></select></label><label class="field" data-potluck-other-name hidden><span>Nome</span><input name="person_name" maxlength="100" placeholder="Ex.: Tio Beto"></label><p class="help">Quem ainda não está no evento entra automaticamente, já no rateio. Depois dá para vincular ao cadastro salvo.</p><div class="potluck-assign-list">${rows||'<p class="help">Todos os itens já têm quem leve.</p>'}</div><div class="actions"><button type="button" class="button secondary" data-close>Cancelar</button><button class="button primary">Anotar</button></div></div></form>`);
}
function potluckIncludeForm(label,guestId='',autoRef=''){
  const item=trip(),groupId=item?.groupId,folded=potluckFold(label),inEvent=people().filter(person=>person.id!==autoRef),memberIds=new Set(people().map(p=>p.memberId));
  const sameGroup=(db.members||[]).filter(m=>m.groupId===groupId&&!memberIds.has(m.id)&&m.active!==false);
  const otherGroups=(db.groups||[]).filter(g=>g.id!==groupId).map(g=>({group:g,members:(db.members||[]).filter(m=>m.groupId===g.id&&m.active!==false)})).filter(x=>x.members.length);
  const guess=[...inEvent.map(p=>['person:'+p.id,p.name]),...sameGroup.map(m=>['member:'+m.id,m.name]),...otherGroups.flatMap(x=>x.members.map(m=>['other:'+m.id,m.name]))].find(([,name])=>potluckFold(name)===folded||potluckFold(name).split(/\s+/).includes(folded))?.[0]||'';
  const option=([value,name])=>`<option value="${esc(value)}" ${value===guess?'selected':''}>${esc(name)}</option>`;
  modal(guestId?`Aprovar ${label} no evento`:autoRef?`Vincular ${label} ao cadastro`:`Incluir ${label} no evento`,guestId?'Escolha o cadastro desta pessoa. A conta dela fica ligada a ele e o evento aparece para ela.':autoRef?'Ela já está no evento e no rateio. Escolha o cadastro salvo dela para juntar os dois, sem duplicar.':'A pessoa passa a participar do evento e do rateio.',`<form id="potluck-include-form" data-label="${esc(label)}" data-guest="${esc(guestId)}" data-auto-ref="${esc(autoRef)}"><div class="stack">
   <label class="potluck-include-choice"><input type="radio" name="mode" value="existing" ${guess?'checked':''}> <b>Já está cadastrada</b></label>
   <label class="field"><span>Escolha a pessoa</span><select name="existing"><option value="">Selecione</option>${inEvent.length?`<optgroup label="Já está neste evento">${inEvent.map(p=>option(['person:'+p.id,p.name])).join('')}</optgroup>`:''}${sameGroup.length?`<optgroup label="No grupo deste evento">${sameGroup.map(m=>option(['member:'+m.id,m.name])).join('')}</optgroup>`:''}${otherGroups.map(x=>`<optgroup label="No grupo ${esc(x.group.name)}">${x.members.map(m=>option(['other:'+m.id,m.name])).join('')}</optgroup>`).join('')}</select></label>
   <label class="potluck-include-choice"><input type="radio" name="mode" value="new" ${guess?'':'checked'}> <b>Pessoa nova</b></label>
   <div class="form-grid">${field('newName','Nome','text',label,'maxlength="80"')}<label class="field"><span>Faixa etária</span><select name="newType"><option value="adult">Adulto</option><option value="child">Criança</option></select></label></div>
   <label class="check"><input type="checkbox" name="contributes" checked> Entra no rateio dos gastos</label>
   <p class="help">${guestId?'Você decide aqui se a pessoa entra no rateio dos gastos.':'Para a pessoa acompanhar o evento com a própria conta, envie o “Link pessoal” dela: por ele, ela pede para participar e você aprova.'}</p>
   <div class="actions"><button type="button" class="button secondary" data-close>Cancelar</button><button class="button primary">${guestId?'Aprovar e incluir':autoRef?'Vincular cadastro':'Incluir no evento'}</button></div></div></form>`);
}
window.addEventListener('click',event=>{
  const assign=event.target.closest('[data-potluck-assign]'),include=event.target.closest('[data-potluck-include]');
  if(!assign&&!include)return;
  event.preventDefault();event.stopImmediatePropagation();
  if(!potluckState?.organizer)return;
  if(assign)return potluckAssignForm(assign.dataset.potluckAssign||'');
  potluckIncludeForm(include.dataset.potluckInclude,'',include.dataset.potluckAutoRef||'');
},true);
window.addEventListener('change',event=>{
  const select=event.target.closest('#potluck-assign-form [name=person_ref]');if(!select)return;
  const wrap=select.form.querySelector('[data-potluck-other-name]');wrap.hidden=select.value!=='__other__';wrap.querySelector('input').required=!wrap.hidden;if(!wrap.hidden)wrap.querySelector('input').focus();
});
window.addEventListener('submit',async event=>{
  const form=event.target;
  if(form.id==='potluck-assign-form'){
    event.preventDefault();event.stopImmediatePropagation();
    const data=new FormData(form),ref=data.get('person_ref'),other=ref==='__other__';
    const person=other?null:people().find(p=>p.id===ref),name=other?String(data.get('person_name')||'').trim():person?.name;
    if(!name)return toast('Escolha quem vai levar.','error');
    const selections=data.getAll('item').map(id=>({item_id:id,quantity:Number(String(data.get('qty_'+id)||'').replace(',','.'))}));
    if(!selections.length)return toast('Marque pelo menos um item.','error');
    form.querySelector('.primary').disabled=true;
    const {data:result,error}=await juntoOnline.client.rpc('claim_potluck_for_person',{target_trip:purchaseTripId(),person_ref:other?'':ref,person_name:name,selections});
    if(error){form.querySelector('.primary').disabled=false;if(!potluckMissingFeature(error))potluckFailure({message:String(error.message||'').startsWith('not enough remaining')?'not enough remaining':error.message});return}
    potluckState=result;closeModal();toast(`Anotado: ${name} vai levar ${selections.length} ${selections.length===1?'item':'itens'}.`);await decoratePotluck(true);
    return;
  }
  if(form.id!=='potluck-include-form')return;
  event.preventDefault();event.stopImmediatePropagation();
  const data=new FormData(form),label=form.dataset.label,current=trip();if(!current)return;
  let person=null;
  if(data.get('mode')==='existing'){
    const [kind,id]=String(data.get('existing')||'').split(':');if(!id)return toast('Escolha a pessoa cadastrada.','error');
    if(kind==='person')person=people().find(p=>p.id===id);
    else{
      let memberId=id;
      if(kind==='other'){
        // Pessoa de outro grupo seu: entra no grupo deste evento como cópia ligada ao cadastro original.
        const source=db.members.find(m=>m.id===id);if(!source)return;
        const existing=db.members.find(m=>m.groupId===current.groupId&&(m.linkedMemberId===source.id||m.id===source.linkedMemberId));
        if(existing)memberId=existing.id;
        else{const copy={id:uid(),groupId:current.groupId,name:source.name,nickname:source.nickname||'',email:source.email||'',phone:source.phone||'',birthDate:source.birthDate||'',active:true,linkedMemberId:source.id,createdAt:new Date().toISOString()};db.members.push(copy);memberId=copy.id}
      }
      addMembersToTrip([memberId]);person=people().find(p=>p.memberId===memberId);
    }
  }else{
    const name=String(data.get('newName')||'').trim().replace(/\s+/g,' ');if(name.length<2)return toast('Informe o nome da pessoa.','error');
    const member={id:uid(),groupId:current.groupId,name,nickname:'',email:'',phone:'',birthDate:'',active:true,createdAt:new Date().toISOString()};
    db.members.push(member);addMembersToTrip([member.id]);person=people().find(p=>p.memberId===member.id);
    if(person&&data.get('newType')==='child')person.participantType='child';
  }
  if(!person)return toast('Não foi possível incluir a pessoa.','error');
  const autoRef=form.dataset.autoRef;
  if(autoRef&&person.id!==autoRef){
    const auto=(db.people||[]).find(item=>item.id===autoRef&&item.trip===current.id);
    if(auto){auto.removedFromTrip=true;auto.removedAt=new Date().toISOString()}
  }
  if(data.get('mode')!=='existing'||!data.has('contributes'))person.contributes=data.has('contributes');
  if(typeof syncSimplePeoplePlan==='function')syncSimplePeoplePlan();
  form.querySelector('.primary').disabled=true;
  commit(autoRef?`${label} vinculado ao cadastro de ${person.name}.`:`${person.name} agora participa do evento.`);
  const {data:result,error}=await juntoOnline.client.rpc('assign_potluck_name',{target_trip:purchaseTripId(),old_label:label,participant_ref:person.id,new_label:person.name});
  if(error){form.querySelector('.primary').disabled=false;if(!potluckMissingFeature(error))toast('A pessoa foi incluída, mas não foi possível atualizar a lista. Tente “Atualizar”.','error');return}
  potluckState=result;
  if(form.dataset.guest&&!await potluckApproveJoin(form.dataset.guest,person.id)){form.querySelector('.primary').disabled=false;return}
  closeModal();await decoratePotluck(true);
},true);
// Incluir no evento: marcar a opção conforme o campo usado.
window.addEventListener('input',event=>{
  const form=event.target.closest('#potluck-include-form');if(!form)return;
  const mode=event.target.name==='existing'?'existing':['newName','newType'].includes(event.target.name)?'new':'';
  if(mode)form.querySelector(`[name=mode][value=${mode}]`).checked=true;
});
window.addEventListener('change',event=>{
  const form=event.target.closest('#potluck-include-form');if(!form||!['existing','newType'].includes(event.target.name))return;
  form.querySelector(`[name=mode][value=${event.target.name==='existing'?'existing':'new'}]`).checked=true;
});

// Categorias (abas) da lista: criar, renomear, ordenar e remover. "Outros" é fixa e fica por último.
function potluckCategoryRow(name='',count=0){
  return `<li class="potluck-category-row" data-original="${esc(name)}" data-count="${count}"><input name="category" value="${esc(name)}" maxlength="40" required aria-label="Nome da categoria" placeholder="Ex.: Salgados"><small>${count?`${count} ${count===1?'item':'itens'}`:'vazia'}</small><span class="potluck-category-tools"><button type="button" class="button ghost small" data-category-move="-1" aria-label="Subir">↑</button><button type="button" class="button ghost small" data-category-move="1" aria-label="Descer">↓</button><button type="button" class="button ghost small" data-category-remove aria-label="Remover categoria">✕</button></span></li>`;
}
function potluckCategoriesForm(){
  const items=potluckState?.items||[],count=c=>items.filter(i=>potluckCategoryOf(i)===c).length;
  const rows=potluckCategoryOrder(items,true).filter(c=>c!=='Outros').map(c=>potluckCategoryRow(c,count(c))).join('');
  modal('Categorias da lista','As categorias viram as abas da lista, nesta ordem.',`<form id="potluck-categories-form" data-context="${esc(potluckContext())}"><ul class="potluck-category-list">${rows}</ul><button type="button" class="button secondary small" data-category-add>+ Nova categoria</button><p class="help">“Outros” fica sempre no fim. Ao remover uma categoria, os itens dela vão para “Outros”.</p><div class="actions"><button type="button" class="button secondary" data-close>Cancelar</button><button class="button primary">Salvar categorias</button></div></form>`);
}
window.addEventListener('click',event=>{
  if(event.target.closest('[data-potluck-categories]')){event.preventDefault();event.stopImmediatePropagation();if(potluckState?.organizer)potluckCategoriesForm();return}
  const form=event.target.closest('#potluck-categories-form');if(!form)return;
  const list=form.querySelector('.potluck-category-list'),row=event.target.closest('.potluck-category-row');
  if(event.target.closest('[data-category-add]')){event.preventDefault();list.insertAdjacentHTML('beforeend',potluckCategoryRow());list.lastElementChild.querySelector('input').focus();return}
  const move=event.target.closest('[data-category-move]');
  if(move&&row){event.preventDefault();const up=move.dataset.categoryMove==='-1',other=up?row.previousElementSibling:row.nextElementSibling;if(other){up?other.before(row):other.after(row);move.focus()}return}
  if(event.target.closest('[data-category-remove]')&&row){event.preventDefault();row.hidden=true;row.dataset.removed='true';row.querySelector('input').required=false}
},true);
window.addEventListener('submit',async event=>{
  const form=event.target;if(form.id!=='potluck-categories-form')return;
  event.preventDefault();event.stopImmediatePropagation();if(form.dataset.context!==potluckContext())return;
  const rows=[...form.querySelectorAll('.potluck-category-row')],clean=v=>String(v||'').trim().replace(/\s+/g,' ');
  const kept=rows.filter(r=>!r.dataset.removed&&clean(r.querySelector('input').value));
  const categories=kept.map(r=>clean(r.querySelector('input').value)).filter(c=>c.toLowerCase()!=='outros');
  if(new Set(categories.map(c=>c.toLowerCase())).size!==categories.length)return toast('Há duas categorias com o mesmo nome.','error');
  const renames=kept.filter(r=>r.dataset.original&&clean(r.querySelector('input').value)!==r.dataset.original).map(r=>({from:r.dataset.original,to:clean(r.querySelector('input').value)}));
  const moved=rows.filter(r=>(r.dataset.removed||!clean(r.querySelector('input').value)||clean(r.querySelector('input').value).toLowerCase()==='outros')&&Number(r.dataset.count)).reduce((sum,r)=>sum+Number(r.dataset.count),0);
  if(moved&&!await askConfirm(`${moved} ${moved===1?'item vai':'itens vão'} para “Outros”.`,{title:'Remover categoria?',confirmLabel:'Remover'}))return;
  const button=event.submitter;if(button)button.disabled=true;
  try{
    const key=potluckContext(),{data,error}=await juntoOnline.client.rpc('save_potluck_categories',{target_trip:purchaseTripId(),categories,renames});
    if(key!==potluckContext())return;
    if(error){if(potluckMissingFeature(error,'20261204120000'))return;potluckFailure(error);return}
    potluckState=data;potluckKey=key;closeModal();await decoratePotluck();toast('Categorias salvas.');
  }catch(error){potluckFailure(error)}finally{if(button?.isConnected)button.disabled=false}
},true);

// Pedidos para participar (vindos do link pessoal) e link pessoal de quem está na lista só com o nome.
function potluckRequestsMarkup(data){
  const requests=data.organizer?data.join_requests||[]:[];if(!requests.length)return '';
  return `<section class="potluck-requests" aria-label="Pedidos para participar"><h3>Pedidos para participar do evento</h3>${requests.map(r=>`<div class="potluck-request"><p><b>${esc(r.label)}</b> pediu para participar com a conta ${esc(r.requester_name||'')}${r.requester_email?` (${esc(r.requester_email)})`:''}.</p><div class="record-actions"><button type="button" class="button primary small" data-potluck-approve="${esc(r.id)}">Aprovar</button><button type="button" class="button ghost small" data-potluck-reject="${esc(r.id)}">Recusar</button></div></div>`).join('')}</section>`;
}
async function potluckApproveJoin(guestId,personId){
  if(typeof syncTripSnapshotById==='function'&&!await syncTripSnapshotById(db.active)){toast('Não foi possível salvar o evento agora. Tente de novo.','error');return false}
  const {data,error}=await juntoOnline.client.rpc('review_potluck_join',{target_trip:purchaseTripId(),guest_id:guestId,approve:true,local_participant_id:personId});
  if(error){
    const message=error.message||'';
    if(!potluckMissingFeature(error,'20261205120000'))toast(message.includes('account already linked')?'Esta conta já está ligada a outra pessoa do evento.':message.includes('participant already linked')?'Este cadastro já está ligado a outra conta. Escolha outro.':message.includes('request unavailable')?'Este pedido não está mais disponível.':'Não foi possível aprovar agora.','error');
    return false;
  }
  potluckState=data;toast('Pedido aprovado. O evento já aparece para a pessoa.');return true;
}
window.addEventListener('click',async event=>{
  const approve=event.target.closest('[data-potluck-approve]'),reject=event.target.closest('[data-potluck-reject]'),link=event.target.closest('[data-potluck-guest-link]');
  if(!approve&&!reject&&!link)return;
  event.preventDefault();event.stopImmediatePropagation();if(!potluckState?.organizer)return;
  if(approve){
    const request=(potluckState.join_requests||[]).find(r=>r.id===approve.dataset.potluckApprove);if(!request)return;
    // Já incluído antes (ex.: pelo "Incluir no evento"): só liga a conta.
    if(request.participant_ref&&people().some(p=>p.id===request.participant_ref)){approve.disabled=true;if(await potluckApproveJoin(request.id,request.participant_ref))await decoratePotluck(true);else if(approve.isConnected)approve.disabled=false;return}
    return potluckIncludeForm(request.label,request.id);
  }
  if(reject){
    if(!await askConfirm('A pessoa continua na lista com o que escolheu, mas não entra no evento.',{title:'Recusar pedido?',confirmLabel:'Recusar',danger:true}))return;
    const {data,error}=await juntoOnline.client.rpc('review_potluck_join',{target_trip:purchaseTripId(),guest_id:reject.dataset.potluckReject,approve:false,local_participant_id:null});
    if(error){if(!potluckMissingFeature(error,'20261205120000'))toast('Não foi possível recusar agora.','error');return}
    potluckState=data;toast('Pedido recusado.');return void decoratePotluck(true);
  }
  const label=link.dataset.potluckGuestLink;
  if(!await askConfirm(`Se ${label} já tinha um link pessoal, ele para de funcionar e vale só o novo.`,{title:`Gerar link pessoal de ${label}?`,confirmLabel:'Gerar link'}))return;
  const {data,error}=await juntoOnline.client.rpc('potluck_guest_link',{target_trip:purchaseTripId(),person_label:label});
  if(error||!/^[a-f0-9]{64}$/.test(data||'')){if(!error||!potluckMissingFeature(error,'20261205120000'))toast('Não foi possível gerar o link agora.','error');return}
  const url=`${location.origin}/lista?g=${data}`,event_=(typeof trip==='function'&&trip()?.name)||'do evento';
  const text=`${label}, este é o seu link da lista “${event_}”. Por ele você vê ou troca o que vai levar e pode participar do evento no Juntô: ${url}`;
  modal(`Link pessoal de ${label}`,'Envie só para esta pessoa.',`<div class="stack"><label class="field"><span>Link</span><input value="${esc(url)}" readonly id="potluck-guest-url"></label><div class="actions"><a class="button secondary" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">Enviar no WhatsApp</a><button type="button" class="button primary" data-potluck-copy-guest>Copiar link</button></div></div>`);
},true);
window.addEventListener('click',async event=>{
  const button=event.target.closest('[data-potluck-copy-guest]');if(!button)return;
  event.preventDefault();const value=document.getElementById('potluck-guest-url')?.value||'';
  try{await navigator.clipboard.writeText(value);toast('Link copiado.')}catch{document.getElementById('potluck-guest-url')?.select()}
},true);
