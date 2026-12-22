-- Ligou a conta ao cadastro: libera todos os eventos onde a pessoa já é
-- participante, respeita revogação, e evento novo depois também libera.
-- Tudo desfeito no rollback.
begin;
do $$
declare
 owner_id uuid; karina uuid; g uuid:=gen_random_uuid(); natal uuid:=gen_random_uuid();
 serra uuid:=gen_random_uuid(); outro uuid:=gen_random_uuid(); member_uuid uuid:=gen_random_uuid();
begin
 select id into owner_id from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) order by created_at limit 1;
 select id into karina from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) and id<>owner_id order by created_at limit 1;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 insert into public.travel_groups(id,owner_id,name) values(g,owner_id,'Conta libera fixture');
 insert into public.trips(id,group_id,organizer_id,name,event_type) values
  (natal,g,owner_id,'Natal fixture','celebration'),
  (serra,g,owner_id,'Viagem da Serra fixture','trip'),
  (outro,g,owner_id,'Evento revogado fixture','celebration');
 insert into public.group_members(id,group_id,display_name,active,local_source_id,created_by)
  values(member_uuid,g,'Karina',true,'karina-fixture',owner_id);
 insert into public.trip_participants(trip_id,member_id,contributes,local_source_id) values
  (natal,member_uuid,true,'p-karina-natal'),
  (serra,member_uuid,true,'p-karina-serra'),
  (outro,member_uuid,true,'p-karina-outro');
 insert into public.trip_access_revocations(trip_id,profile_id,revoked_by) values(outro,karina,owner_id);

 -- Conta ligada ao cadastro: Natal e Serra liberados, revogado continua fora.
 insert into public.member_profile_links(member_id,profile_id,status,authorized_by,linked_at)
  values(member_uuid,karina,'active',owner_id,now());
 if not exists(select 1 from public.trip_access where trip_id=natal and profile_id=karina and role='participant') then
  raise exception 'natal not granted';
 end if;
 if not exists(select 1 from public.trip_access where trip_id=serra and profile_id=karina and role='participant') then
  raise exception 'serra not granted';
 end if;
 if exists(select 1 from public.trip_access where trip_id=outro and profile_id=karina) then
  raise exception 'revoked trip granted';
 end if;

 -- Evento novo com a mesma pessoa depois da conta ligada: libera sozinho.
 insert into public.trips(id,group_id,organizer_id,name,event_type)
  values(gen_random_uuid(),g,owner_id,'Ano novo fixture','celebration');
 insert into public.trip_participants(trip_id,member_id,contributes,local_source_id)
  select id,member_uuid,true,'p-karina-ano-novo' from public.trips where name='Ano novo fixture';
 if not exists(select 1 from public.trip_access a join public.trips t on t.id=a.trip_id
   where t.name='Ano novo fixture' and a.profile_id=karina and a.role='participant') then
  raise exception 'new event not granted';
 end if;
 raise notice 'PASS: account link grants all member events, revocation respected, new event auto-granted';
end $$;
rollback;
