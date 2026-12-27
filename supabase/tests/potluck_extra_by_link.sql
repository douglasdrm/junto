-- Item fora da lista pela página pública, sem login; bloqueio de extras
-- respeitado; quem adiciona entra no evento e no rateio. Rollback no fim.
begin;
do $$
declare
 owner_id uuid; g uuid:=gen_random_uuid(); t uuid:=gen_random_uuid();
 token text; result jsonb; guest text;
begin
 select id into owner_id from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) order by created_at limit 1;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 insert into public.travel_groups(id,owner_id,name) values(g,owner_id,'Extra by link fixture');
 insert into public.trips(id,group_id,organizer_id,name,event_type) values(t,g,owner_id,'Ano Novo fixture','celebration');
 insert into public.trip_snapshots(trip_id,payload,revision,updated_by) values(t,jsonb_build_object(
   'trip',jsonb_build_object('id','local','potluckMode','potluck',
     'contributionPlan',jsonb_build_object('participantIds','[]'::jsonb)),
   'people','[]'::jsonb,'members','[]'::jsonb),1,owner_id);
 insert into public.event_potluck_settings(trip_id,mode,allow_extras) values(t,'potluck',true);
 perform set_config('role','authenticated',true);
 token:=public.get_potluck_share_link(t,false);

 -- Nome novo adiciona fora da lista: item criado, escolha gravada, no rateio.
 perform set_config('role','anon',true);perform set_config('request.jwt.claim.sub','',true);
 result:=public.add_potluck_extra_by_link(token,'','Samantha',
   jsonb_build_object('name','Pastel','category','Salgados e petiscos','quantity',1,'unit','travessa'),repeat('e',64));
 guest:=result->>'guest_token';
 perform set_config('role','none',true);
 if guest is null then raise exception 'extra by link did not issue guest token'; end if;
 if not exists(select 1 from public.event_potluck_items i
   join public.event_potluck_claims c on c.item_id=i.id
   where i.trip_id=t and i.name='Pastel' and not i.from_list and c.label='Samantha' and c.participant_ref is not null) then
  raise exception 'extra item/claim missing';
 end if;
 if not exists(select 1 from public.trip_participants tp join public.group_members gm on gm.id=tp.member_id
   where tp.trip_id=t and gm.display_name='Samantha' and tp.contributes and tp.removed_at is null) then
  raise exception 'Samantha not auto-included contributing';
 end if;
 if not (result->>'allow_extras')::boolean then raise exception 'public view missing allow_extras'; end if;

 -- Pelo link pessoal, outro extra sem repetir o nome.
 perform set_config('role','anon',true);
 perform public.add_potluck_extra_by_guest(guest,
   jsonb_build_object('name','Torta de limão','category','Sobremesas','quantity',1,'unit','un'));
 perform set_config('role','none',true);
 if not exists(select 1 from public.event_potluck_items i
   join public.event_potluck_claims c on c.item_id=i.id
   where i.trip_id=t and i.name='Torta de limão' and c.label='Samantha') then
  raise exception 'extra by guest missing';
 end if;

 -- Organizador bloqueou extras: a página pública não adiciona mais.
 update public.event_potluck_settings set allow_extras=false where trip_id=t;
 perform set_config('role','anon',true);
 begin
  perform public.add_potluck_extra_by_link(token,'','Beto',
    jsonb_build_object('name','Farofa','category','Acompanhamentos','quantity',1,'unit','travessa'),repeat('f',64));
  raise exception 'extra accepted while blocked';
 exception when others then
  if sqlerrm<>'only listed items' then raise; end if;
 end;
 perform set_config('role','none',true);
 if exists(select 1 from public.event_potluck_items where trip_id=t and name='Farofa') then
  raise exception 'blocked extra was created';
 end if;
end $$;
rollback;
