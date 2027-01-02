'use strict';
/* O link do convite leva também o id do evento. Quem já participa abre direto nele;
   quem não participa segue o convite normal. O acesso continua decidido pelo servidor. */
const EVENT_LINK_KEY='junto_pending_event',EVENT_LINK_ID=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
(function captureEventLink(){
  const url=new URL(location.href),id=url.searchParams.get('evento');if(!id)return;
  // stage5-auth.js já pode ter guardado o convite e tirado o join do endereço.
  const join=url.searchParams.get('join')||pendingJoin();
  if(join&&EVENT_LINK_ID.test(id))localStorage.setItem(EVENT_LINK_KEY,JSON.stringify({join,id}));
  url.searchParams.delete('evento');history.replaceState({},'',`${url.pathname}${url.search}${url.hash}`);
})();
// Só vale junto do convite com que chegou: um convite novo nunca abre o evento de um link antigo.
function pendingEventLink(){try{const saved=JSON.parse(localStorage.getItem(EVENT_LINK_KEY)||'null');return saved&&saved.join===pendingJoin()?saved.id:''}catch{return ''}}
const returnUrlBeforeEventLink=authReturnUrl;
authReturnUrl=function(action=''){const url=new URL(returnUrlBeforeEventLink(action)),id=pendingEventLink();if(id)url.searchParams.set('evento',id);return url.toString()};
const clearInviteBeforeEventLink=clearGeneralInvite;
clearGeneralInvite=function(){localStorage.removeItem(EVENT_LINK_KEY);clearInviteBeforeEventLink()};
let eventLinkOpening=null;
async function openPendingEventLink(){
  const id=pendingEventLink(),account=juntoOnline.user?.id;
  if(!id||!account||juntoOnline.recoveryPending||juntoOnline.guestUpgradePending)return false;
  let items;try{items=await fetchPlanningDirectoryItems()}catch(error){console.error(error);return false}
  if(juntoOnline.user?.id!==account)return false;
  const item=items.find(value=>value.trip_id===id);if(!item)return false;
  // Marca a conta como já retomada para a lista de planejamentos não abrir por cima.
  clearGeneralInvite();juntoOnline.restoredFor=account;welcomedAccount=account;
  await loadOnlineProfile();if(juntoOnline.user?.id!==account)return true;
  closeModal();
  if(planningAccessRole(item)==='organizer')await loadOnlineTrip(id);else await showParticipantTrip(id);
  return true;
}
const resumeBeforeEventLink=resumeAuthenticatedAccount;
resumeAuthenticatedAccount=async function(...args){
  eventLinkOpening||=openPendingEventLink().finally(()=>{eventLinkOpening=null});
  if(await eventLinkOpening)return;
  return resumeBeforeEventLink(...args);
};
const paintBeforeEventLink=paintGeneralInvitation;
paintGeneralInvitation=function(...args){
  paintBeforeEventLink(...args);
  if(juntoOnline.user||!pendingEventLink())return;
  document.querySelector('.invitation-brand-note')?.insertAdjacentHTML('beforebegin','<button type="button" class="button ghost" data-event-link-login>Já participo. Entrar</button>');
};
window.addEventListener('click',event=>{if(!event.target.closest('[data-event-link-login]'))return;event.preventDefault();event.stopImmediatePropagation();authModal('login')},true);
