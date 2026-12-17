-- Listagem leve: metadados sem payload, detalhes só para organizador, isolamento entre contas.
-- Tudo é desfeito no rollback.
begin;
do $$
declare
 owner_id uuid; guest uuid; outsider uuid;
 g uuid:=gen_random_uuid(); g2 uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid();
 result jsonb; item jsonb;
begin
 select id into owner_id from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) order by created_at limit 1;
 select id into guest from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) and id<>owner_id order by created_at limit 1;
 select id into outsider from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) and id not in (owner_id,guest) order by created_at limit 1;
 if outsider is null then raise exception 'test needs three confirmed accounts'; end if;

 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 insert into public.travel_groups(id,owner_id,name) values(g,owner_id,'Directory fixture');
 insert into public.trips(id,group_id,organizer_id,name,event_type) values(t,g,owner_id,'Nome da tabela','trip');
 insert into public.trip_snapshots(trip_id,payload,revision,updated_by) values(t,jsonb_build_object(
   'trip',jsonb_build_object('id','local-1','name','Natal em família','eventType','event','region','Guaratiba',
     'eventDate','2026-12-24','eventStartTime','19:00','coverImage','data:image/jpeg;base64,AAAA'),
   'people',jsonb_build_array(
     jsonb_build_object('id','p1'),jsonb_build_object('id','p2'),
     jsonb_build_object('id','p3','removedFromTrip',true)),
   'payments',jsonb_build_array(jsonb_build_object('id','pay1','amountCents',1000))),7,owner_id);
 -- Planejamento de outra conta, sem acesso para o dono.
 insert into public.travel_groups(id,owner_id,name) values(g2,guest,'Directory fixture guest');
 insert into public.trips(id,group_id,organizer_id,name) values(t2,g2,guest,'Alheio');
 insert into public.trip_snapshots(trip_id,payload,revision,updated_by) values(t2,'{"trip":{"name":"Alheio"}}'::jsonb,1,guest);
 insert into public.trip_access(trip_id,profile_id,role,granted_by) values(t,guest,'participant',owner_id);

 perform set_config('role','authenticated',true);

 -- Organizador: nome/tipo do snapshot, detalhes do cartão, contagem sem removidos, sem payload.
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 result:=public.list_my_planning_directory();
 if jsonb_array_length(result)<>1 then raise exception 'owner should see exactly one planning: %',result; end if;
 item:=result->0;
 if item->>'role'<>'organizer' or item->>'name'<>'Natal em família' or item->>'event_type'<>'celebration'
    or (item->>'revision')::bigint<>7 or (item->>'participantCount')::int<>2
    or item->'details'->>'region'<>'Guaratiba' or item->'details'->>'eventDate'<>'2026-12-24'
    or item ? 'payload' or item ? 'people' or item ? 'payments'
 then raise exception 'organizer directory item wrong: %',item; end if;

 -- Participante: vê o planejamento, mas sem detalhes nem contagem (como antes).
 perform set_config('request.jwt.claim.sub',guest::text,true);
 result:=public.list_my_planning_directory();
 select x into item from jsonb_array_elements(result) x where x->>'trip_id'=t::text;
 if item is null or item->>'role'<>'participant' or item->>'name'<>'Nome da tabela'
    or item->'details'<>'null'::jsonb or item->'participantCount'<>'null'::jsonb
 then raise exception 'participant directory item wrong: %',item; end if;

 -- Sem acesso: nada vaza. Anônimo não executa.
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 result:=public.list_my_planning_directory();
 if jsonb_array_length(result)<>0 then raise exception 'directory leaked to outsider: %',result; end if;
 perform set_config('role','none',true);
 if has_function_privilege('anon','public.list_my_planning_directory()','EXECUTE') then
   raise exception 'anon can execute planning directory';
 end if;
 raise notice 'PASS: planning directory metadata only, organizer details, participant without details, isolation';
end $$;
rollback;
