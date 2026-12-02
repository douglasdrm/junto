'use strict';
/* Menu "Pessoas": um único item para os participantes do planejamento aberto e para os grupos da conta
   (árvore familiar, Turmas e quartos). Sem planejamento aberto, mostra só os grupos, que são da conta e
   ficam sempre acessíveis. */

function peopleHubTabs(){
  if(juntoOnline.participantTripId||!['pessoas','grupos'].includes(db.simplePage)||db.legacyPage)return '';
  const current=db.simplePage,item=trip();
  const tab=(page,label,hint)=>`<button type="button" role="tab" class="people-hub-tab ${current===page?'active':''}" aria-selected="${current===page}" data-simple-page="${page}"><b>${esc(label)}</b><span>${esc(hint)}</span></button>`;
  return `<nav class="people-hub-tabs" role="tablist" aria-label="Pessoas">${item?tab('pessoas','Participantes',`de “${item.name}”`):''}${tab('grupos','Grupos e família','Sempre disponível na sua conta')}</nav>`;
}

const renderBeforePeopleHub=render;
render=function(...args){
  const result=renderBeforePeopleHub(...args);
  document.querySelector('#nav [data-simple-page="pessoas"]')?.classList.toggle('active',['pessoas','grupos'].includes(db.simplePage)&&!db.legacyPage);
  const app=document.querySelector('#app'),tabs=peopleHubTabs();
  if(app&&tabs&&!app.querySelector('.people-hub-tabs')){
    const head=app.querySelector(':scope > .page-head, :scope > header, :scope > .simple-head');
    if(head)head.insertAdjacentHTML('afterend',tabs);else app.insertAdjacentHTML('afterbegin',tabs);
  }
  return result;
};
render();

// Renomear grupo (chip do grupo na aba "Grupos e família").
window.addEventListener('click',event=>{
  const button=event.target.closest('[data-rename-group]');if(!button)return;
  event.preventDefault();event.stopImmediatePropagation();
  const group=(db.groups||[]).find(item=>item.id===button.dataset.renameGroup);if(!group)return;
  modal('Renomear grupo','O novo nome aparece em todos os planejamentos deste grupo.',`<form id="group-rename-form" data-id="${esc(group.id)}">${field('groupName','Nome do grupo','text',group.name,'required maxlength="100"')}<div class="actions"><button type="button" class="button secondary" data-close>Cancelar</button><button class="button primary">Salvar nome</button></div></form>`);
},true);
document.addEventListener('submit',event=>{
  if(event.target.id!=='group-rename-form')return;
  event.preventDefault();event.stopImmediatePropagation();
  const group=(db.groups||[]).find(item=>item.id===event.target.dataset.id),name=String(new FormData(event.target).get('groupName')||'').trim().replace(/\s+/g,' ');
  if(!group||!name)return toast('Informe o nome do grupo.','error');
  group.name=name;group.updatedAt=new Date().toISOString();closeModal();commit('Nome do grupo atualizado.');
},true);
