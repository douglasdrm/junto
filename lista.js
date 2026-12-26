'use strict';
/* Página pública "O que você vai levar?" (link enviado no WhatsApp). Sem login:
   1) a pessoa vê a lista e toca nos itens (pode escolher vários);
   2) informa o nome — escolhendo entre os participantes do evento ou digitando um nome novo;
   3) confirma. O aparelho lembra o nome e permite desistir das próprias escolhas.
   Depois da primeira escolha a pessoa recebe um link pessoal (?g=): de qualquer celular vê, troca e
   desiste do que vai levar, e pode pedir para participar do evento com a conta do Juntô.
   Usa só as funções *_potluck_by_link e *_potluck_by_guest; não lê nenhum outro dado. */

const listaParams=new URLSearchParams(location.search),listaToken=listaParams.get('t')||'',listaGuestToken=listaParams.get('g')||'';
const listaGuest=/^[a-f0-9]{64}$/.test(listaGuestToken);
const listaStore={
  get(key){try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}},
  set(key,value){try{localStorage.setItem(key,JSON.stringify(value))}catch{}},
  remove(key){try{localStorage.removeItem(key)}catch{}},
};
const lista={data:null,selected:new Map(),step:'items',tab:'all',who:'all',menu:'',busy:false,error:'',done:null};

function listaEsc(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function listaNumber(value){return Number(value).toLocaleString('pt-BR',{maximumFractionDigits:2})}
function listaFold(value){return String(value||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().trim()}

function listaDevice(){
  let key=listaStore.get('junto_lista_device');
  if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)){
    const bytes=new Uint8Array(32);crypto.getRandomValues(bytes);
    key=[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');listaStore.set('junto_lista_device',key);
  }
  return key;
}
function listaPersonKey(){return 'junto_lista_person:'+listaToken.slice(0,16)}
function listaPerson(){const value=listaStore.get(listaPersonKey());return value&&typeof value.name==='string'?value:null}
// Link pessoal guardado neste aparelho (vindo do link do grupo) ou o da própria página (?g=).
function listaGuestKey(){return 'junto_lista_guest:'+listaToken.slice(0,16)}
function listaSavedGuest(){if(listaGuest)return {token:listaGuestToken,name:lista.data?.guest?.name||''};const value=listaStore.get(listaGuestKey());return value&&/^[a-f0-9]{64}$/.test(value.token||'')?value:null}
function listaGuestUrl(token){return `${location.origin}/lista?g=${token}`}
function listaGuestMarkup(){
  const saved=listaSavedGuest();if(!saved)return '';
  const url=listaGuestUrl(saved.token);
  return `<section class="lista-card"><h2>Seu link pessoal</h2><p>Guarde este link: com ele você vê ou troca o que vai levar, de qualquer celular.</p><p><b>Não compartilhe:</b> quem abrir este link entra como você e pode trocar suas escolhas. Para chamar outra pessoa, envie o link do grupo que o organizador compartilhou.</p><button type="button" class="lista-link-button" data-copy-link="${listaEsc(url)}">Copiar meu link pessoal</button></section>`;
}
function listaJoinMarkup(){
  const saved=listaSavedGuest();if(!saved)return '';
  const guest=lista.data?.guest||{};
  if(guest.member||guest.join_status==='approved')return `<section class="lista-card join"><h2>Você participa deste evento</h2><p>Acompanhe tudo pela sua conta do Juntô.</p><a class="lista-secondary" href="/">Abrir o Juntô</a></section>`;
  if(guest.join_status==='requested')return `<section class="lista-card join"><h2>Pedido enviado</h2><p>Assim que o organizador aprovar, o evento aparece na sua conta do Juntô.</p></section>`;
  if(guest.join_status==='rejected')return '';
  return `<section class="lista-card join"><h2>Vai ao evento?</h2><p>Entre com sua conta do Juntô (ou crie uma, é grátis) e peça para participar. O organizador aprova e você acompanha o evento por lá.</p><a class="lista-secondary" href="/?participar=${saved.token}">Participar pelo Juntô</a></section>`;
}

async function listaRpc(name,args){
  const config=window.JUNTO_SUPABASE_CONFIG||{};
  if(!config.url||!config.publishableKey)throw new Error('config');
  const response=await fetch(`${config.url}/rest/v1/rpc/${name}`,{method:'POST',headers:{apikey:config.publishableKey,'Content-Type':'application/json'},body:JSON.stringify(args)});
  const body=await response.json().catch(()=>null);
  if(!response.ok){const error=new Error(body?.message||'request failed');error.status=response.status;throw error}
  return body;
}

async function listaLoad(){
  if(!listaGuest&&!/^[a-f0-9]{64}$/.test(listaToken)){lista.data={status:'invalid'};return listaRender()}
  try{lista.data=listaGuest?await listaRpc('get_potluck_by_guest',{guest_token:listaGuestToken}):await listaRpc('get_potluck_by_link',{raw_token:listaToken,device_key:listaDevice()})}
  catch{lista.data={status:'offline'}}
  // Itens que deixaram de ter vaga saem da seleção.
  for(const [id,quantity] of lista.selected){const item=listaItem(id);if(!item||item.remaining<=0)lista.selected.delete(id);else if(quantity>item.remaining)lista.selected.set(id,item.remaining)}
  listaRender();
}

function listaItem(id){return (lista.data?.items||[]).find(item=>item.id===id)}
function listaCategories(items){
  const preferred=Array.isArray(lista.data?.categories)?lista.data.categories:['Pratos principais','Acompanhamentos','Sobremesas','Bebidas'];
  const all=[...new Set(items.map(item=>item.category||'Outros'))];
  return [...preferred.filter(c=>all.includes(c)),...all.filter(c=>!preferred.includes(c)&&c!=='Outros').sort((a,b)=>a.localeCompare(b,'pt-BR')),...(all.includes('Outros')?['Outros']:[])];
}
function listaDate(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value||''))return '';
  const [y,m,d]=value.split('-').map(Number);
  const text=new Date(y,m-1,d).toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long'});
  return text.charAt(0).toUpperCase()+text.slice(1);
}

function listaMineMarkup(){
  const mine=(lista.data.items||[]).flatMap(item=>item.claims.filter(c=>c.mine).map(c=>({item,claim:c})));
  if(!mine.length)return '';
  return `<section class="lista-mine"><h2>Você vai levar</h2>${mine.map(({item,claim})=>`<div class="lista-mine-row"><span><b>${listaEsc(item.name)}</b> · ${listaNumber(claim.quantity)} ${listaEsc(item.unit)}</span><button type="button" class="lista-link-button" data-unclaim="${listaEsc(claim.id)}">Desistir</button></div>`).join('')}</section>`;
}

function listaPeopleList(items){
  const people=new Map();
  items.forEach(item=>item.claims.forEach(c=>{const label=String(c.label||'').trim();if(!label)return;const key=label.toLowerCase(),entry=people.get(key)||{key,label,items:[]};entry.items.push({item,claim:c});people.set(key,entry)}));
  return [...people.values()].sort((a,b)=>a.label.localeCompare(b.label,'pt-BR'));
}
function listaItemsMarkup(){
  const items=lista.data.items||[],categories=listaCategories(items),people=listaPeopleList(items);
  const mineEntries=items.flatMap(item=>item.claims.filter(c=>c.mine).map(claim=>({item,claim})));
  if(!(lista.tab==='all'||lista.tab==='open'||categories.includes(lista.tab)))lista.tab='all';
  if(!(lista.who==='all'||(lista.who==='mine'&&mineEntries.length)||people.some(p=>'person:'+p.key===lista.who)))lista.who='all';
  const person=people.find(p=>'person:'+p.key===lista.who),entries=lista.who==='mine'?mineEntries:person?.items||[],owned=new Set(entries.map(e=>e.item));
  const visible=items.filter(item=>(lista.who==='all'||owned.has(item))&&(lista.tab==='all'||(lista.tab==='open'?item.remaining>0:(item.category||'Outros')===lista.tab)));
  const open=items.filter(item=>item.remaining>0).length;
  const option=(attr,selected,value,label,count)=>`<button type="button" class="lista-tab ${selected===value?'active':''}" aria-pressed="${selected===value}" data-${attr}="${listaEsc(value)}">${listaEsc(label)} <span>${count}</span></button>`;
  const catLabel=lista.tab==='all'?'Categorias':lista.tab==='open'?'Falta alguém':lista.tab;
  const whoLabel=lista.who==='all'?'Pessoas':lista.who==='mine'?'Minha seleção':person.label;
  const pick=(kind,label,active,aria,attr)=>`<span class="lista-filter-pick"><button type="button" class="lista-filter-toggle ${kind} ${active?'active':''}" data-menu="${kind}" aria-expanded="${lista.menu===kind}" aria-label="${aria}: ${listaEsc(label)}"><b>${listaEsc(label)}</b> <span aria-hidden="true">▾</span></button>${active?`<button type="button" class="lista-filter-clear" data-${attr}="all" aria-label="Voltar para todos">✕</button>`:''}</span>`;
  const filter=`<div class="lista-filter">
    <div class="lista-filter-row">${pick('cat',catLabel,lista.tab!=='all','Categorias','tab')}${people.length?pick('who',whoLabel,lista.who!=='all','Pessoas','who'):''}</div>
    ${lista.menu==='cat'?`<div class="lista-menu">${option('tab',lista.tab,'all','Todas as categorias',items.length)}${open&&open<items.length?option('tab',lista.tab,'open','Falta alguém',open):''}${categories.map(c=>option('tab',lista.tab,c,c,items.filter(item=>(item.category||'Outros')===c).length)).join('')}</div>`:''}
    ${lista.menu==='who'?`<div class="lista-menu right who">${option('who',lista.who,'all','Todas as pessoas',people.length)}${mineEntries.length?option('who',lista.who,'mine','Minha seleção',mineEntries.length):''}${people.map(p=>option('who',lista.who,'person:'+p.key,p.label,p.items.length)).join('')}</div>`:''}
  </div>`;
  const personTab=lista.who!=='all';
  const summary=personTab?`<section class="lista-person-summary"><h2>${lista.who==='mine'?'O que você vai levar':`O que ${listaEsc(person.label)} vai levar`}</h2><ul>${entries.map(({item,claim})=>`<li><b>${listaEsc(item.name)}</b> · ${listaNumber(claim.quantity)} ${listaEsc(item.unit)}</li>`).join('')}</ul></section>`:'';
  const card=item=>{
    const chosen=lista.selected.has(item.id),qty=lista.selected.get(item.id)||0,full=item.remaining<=0,canChoose=item.can_choose&&!full;
    const who=item.claims.map(c=>c.label).filter(Boolean);
    return `<article class="lista-item ${chosen?'chosen':''} ${full?'full':''}">
      <button type="button" class="lista-item-main" data-toggle="${listaEsc(item.id)}" ${canChoose?'':'disabled'} aria-pressed="${chosen}">
        <span class="lista-check" aria-hidden="true">${chosen?'✓':''}</span>
        <span class="lista-item-text"><b>${listaEsc(item.name)}</b>
          <small>${full?`✓ Já tem quem leve${who.length?': '+listaEsc(who.join(', ')):''}`:`Falta: ${listaNumber(item.remaining)} ${listaEsc(item.unit)}${who.length?` · já vão levar: ${listaEsc(who.join(', '))}`:''}`}</small>
          ${item.note?`<small class="lista-note">${listaEsc(item.note)}</small>`:''}
        </span>
      </button>
      ${chosen&&item.remaining>1?`<div class="lista-qty"><span>Quanto você leva?</span><button type="button" data-qty="${listaEsc(item.id)}" data-step="-1" aria-label="Menos">−</button><label class="lista-qty-input"><input type="number" inputmode="decimal" min="1" max="${item.remaining}" step="1" value="${qty}" data-qty-input="${listaEsc(item.id)}" aria-label="Quantidade de ${listaEsc(item.name)}"> ${listaEsc(item.unit)}</label><button type="button" data-qty="${listaEsc(item.id)}" data-step="1" aria-label="Mais">+</button></div>`:''}
    </article>`;
  };
  const groups=summary+(lista.tab==='all'||lista.tab==='open'
    ?listaCategories(visible).map(c=>`<h3 class="lista-group">${listaEsc(c)}</h3>${visible.filter(item=>(item.category||'Outros')===c).map(card).join('')}`).join('')
    :visible.map(card).join(''));
  const count=lista.selected.size;
  return `<h1 class="lista-question">O que você vai levar?</h1><p class="lista-hint">Toque nos itens. Pode escolher mais de um.</p>
    ${filter}
    <div class="lista-items">${groups||'<p class="lista-notice">Nada por aqui.</p>'}</div>
    ${lista.data.allow_extras!==false?'<button type="button" class="lista-secondary lista-extra-button" data-extra>Vou levar outra coisa</button>':''}
    <div class="lista-bar ${count?'show':''}"><button type="button" class="lista-primary" data-next ${count?'':'disabled'}>${count?`${listaGuest?'Confirmar':'Continuar'} · ${count} ${count===1?'item':'itens'}`:'Escolha um item'}</button></div>`;
}

function listaExtraMarkup(){
  const categories=lista.data.categories||[];
  return `<button type="button" class="lista-back" data-back>← Voltar para a lista</button>
    <h1 class="lista-question">O que você vai levar?</h1>
    <p class="lista-hint">Item fora da lista, sem precisar de login.</p>
    <label class="lista-label" for="lista-extra-name">Item</label>
    <input id="lista-extra-name" class="lista-input" maxlength="100" placeholder="Ex.: Pastel">
    <label class="lista-label" for="lista-extra-category">Categoria</label>
    <select id="lista-extra-category" class="lista-input">${categories.map(c=>`<option>${listaEsc(c)}</option>`).join('')}<option>Outros</option></select>
    <label class="lista-label" for="lista-extra-quantity">Quantidade</label>
    <input id="lista-extra-quantity" class="lista-input" type="number" inputmode="decimal" min="0.01" step="any" value="1">
    <label class="lista-label" for="lista-extra-unit">Unidade</label>
    <input id="lista-extra-unit" class="lista-input" maxlength="40" value="travessa" placeholder="travessa, un, garrafas…">
    <button type="button" class="lista-primary" data-extra-next>${listaGuest?'Confirmar':'Continuar'}</button>`;
}

function listaNameMarkup(){
  const person=listaPerson();
  const items=lista.extra?`<li><b>${listaEsc(lista.extra.name)}</b> · ${listaNumber(lista.extra.quantity)} ${listaEsc(lista.extra.unit)}</li>`
    :[...lista.selected].map(([id,q])=>{const item=listaItem(id);return item?`<li><b>${listaEsc(item.name)}</b> · ${listaNumber(q)} ${listaEsc(item.unit)}</li>`:''}).join('');
  return `<button type="button" class="lista-back" data-back>← Voltar para a lista</button>
    <h1 class="lista-question">Qual é o seu nome?</h1>
    <ul class="lista-summary">${items}</ul>
    ${person?`<button type="button" class="lista-person remembered" data-person-ref="${listaEsc(person.ref||'')}" data-person-name="${listaEsc(person.name)}">Sou <b>${listaEsc(person.name)}</b></button><p class="lista-hint">Não é você? Digite seu nome abaixo.</p>`:'<p class="lista-hint">Comece a digitar e toque no seu nome.</p>'}
    <label class="lista-label" for="lista-name">Seu nome</label>
    <input id="lista-name" class="lista-input" autocomplete="name" maxlength="60" placeholder="Ex.: Maria" value="">
    <div class="lista-people" data-people></div>`;
}

function listaPeopleMarkup(text){
  const query=listaFold(text),people=lista.data.people||[];
  const matches=query?people.filter(p=>listaFold(p.name).split(/\s+/).some(part=>part.startsWith(query))||listaFold(p.name).includes(query)):people;
  const exact=people.some(p=>listaFold(p.name)===query);
  const buttons=matches.slice(0,12).map(p=>`<button type="button" class="lista-person" data-person-ref="${listaEsc(p.ref)}" data-person-name="${listaEsc(p.name)}">${listaEsc(p.name)}</button>`).join('');
  const clean=String(text||'').trim().replace(/\s+/g,' ');
  // "Nome novo" só quando nada bate ou já foram digitadas 3 letras (evita confundir no começo da digitação).
  const newName=clean.length>=2&&!exact&&(!matches.length||clean.length>=3)?`<button type="button" class="lista-person new" data-person-ref="" data-person-name="${listaEsc(clean)}">Meu nome não está na lista: usar “${listaEsc(clean)}”</button>`:'';
  return buttons+newName||(query?'':'<p class="lista-hint">Digite seu nome.</p>');
}

function listaRender(){
  const root=document.getElementById('lista'),data=lista.data;
  if(!data)return;
  if(data.status==='invalid'){root.innerHTML='<div class="lista-notice"><h1>Link inválido</h1><p>Este link não existe mais. Peça um novo link para quem está organizando.</p></div>';return}
  if(data.status==='offline'){root.innerHTML='<div class="lista-notice"><h1>Sem conexão</h1><p>Não foi possível carregar a lista.</p><button type="button" class="lista-primary" data-reload>Tentar de novo</button></div>';return}
  const head=`<header class="lista-event"><h2>${listaEsc(data.name)}</h2>${listaDate(data.date)?`<p>${listaEsc(listaDate(data.date))}</p>`:''}</header>`;
  if(data.status==='closed'){root.innerHTML=head+'<div class="lista-notice"><p>A lista ainda não está aberta. Volte mais tarde.</p></div>';return}
  const error=lista.error?`<p class="lista-error" role="alert">${listaEsc(lista.error)}</p>`:'';
  if(lista.done){
    root.innerHTML=head+`<section class="lista-done"><div class="lista-done-icon" aria-hidden="true">✓</div><h1>Pronto, ${listaEsc(lista.done.name)}!</h1><p>Anotamos que você vai levar. Você já está no evento e na divisão dos gastos:</p><ul class="lista-summary">${lista.done.items.map(i=>`<li><b>${listaEsc(i.name)}</b> · ${listaNumber(i.quantity)} ${listaEsc(i.unit)}</li>`).join('')}</ul>${listaGuestMarkup()}${listaJoinMarkup()}<button type="button" class="lista-secondary" data-again>Ver a lista</button></section>`;
    root.querySelector('h1')?.focus?.();return;
  }
  if(lista.step==='extra'){
    root.innerHTML=head+error+listaExtraMarkup();
    root.querySelector('#lista-extra-name')?.focus();
    return;
  }
  if(lista.step==='name'){
    root.innerHTML=head+error+listaNameMarkup();
    const input=root.querySelector('#lista-name'),people=root.querySelector('[data-people]');
    people.innerHTML=listaPeopleMarkup('');
    input.addEventListener('input',()=>{people.innerHTML=listaPeopleMarkup(input.value)});
    if(!listaPerson())input.focus();
    return;
  }
  if(listaGuest&&!lista.identity){
    const who=listaEsc(data.guest?.name||'');
    root.innerHTML=head+error+(lista.notMe
      ?`<section class="lista-card"><h2>Este link é de ${who}</h2><p>Não escolha por aqui, senão fica no nome de ${who}. Para escolher o que você vai levar, use o link do grupo que o organizador enviou, ou peça esse link para ele.</p><button type="button" class="lista-secondary" data-identity-back>Voltar</button></section>`
      :`<section class="lista-card"><h2>Este é o link pessoal de ${who}</h2><p>Quem abre este link vê e troca o que <b>${who}</b> vai levar. Você é ${who}?</p><button type="button" class="lista-primary" data-identity-yes>Sou eu, ${who}</button><button type="button" class="lista-secondary" data-identity-no>Não sou eu</button></section>`);
    return;
  }
  const saved=listaSavedGuest();
  const intro=listaGuest?`<p class="lista-hello">Olá, <b>${listaEsc(data.guest?.name||'')}</b>! Aqui você vê, troca ou desiste do que vai levar.</p>`
    :saved?`<a class="lista-banner" href="${listaEsc(listaGuestUrl(saved.token))}">Ver ou trocar o que eu (${listaEsc(saved.name)}) vou levar →</a>`:'';
  root.innerHTML=head+error+intro+listaMineMarkup()+listaItemsMarkup()+(listaGuest?listaJoinMarkup()+listaGuestMarkup():'');
}

async function listaSubmit(ref,name){
  if(lista.busy)return;lista.busy=true;lista.error='';
  const selections=[...lista.selected].map(([item_id,quantity])=>({item_id,quantity}));
  const chosen=lista.extra?[lista.extra]:selections.map(s=>({...listaItem(s.item_id),quantity:s.quantity}));
  document.querySelectorAll('[data-person-ref]').forEach(button=>button.disabled=true);
  try{
    if(listaGuest)lista.data=lista.extra
      ?await listaRpc('add_potluck_extra_by_guest',{guest_token:listaGuestToken,item:lista.extra})
      :await listaRpc('claim_potluck_by_guest',{guest_token:listaGuestToken,selections});
    else{
      lista.data=lista.extra
        ?await listaRpc('add_potluck_extra_by_link',{raw_token:listaToken,person_ref:ref||'',person_name:ref?null:name,item:lista.extra,device_key:listaDevice()})
        :await listaRpc('claim_potluck_by_link',{raw_token:listaToken,person_ref:ref||'',person_name:ref?null:name,selections,device_key:listaDevice()});
      listaStore.set(listaPersonKey(),{ref:ref||'',name});
      if(lista.data?.guest_token)listaStore.set(listaGuestKey(),{token:lista.data.guest_token,name:lista.data.guest_name||name});
    }
    lista.done={name,items:chosen};lista.selected.clear();lista.extra=null;lista.step='items';
  }catch(error){
    const message=String(error.message||'');
    lista.error=message.startsWith('not enough remaining')?`Alguém escolheu ${message.split(': ')[1]||'um desses itens'} agora há pouco. Confira o que ainda falta.`
      :message==='only listed items'?'O organizador bloqueou itens fora da lista.'
      :message==='invalid item'?'Digite o item com pelo menos 2 letras.'
      :message==='invalid quantity'?'Confira a quantidade.'
      :message==='invalid name'?'Digite seu nome com pelo menos 2 letras.'
      :message==='too many requests'?'Muitas escolhas agora. Espere um minuto e tente de novo.'
      :'Não foi possível salvar. Confira a internet e tente de novo.';
    if(message.startsWith('not enough remaining')){lista.step='items';await listaLoad();lista.busy=false;return}
  }finally{lista.busy=false}
  listaRender();
}

document.addEventListener('click',async event=>{
  const target=event.target.closest('button');if(!target)return;
  if(target.matches('[data-reload]'))return listaLoad();
  if(target.matches('[data-identity-yes]')){lista.identity=true;try{sessionStorage.setItem('junto_lista_identity:'+listaGuestToken.slice(0,16),'1')}catch{}return listaRender()}
  if(target.matches('[data-identity-no]')){lista.notMe=true;return listaRender()}
  if(target.matches('[data-identity-back]')){lista.notMe=false;return listaRender()}
  if(target.matches('[data-tab]')){lista.tab=target.dataset.tab;lista.menu='';listaRender();return document.querySelector('[data-menu="cat"]')?.focus()}
  if(target.matches('[data-who]')){lista.who=target.dataset.who;lista.menu='';listaRender();return document.querySelector('[data-menu="who"]')?.focus()}
  if(target.matches('[data-menu]')){lista.menu=lista.menu===target.dataset.menu?'':target.dataset.menu;listaRender();return document.querySelector(lista.menu?'.lista-menu .active':`[data-menu="${target.dataset.menu}"]`)?.focus()}
  if(target.matches('[data-toggle]')){
    const item=listaItem(target.dataset.toggle);if(!item)return;
    lista.selected.has(item.id)?lista.selected.delete(item.id):lista.selected.set(item.id,item.remaining);lista.error='';
    return listaRender();
  }
  if(target.matches('[data-qty]')){
    const item=listaItem(target.dataset.qty),step=Number(target.dataset.step);if(!item)return;
    const next=Math.min(item.remaining,Math.max(1,(lista.selected.get(item.id)||1)+step));lista.selected.set(item.id,next);return listaRender();
  }
  if(target.matches('[data-next]')){if(!lista.selected.size)return;if(listaGuest)return listaSubmit('',lista.data?.guest?.name||'');lista.step='name';lista.error='';listaRender();scrollTo(0,0);return}
  if(target.matches('[data-copy-link]')){try{await navigator.clipboard.writeText(target.dataset.copyLink);target.textContent='Link copiado ✓'}catch{prompt('Copie o link:',target.dataset.copyLink)}return}
  if(target.matches('[data-extra]')){lista.step='extra';lista.error='';listaRender();scrollTo(0,0);return}
  if(target.matches('[data-extra-next]')){
    const name=document.querySelector('#lista-extra-name').value.trim().replace(/\s+/g,' ');
    const quantity=Number(String(document.querySelector('#lista-extra-quantity').value).replace(',','.'));
    if(name.length<2){lista.error='Digite o item com pelo menos 2 letras.';return listaRender()}
    if(!Number.isFinite(quantity)||quantity<=0){lista.error='Confira a quantidade.';return listaRender()}
    lista.extra={name,category:document.querySelector('#lista-extra-category').value,quantity,unit:document.querySelector('#lista-extra-unit').value.trim()||'un'};
    lista.error='';
    if(listaGuest)return listaSubmit('',lista.data?.guest?.name||'');
    lista.step='name';listaRender();scrollTo(0,0);return;
  }
  if(target.matches('[data-back]')){lista.step='items';lista.extra=null;lista.error='';return listaRender()}
  if(target.matches('[data-person-ref]'))return listaSubmit(target.dataset.personRef,target.dataset.personName);
  if(target.matches('[data-again]')){lista.done=null;return listaRender()}
  if(target.matches('[data-unclaim]')){
    if(!confirm('Desistir deste item? Ele volta a ficar disponível para outra pessoa.'))return;
    try{lista.data=listaGuest?await listaRpc('unclaim_potluck_by_guest',{guest_token:listaGuestToken,claim_id:target.dataset.unclaim}):await listaRpc('unclaim_potluck_by_link',{raw_token:listaToken,claim_id:target.dataset.unclaim,device_key:listaDevice()});lista.error=''}
    catch{lista.error='Não foi possível desistir agora. Tente de novo.'}
    listaRender();
  }
});

document.addEventListener('change',event=>{
  const input=event.target.closest('[data-qty-input]');if(!input)return;
  const item=listaItem(input.dataset.qtyInput);if(!item)return;
  const value=Math.round(Number(String(input.value).replace(',','.'))*100)/100;
  lista.selected.set(item.id,Math.min(item.remaining,Math.max(1,Number.isFinite(value)?value:1)));listaRender();
});

try{lista.identity=listaGuest&&sessionStorage.getItem('junto_lista_identity:'+listaGuestToken.slice(0,16))==='1'}catch{lista.identity=false}
listaLoad();
