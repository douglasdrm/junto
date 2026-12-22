-- Escolheu pelo link, entrou no evento e no rateio; nome repetido não duplica;
-- cadastro salvo com o mesmo nome é reaproveitado. Tudo desfeito no rollback.
begin;
do $$
declare
 owner_id uuid; g uuid:=gen_random_uuid(); t uuid:=gen_random_uuid();
 token text; result jsonb; pudim uuid; rev_before bigint; people_count int;
begin
 select id into owner_id from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) order by created_at limit 1;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 insert into public.travel_groups(id,owner_id,name) values(g,owner_id,'Auto include fixture');
 insert into public.trips(id,group_id,organizer_id,name,event_type) values(t,g,owner_id,'Natal fixture','celebration');
 insert into public.trip_snapshots(trip_id,payload,revision,updated_by) values(t,jsonb_build_object(
   'trip',jsonb_build_object('id','local','potluckMode','potluck',
     'contributionPlan',jsonb_build_object('participantIds','[]'::jsonb)),
   'people','[]'::jsonb,'members','[]'::jsonb),1,owner_id);
 insert into public.event_potluck_settings(trip_id,mode,allow_extras) values(t,'potluck',true);
 insert into public.event_potluck_items(trip_id,name,category,quantity,unit,created_by,from_list)
  values(t,'Pudim','Sobremesas',5,'un',owner_id,true) returning id into pudim;
 -- Cadastro salvo no grupo, ainda fora do evento.
 insert into public.group_members(group_id,display_name,active,local_source_id,created_by)
  values(g,'Tia Cris',true,'saved-cris',owner_id);
 perform set_config('role','authenticated',true);
 token:=public.get_potluck_share_link(t,false);

 -- Nome novo pelo link: vira participante contribuindo, no snapshot e no plano.
 perform set_config('role','anon',true);perform set_config('request.jwt.claim.sub','',true);
 result:=public.claim_potluck_by_link(token,'','Beto',jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',1)),repeat('b',64));
 perform set_config('role','none',true);
 if not exists(select 1 from public.trip_participants tp join public.group_members gm on gm.id=tp.member_id
   where tp.trip_id=t and gm.display_name='Beto' and tp.contributes and tp.removed_at is null) then
  raise exception 'Beto not auto-included contributing';
 end if;
 if not exists(select 1 from public.trip_snapshots s, jsonb_array_elements(s.payload->'people') p
   where s.trip_id=t and p->>'name'='Beto' and (p->>'contributes')::boolean and (p->>'joinedByLink')::boolean) then
  raise exception 'Beto missing from snapshot people';
 end if;
 if not exists(select 1 from public.event_potluck_guests gu where gu.trip_id=t and gu.label='Beto' and gu.participant_ref is not null) then
  raise exception 'guest not linked to participant';
 end if;
 if not exists(select 1 from public.event_potluck_claims c where c.item_id=pudim and c.label='Beto' and c.participant_ref is not null) then
  raise exception 'claim not linked to participant';
 end if;

 -- Escolher de novo com o mesmo nome não duplica participante nem sobe revisão à toa.
 select revision into rev_before from public.trip_snapshots where trip_id=t;
 perform set_config('role','anon',true);
 perform public.claim_potluck_by_link(token,'','beto',jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',2)),repeat('c',64));
 perform set_config('role','none',true);
 select count(*) into people_count from public.trip_participants tp join public.group_members gm on gm.id=tp.member_id
  where tp.trip_id=t and lower(gm.display_name)='beto' and tp.removed_at is null;
 if people_count<>1 then raise exception 'duplicate participant: %',people_count; end if;
 if (select revision from public.trip_snapshots where trip_id=t)<>rev_before then
  raise exception 'repeat claim bumped snapshot revision';
 end if;

 -- Nome igual ao cadastro salvo: reaproveita o cadastro, sem criar outro.
 perform set_config('role','anon',true);
 perform public.claim_potluck_by_link(token,'','Tia Cris',jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',1)),repeat('d',64));
 perform set_config('role','none',true);
 if (select count(*) from public.group_members where group_id=g and lower(display_name)='tia cris')<>1 then
  raise exception 'saved member duplicated';
 end if;
 if not exists(select 1 from public.trip_participants tp join public.group_members gm on gm.id=tp.member_id
   where tp.trip_id=t and gm.local_source_id='saved-cris' and tp.contributes) then
  raise exception 'saved member not included contributing';
 end if;
 raise notice 'PASS: potluck claim auto-includes in event and rateio, no duplicates, saved member reused';
end $$;
rollback;
