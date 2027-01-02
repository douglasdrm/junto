'use strict';
/* Exportar a lista de compras: WhatsApp, texto, planilha (CSV) e impressão/PDF. Tudo no navegador. */
function shoppingExportItems(){
  if(juntoOnline.participantTripId)return compactGuestShopping.map(item=>({name:item.name,quantity:Number(item.quantity)||0,unit:item.unit||'',category:shoppingCategory(item),purchased:Boolean(item.purchased),totalCents:Number(item.totalCents)||0}));
  const year=currentShoppingYear();
  return tripShopping().filter(item=>item.year===year).map(item=>({name:item.name,quantity:Number(item.quantity)||0,unit:item.unit||'',category:shoppingCategory(item),purchased:item.purchased!==false,totalCents:item.actualTotalCents??(item.quantity||0)*(item.unitPriceCents||0)}));
}
function shoppingExportTitle(){return juntoOnline.participantTripId?document.querySelector('.participant-portal h1')?.textContent||'Planejamento':trip()?.name||'Planejamento'}
function shoppingExportGroups(items){
  const groups=new Map();
  items.slice().sort((a,b)=>a.category.localeCompare(b.category,'pt-BR')||a.name.localeCompare(b.name,'pt-BR')).forEach(item=>groups.set(item.category,[...(groups.get(item.category)||[]),item]));
  return [...groups];
}
function shoppingExportText(title,items,prices){
  const line=item=>`${item.purchased?'✅':'⬜'} ${item.name} — ${marketQuantityText(item.quantity,item.unit)}${prices?` · ${cash(item.totalCents)}`:''}`;
  const total=prices?`\n\n*Total: ${cash(items.reduce((sum,item)=>sum+item.totalCents,0))}*`:'';
  return `*Lista de compras · ${title}*\n\n${shoppingExportGroups(items).map(([category,list])=>`*${category}*\n${list.map(line).join('\n')}`).join('\n\n')}${total}`;
}
function shoppingExportCsv(items,prices){
  // O apóstrofo impede que o Excel execute como fórmula um nome que comece com = + - @.
  const cell=value=>{const text=String(value),safe=/^[=+\-@\t\r]/.test(text)?`'${text}`:text;return `"${safe.replaceAll('"','""')}"`},number=value=>`"${String(value).replace('.',',')}"`;
  const rows=shoppingExportGroups(items).flatMap(([,list])=>list).map(item=>[cell(item.category),cell(item.name),number(item.quantity),cell(item.unit),cell(item.purchased?'Comprado':'A comprar'),...(prices?[number((item.totalCents/100).toFixed(2))]:[])]);
  return '\ufeff'+[['Categoria','Item','Quantidade','Embalagem','Situação',...(prices?['Total (R$)']:[])].map(cell),...rows].map(row=>row.join(';')).join('\r\n');
}
function shoppingExportModal(){
  const items=shoppingExportItems();if(!items.length)return toast('A lista de compras está vazia.','error');
  const pending=items.filter(item=>!item.purchased).length;
  modal('Exportar lista de compras',shoppingExportTitle(),`<form id="shopping-export"><div class="stack">${select('shoppingExportScope','Quais itens',[['all',`Todos (${items.length})`],['pending',`Só o que falta comprar (${pending})`]],'all')}<label class="check"><input type="checkbox" name="shoppingExportPrices"> Incluir preços</label><div class="shopping-export-actions"><button type="button" class="button primary" data-shopping-export="whatsapp">Enviar no WhatsApp</button><button type="button" class="button secondary" data-shopping-export="copy">Copiar texto</button><button type="button" class="button secondary" data-shopping-export="csv">Baixar planilha (Excel)</button><button type="button" class="button secondary" data-shopping-export="print">Imprimir ou salvar PDF</button></div></div></form>`);
}
async function runShoppingExport(action){
  const form=document.querySelector('#shopping-export');if(!form)return;
  const prices=form.elements.shoppingExportPrices.checked,items=shoppingExportItems().filter(item=>form.elements.shoppingExportScope.value==='all'||!item.purchased),title=shoppingExportTitle();
  if(!items.length)return toast('Nenhum item falta comprar. Escolha “Todos”.','error');
  const text=shoppingExportText(title,items,prices);
  const copy=async()=>{try{await navigator.clipboard.writeText(text);return true}catch{return false}};
  if(action==='copy')return await copy()?toast('Lista copiada.'):toast('O navegador não permitiu copiar. Use outra opção.','error');
  if(action==='whatsapp'){
    const url=`https://wa.me/?text=${encodeURIComponent(text)}`;
    // Endereços muito longos são recusados: a lista vai copiada e a pessoa só cola.
    if(url.length>6000){const tab=window.open('','_blank');if(tab)tab.opener=null;if(await copy()){if(tab)tab.location.href='https://wa.me/?text=';return toast('Lista grande: ela foi copiada. Escolha a conversa e cole.')}tab?.close();return toast('A lista é grande demais para o link. Baixe a planilha ou o PDF.','error')}
    window.open(url,'_blank','noopener');return;
  }
  if(action==='csv'){
    const link=document.createElement('a'),url=URL.createObjectURL(new Blob([shoppingExportCsv(items,prices)],{type:'text/csv;charset=utf-8'}));
    link.href=url;link.download=`lista-${title.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'compras'}.csv`;
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);return toast('Planilha baixada.');
  }
  document.querySelector('.shopping-print')?.remove();
  const sheet=document.createElement('section');sheet.className='shopping-print';
  sheet.innerHTML=`<h1>Lista de compras</h1><p>${esc(title)} · ${date(today())}</p>${shoppingExportGroups(items).map(([category,list])=>`<h2>${esc(category)}</h2><ul>${list.map(item=>`<li><span>${item.purchased?'☑':'☐'} ${esc(item.name)}</span><span>${esc(marketQuantityText(item.quantity,item.unit))}${prices?` · ${cash(item.totalCents)}`:''}</span></li>`).join('')}</ul>`).join('')}${prices?`<p><strong>Total: ${cash(items.reduce((sum,item)=>sum+item.totalCents,0))}</strong></p>`:''}`;
  document.body.append(sheet);document.body.classList.add('printing-shopping');
  window.addEventListener('afterprint',()=>{document.body.classList.remove('printing-shopping');sheet.remove()},{once:true});
  window.print();
}
window.addEventListener('click',event=>{
  const open=event.target.closest('[data-export-shopping]'),run=event.target.closest('[data-shopping-export]');if(!open&&!run)return;
  event.preventDefault();event.stopImmediatePropagation();open?shoppingExportModal():void runShoppingExport(run.dataset.shoppingExport);
},true);
window.addEventListener('submit',event=>{if(event.target.id!=='shopping-export')return;event.preventDefault();event.stopImmediatePropagation()},true);
const guestBeforeShoppingExport=renderGuestSharedSections;
renderGuestSharedSections=function(data){
  guestBeforeShoppingExport(data);
  if(compactGuestShopping.length)document.querySelector('#guest-shopping')?.insertAdjacentHTML('afterbegin','<div class="actions"><button type="button" class="button secondary" data-export-shopping>Exportar lista</button></div>');
};
