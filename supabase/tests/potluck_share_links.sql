-- "Cada um leva" por link: lista pública mínima, escolha por participante ou nome novo, limite de quantidade,
-- desistir só no mesmo aparelho, link trocado deixa de valer e a soma do app considera escolhas sem conta.
begin;
do $$
declare
 owner_id uuid; guest uuid; g uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); token text; old_token text;
 pudim uuid; farofa uuid; rev bigint; result jsonb; claim_id uuid; blocked boolean;
 device_a text:=repeat('a',64); device_b text:=repeat('b',64);
begin
 select id into owner_id from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) order by created_at limit 1;
 select id into guest from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) and id<>owner_id order by created_at limit 1;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 insert into public.travel_groups(id,owner_id,name) values(g,owner_id,'Potluck link fixture');
 insert into public.trips(id,group_id,organizer_id,name,event_type) values(t,g,owner_id,'Natal fixture','celebration');
 insert into public.trip_snapshots(trip_id,payload,revision,updated_by) values(t,jsonb_build_object(
   'trip',jsonb_build_object('id','local','potluckMode','potluck','eventDate','2026-12-24'),
   'people',jsonb_build_array(jsonb_build_object('id','p-lia','name','Vó Lia','phone','21999990000','email','lia@example.test'),
                              jsonb_build_object('id','p-ex','name','Primo Removido','removedFromTrip',true))),1,owner_id);
 insert into public.trip_access(trip_id,profile_id,role,granted_by) values(t,guest,'participant',owner_id);
 insert into public.event_potluck_settings(trip_id,mode,allow_extras) values(t,'potluck',true);
 insert into public.event_potluck_items(trip_id,name,category,quantity,unit,created_by,from_list) values(t,'Pudim','Sobremesas',2,'unidades',owner_id,true) returning id into pudim;
 insert into public.event_potluck_items(trip_id,name,category,quantity,unit,created_by,from_list) values(t,'Farofa','Acompanhamentos',1,'travessa',owner_id,true) returning id into farofa;

 perform set_config('role','authenticated',true);
 -- Só o organizador obtém o link; ele é estável até ser trocado.
 token:=public.get_potluck_share_link(t);
 if token!~'^[a-f0-9]{64}$' or public.get_potluck_share_link(t)<>token then raise exception 'link not stable'; end if;
 perform set_config('request.jwt.claim.sub',guest::text,true);
 blocked:=false;begin perform public.get_potluck_share_link(t);exception when others then blocked:=sqlerrm='access denied';end;
 if not blocked then raise exception 'participant obtained share link'; end if;

 -- Visitante sem login vê a lista e os nomes, sem telefone/e-mail e sem participante removido.
 perform set_config('role','anon',true);perform set_config('request.jwt.claim.sub','',true);
 result:=public.get_potluck_by_link(token,device_a);
 if result->>'status'<>'open' or result->>'name'<>'Natal fixture' or result->>'date'<>'2026-12-24' then raise exception 'public header wrong: %',result; end if;
 if jsonb_array_length(result->'people')<>1 or result->'people'->0->>'name'<>'Vó Lia' or result::text like '%2199999%' or result::text like '%lia@example%' then raise exception 'people projection wrong: %',result->'people'; end if;
 if jsonb_array_length(result->'items')<>2 then raise exception 'items missing'; end if;
 if public.get_potluck_by_link(repeat('0',64))->>'status'<>'invalid' or public.get_potluck_by_link('x')->>'status'<>'invalid' then raise exception 'invalid token accepted'; end if;

 -- Vó Lia (participante) escolhe dois itens de uma vez; nome novo também pode escolher e já entra no evento.
 result:=public.claim_potluck_by_link(token,'p-lia',null,jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',1),jsonb_build_object('item_id',farofa,'quantity',1)),device_a);
 perform set_config('role','none',true);
 if (select count(*) from public.event_potluck_claims where label='Vó Lia' and created_via='link' and participant_ref='p-lia')<>2 then raise exception 'participant claims missing'; end if;
 if not exists(select 1 from jsonb_array_elements(result->'items') i, jsonb_array_elements(i->'claims') c where c->>'label'='Vó Lia' and (c->>'mine')::boolean) then raise exception 'mine flag missing'; end if;
 perform set_config('role','anon',true);
 result:=public.claim_potluck_by_link(token,'','  Tio   Beto ',jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',1)),device_b);
 perform set_config('role','none',true);
 if not exists(select 1 from public.event_potluck_claims where label='Tio Beto' and participant_ref is not null) then raise exception 'new name claim missing'; end if;
 -- Escolher de novo atualiza em vez de duplicar; passar do total é recusado.
 perform set_config('role','anon',true);
 perform public.claim_potluck_by_link(token,'p-lia',null,jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',1)),device_a);
 perform set_config('role','none',true);
 if (select count(*) from public.event_potluck_claims where label='Vó Lia' and item_id=pudim)<>1 then raise exception 'duplicate claim'; end if;
 perform set_config('role','anon',true);
 blocked:=false;begin perform public.claim_potluck_by_link(token,'',  'Outra Pessoa',jsonb_build_array(jsonb_build_object('item_id',farofa,'quantity',1)),device_b);exception when others then blocked:=sqlerrm like 'not enough remaining%';end;
 if not blocked then raise exception 'over-claim accepted'; end if;
 blocked:=false;begin perform public.claim_potluck_by_link(token,'p-ex',null,jsonb_build_array(jsonb_build_object('item_id',farofa,'quantity',1)),device_b);exception when others then blocked:=sqlerrm='unknown person';end;
 if not blocked then raise exception 'removed participant accepted'; end if;
 blocked:=false;begin perform public.claim_potluck_by_link(token,'','X',jsonb_build_array(jsonb_build_object('item_id',farofa,'quantity',1)),device_b);exception when others then blocked:=sqlerrm='invalid name';end;
 if not blocked then raise exception 'one-letter name accepted'; end if;

 -- A soma do app considera escolhas sem conta: quem usa o app (aqui o organizador) não passa do total.
 perform set_config('role','none',true);select revision into rev from public.event_potluck_settings where trip_id=t;
 perform set_config('role','authenticated',true);perform set_config('request.jwt.claim.sub',owner_id::text,true);
 blocked:=false;
 begin perform public.change_event_potluck(t,'claim',jsonb_build_object('item_id',pudim,'quantity',1,'scope','person','label','Convidado'),rev);
 exception when others then blocked:=sqlerrm='not enough remaining';end;
 if not blocked then raise exception 'app claim ignored link claims'; end if;

 -- Desistir: só no mesmo aparelho e só escolhas feitas pelo link.
 perform set_config('role','anon',true);perform set_config('request.jwt.claim.sub','',true);
 perform set_config('role','none',true);select id into claim_id from public.event_potluck_claims where label='Vó Lia' and item_id=farofa;perform set_config('role','anon',true);
 blocked:=false;begin perform public.unclaim_potluck_by_link(token,claim_id,device_b);exception when others then blocked:=sqlerrm='access denied';end;
 if not blocked then raise exception 'other device removed claim'; end if;
 perform public.unclaim_potluck_by_link(token,claim_id,device_a);
 perform set_config('role','none',true);
 if exists(select 1 from public.event_potluck_claims where id=claim_id) then raise exception 'own unclaim failed'; end if;

 -- Organizador vê as escolhas pelo link no app; trocar o link invalida o anterior.
 perform set_config('role','authenticated',true);perform set_config('request.jwt.claim.sub',owner_id::text,true);
 result:=public.get_event_potluck(t);
 if not exists(select 1 from jsonb_array_elements(result->'items') i, jsonb_array_elements(i->'claims') c where c->>'label'='Tio Beto' and (c->>'via_link')::boolean) then raise exception 'organizer view missing link claims'; end if;
 old_token:=token;token:=public.get_potluck_share_link(t,true);
 if token=old_token then raise exception 'link not renewed'; end if;
 perform set_config('role','anon',true);perform set_config('request.jwt.claim.sub','',true);
 if public.get_potluck_by_link(old_token)->>'status'<>'invalid' then raise exception 'old link still works'; end if;
 blocked:=false;begin perform 1 from public.event_potluck_links;exception when insufficient_privilege then blocked:=true;end;
 if not blocked then raise exception 'anon reads link table'; end if;
 perform set_config('role','none',true);
 if not has_function_privilege('anon','public.get_potluck_by_link(text,text)','EXECUTE') or has_function_privilege('anon','public.get_potluck_share_link(uuid,boolean)','EXECUTE') or has_function_privilege('anon','public.potluck_link_trip(text)','EXECUTE') then raise exception 'function privileges wrong'; end if;
 raise notice 'PASS: potluck share link: organizer-only link, minimal public projection, participant/new-name claims, limits, same-device unclaim, link renewal, app sum includes link claims';
end $$;
rollback;
