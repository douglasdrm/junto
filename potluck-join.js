'use strict';
/* "Participar pelo Juntô" no link pessoal da lista (/lista?g=…) leva para /?participar=<token>.
   Aqui a pessoa entra (ou cria a conta) e pede para participar; o organizador aprova na lista do evento. */
const POTLUCK_JOIN_KEY='junto_pending_potluck_join';
(function capturePotluckJoin(){
  const url=new URL(location.href),token=url.searchParams.get('participar');if(!token)return;
  if(/^[a-f0-9]{64}$/.test(token)){try{localStorage.setItem(POTLUCK_JOIN_KEY,token)}catch{}}
  url.searchParams.delete('participar');history.replaceState({},'',`${url.pathname}${url.search}${url.hash}`);
})();
function pendingPotluckJoin(){try{return localStorage.getItem(POTLUCK_JOIN_KEY)||''}catch{return ''}}
function clearPotluckJoin(){try{localStorage.removeItem(POTLUCK_JOIN_KEY)}catch{}}
let potluckJoinBusy=false;
async function offerPotluckJoin(){
  const token=pendingPotluckJoin();if(!token||potluckJoinBusy||!juntoOnline.client)return;
  potluckJoinBusy=true;
  try{
    const {data,error}=await juntoOnline.client.rpc('get_potluck_by_guest',{guest_token:token});
    if(error)return;
    if(!data||data.status==='invalid'){clearPotluckJoin();toast('Este link pessoal não vale mais. Peça um novo para quem organiza.','error');return}
    const guest=data.guest||{},mine=(data.items||[]).flatMap(i=>(i.claims||[]).filter(c=>c.mine).map(c=>`<li><b>${esc(i.name)}</b> · ${Number(c.quantity).toLocaleString('pt-BR')} ${esc(i.unit)}</li>`)).join('');
    const chosen=mine?`<p>Você escolheu na lista, como <b>${esc(guest.name)}</b>:</p><ul class="potluck-join-items">${mine}</ul>`:'';
    if(!juntoOnline.user){
      if(typeof hideWelcome==='function')hideWelcome();
      modal(`Participar de “${data.name}”`,'Entre com sua conta do Juntô ou crie uma. Depois é só pedir para participar.',`<div class="stack">${chosen}<div class="actions"><button type="button" class="button secondary" data-potluck-join-auth="login">Já tenho conta</button><button type="button" class="button primary" data-potluck-join-auth="signup">Criar conta grátis</button></div></div>`);
      return;
    }
    if(guest.member){clearPotluckJoin();toast(`Você já participa de “${data.name}”.`);return}
    if(guest.join_status==='requested'){clearPotluckJoin();toast('Seu pedido já foi enviado. Falta o organizador aprovar.');return}
    modal(`Participar de “${data.name}”?`,'Quem organiza recebe seu pedido e aprova. Depois o evento aparece na sua conta.',`<div class="stack">${chosen}<p class="help">Ao aprovar, o organizador também decide se você entra na divisão dos gastos.</p><div class="actions"><button type="button" class="button secondary" data-potluck-join-later>Agora não</button><button type="button" class="button primary" data-potluck-join-send>Pedir para participar</button></div></div>`);
  }finally{potluckJoinBusy=false}
}
window.addEventListener('click',async event=>{
  const auth=event.target.closest('[data-potluck-join-auth]'),send=event.target.closest('[data-potluck-join-send]'),later=event.target.closest('[data-potluck-join-later]');
  if(!auth&&!send&&!later)return;
  event.preventDefault();event.stopImmediatePropagation();
  if(auth){closeModal();authModal(auth.dataset.potluckJoinAuth);return}
  if(later){clearPotluckJoin();closeModal();return}
  const token=pendingPotluckJoin();if(!token)return closeModal();
  send.disabled=true;
  const {data,error}=await juntoOnline.client.rpc('request_potluck_join',{guest_token:token});
  if(error){
    send.disabled=false;const message=error.message||'';
    if(/could not find the function/i.test(message)||error.code==='PGRST202')return toast('Este recurso precisa da atualização do banco de dados (migration 20261205120000).','error');
    if(message.includes('confirmed account required'))return toast('Confirme seu e-mail (veja a mensagem que enviamos) e entre de novo para pedir.','error');
    clearPotluckJoin();closeModal();
    return toast(message.includes('already requested')?'Outra conta já pediu para participar com este link. Fale com quem organiza.':'Não foi possível enviar o pedido. Fale com quem organiza.','error');
  }
  clearPotluckJoin();
  if(data?.status==='member'){closeModal();return toast('Você já participa deste evento.')}
  modal('Pedido enviado','Assim que o organizador aprovar, o evento aparece em Viagens e eventos na sua conta.','<div class="actions"><button type="button" class="button primary" data-close>Entendi</button></div>');
},true);
// Depois do login (ou ao abrir já logado) e, sem conta, depois de iniciar a página.
const potluckJoinResume=resumeAuthenticatedAccount;
resumeAuthenticatedAccount=async function(...args){const result=await potluckJoinResume(...args);void offerPotluckJoin();return result};
const potluckJoinInit=initializeOnlineAccount;
initializeOnlineAccount=async function(...args){const result=await potluckJoinInit(...args);if(!juntoOnline.user)void offerPotluckJoin();return result};
