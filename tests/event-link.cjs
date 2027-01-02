const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM,VirtualConsole}=require('jsdom'),root=path.resolve(__dirname,'..'),errors=[];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8').replace(/<script src="([^"]+)"(?: defer)?><\/script>/g,(m,src)=>src.startsWith('http')?'':`<script>${fs.readFileSync(path.join(root,src.split('?')[0]),'utf8').replaceAll('</script','<\\/script')}</script>`);
const vc=new VirtualConsole();vc.on('jsdomError',e=>{if(!e.message.includes('Not implemented'))errors.push(e.message)});
const dom=new JSDOM(html,{url:'https://junto.unodev.com.br/?join='+'a'.repeat(64)+'&evento=11111111-2222-4333-8444-555555555555',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){w.structuredClone=structuredClone;w.matchMedia=()=>({matches:false,addEventListener(){}});w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{}}});
const w=dom.window,d=w.document,run=source=>w.eval(source),tick=()=>new Promise(r=>setTimeout(r,40));
const click=async selector=>{const node=d.querySelector(selector);assert(node,'Missing '+selector);node.click();await tick()};
(async()=>{await tick();const id='11111111-2222-4333-8444-555555555555',token='a'.repeat(64);
 assert.equal(w.location.search,'');assert.equal(run('pendingEventLink()'),id);assert(run('authReturnUrl()').includes('evento='+id));
 run(`window.opened=[];window.normal=0;window.directory=[];loadOnlineProfile=async()=>{};showParticipantTrip=async id=>{opened.push('participant:'+id)};loadOnlineTrip=async id=>{opened.push('organizer:'+id)};joinTripModal=async()=>{normal++};juntoOnline.invitesReady=true;
  juntoOnline.client={rpc:async name=>({data:name==='list_my_planning_directory'?directory:[]}),from(){throw Error('sem acesso direto')}};
  window.arrive=(role,user)=>{localStorage.setItem('junto_pending_join','${token}');localStorage.setItem('junto_pending_event',JSON.stringify({join:'${token}',id:'${id}'}));juntoOnline.user={id:user,is_anonymous:false};juntoOnline.restoredFor=null;directory=role?[{trip_id:'outro',role:'organizer',name:'Outro'},{trip_id:'${id}',role,name:'Serra'}]:[{trip_id:'outro',role:'organizer',name:'Outro'}]}`);
 // Quem participa cai direto, mesmo com a retomada chamada duas vezes, e sem responder convite.
 run(`arrive('participant','u1');window.p=Promise.all([resumeAuthenticatedAccount(),resumeAuthenticatedAccount()])`);await w.p;
 assert.equal(run('opened.join()'),'participant:'+id);assert.equal(run('normal'),0);assert.equal(run('pendingJoin()+pendingEventLink()'),'');
 run(`opened=[];arrive('organizer','u2');window.p=resumeAuthenticatedAccount()`);await w.p;assert.equal(run('opened.join()'),'organizer:'+id);
 // Quem não participa não abre nada e segue o convite normal.
 run(`opened=[];arrive('','u3');window.p=resumeAuthenticatedAccount()`);await w.p;assert.equal(run('opened.length'),0);assert.equal(run('normal'),1);
 // Um convite novo não reaproveita o evento de um link antigo.
 run(`localStorage.setItem('junto_pending_join','${'b'.repeat(64)}')`);assert.equal(run('pendingEventLink()'),'');
 assert.deepEqual(errors,[]);await new Promise(r=>setTimeout(r,1000));dom.window.close();console.log('PASS event link: members go straight to the event, others keep the invitation flow');
})().catch(e=>{console.error(e);dom.window.close();process.exitCode=1});
