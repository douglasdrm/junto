-- Organizador anota por outras pessoas e liga nomes do link a participantes. Tudo é desfeito no rollback.
begin;
do $$
declare
 owner_id uuid; guest uuid; g uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); token text;
 pudim uuid; farofa uuid; result jsonb; blocked boolean; n int;
begin
 select id into owner_id from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) order by created_at limit 1;
 select id into guest from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) and id<>owner_id order by created_at limit 1;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 insert into public.travel_groups(id,owner_id,name) values(g,owner_id,'Organizer claims fixture');
 insert into public.trips(id,group_id,organizer_id,name,event_type) values(t,g,owner_id,'Natal fixture','celebration');
 insert into public.trip_snapshots(trip_id,payload,revision,updated_by) values(t,jsonb_build_object(
   'trip',jsonb_build_object('id','local','potluckMode','potluck'),
   'people',jsonb_build_array(jsonb_build_object('id','p-lia','name','Vó Lia'),jsonb_build_object('id','p-rob','name','Roberto Silva'))),1,owner_id);
 insert into public.trip_access(trip_id,profile_id,role,granted_by) values(t,guest,'participant',owner_id);
 insert into public.event_potluck_settings(trip_id,mode,allow_extras) values(t,'potluck',true);
 insert into public.event_potluck_items(trip_id,name,category,quantity,unit,created_by,from_list) values(t,'Pudim','Sobremesas',3,'unidades',owner_id,true) returning id into pudim;
 insert into public.event_potluck_items(trip_id,name,category,quantity,unit,created_by,from_list) values(t,'Farofa','Acompanhamentos',1,'travessa',owner_id,true) returning id into farofa;

 perform set_config('role','authenticated',true);
 -- Organizador anota pela Vó Lia (participante) e por um nome livre, vários itens de uma vez.
 result:=public.claim_potluck_for_person(t,'p-lia',null,jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',1),jsonb_build_object('item_id',farofa,'quantity',1)));
 if not exists(select 1 from jsonb_array_elements(result->'items') i, jsonb_array_elements(i->'claims') c where c->>'label'='Vó Lia' and c->>'via'='organizer' and c->>'participant_ref'='p-lia') then raise exception 'organizer claim missing: %',result; end if;
 -- Participante recém-incluído (ainda fora do snapshot): vale o nome enviado.
 perform public.claim_potluck_for_person(t,'p-new','Prima Carla',jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',1)));
 -- Limite de quantidade continua valendo.
 blocked:=false;begin perform public.claim_potluck_for_person(t,'','Outro',jsonb_build_array(jsonb_build_object('item_id',farofa,'quantity',1)));exception when others then blocked:=sqlerrm like 'not enough remaining%';end;
 if not blocked then raise exception 'organizer over-claim accepted'; end if;

 -- Só o organizador anota ou liga nomes.
 perform set_config('request.jwt.claim.sub',guest::text,true);
 blocked:=false;begin perform public.claim_potluck_for_person(t,'p-lia',null,jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',1)));exception when others then blocked:=sqlerrm='access denied';end;
 if not blocked then raise exception 'participant used organizer claim'; end if;
 result:=public.get_event_potluck(t);
 if exists(select 1 from jsonb_array_elements(result->'items') i, jsonb_array_elements(i->'claims') c where c->>'participant_ref' is not null) then raise exception 'participant_ref leaked to participant'; end if;

 -- Pelo link, "Beto" escolhe Pudim; depois o organizador o inclui como Roberto Silva (que já tinha 0) e liga o nome.
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 token:=public.get_potluck_share_link(t);
 perform set_config('role','anon',true);perform set_config('request.jwt.claim.sub','',true);
 perform public.claim_potluck_by_link(token,'','Beto',jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',1)),repeat('b',64));
 perform set_config('role','authenticated',true);perform set_config('request.jwt.claim.sub',owner_id::text,true);
 result:=public.assign_potluck_name(t,'beto','p-rob','Roberto Silva');
 if not exists(select 1 from jsonb_array_elements(result->'items') i, jsonb_array_elements(i->'claims') c where c->>'label'='Roberto Silva' and c->>'participant_ref'='p-rob' and c->>'via'='link') then raise exception 'assign failed: %',result; end if;
 -- Ligar a alguém que já tinha o mesmo item junta as quantidades (Prima Carla -> Vó Lia no Pudim: 1+1).
 result:=public.assign_potluck_name(t,'Prima Carla','p-lia','Vó Lia');
 perform set_config('role','none',true);
 select count(*) into n from public.event_potluck_claims where item_id=pudim and lower(label)='vó lia';
 if n<>1 or (select quantity from public.event_potluck_claims where item_id=pudim and lower(label)='vó lia')<>2 then raise exception 'merge failed'; end if;
 if exists(select 1 from public.event_potluck_claims where label='Prima Carla') then raise exception 'old name kept'; end if;
 if (select sum(quantity) from public.event_potluck_claims where item_id=pudim)<>3 then raise exception 'total changed'; end if;
 if has_function_privilege('anon','public.claim_potluck_for_person(uuid,text,text,jsonb)','EXECUTE') or has_function_privilege('authenticated','public.potluck_claim_named(uuid,text,text,jsonb,text,text)','EXECUTE') then raise exception 'privileges too wide'; end if;
 raise notice 'PASS: organizer claims for participants and free names, limits, organizer-only, link name assigned and merged';
end $$;
rollback;
