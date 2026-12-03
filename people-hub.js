'use strict';
/* Grupos da conta (árvore familiar, Turmas e quartos) ficam em "Pessoas e grupos", no menu lateral.
   Os participantes de um planejamento ficam na aba "Participantes" do próprio planejamento. */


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
