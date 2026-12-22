-- Ligou a conta ao cadastro, libera os eventos da pessoa (decisão do Douglas,
-- 22/12/2026): quem já é participante de vários eventos/viagens do mesmo
-- grupo não precisa de convite um por um. Ao ativar o vínculo conta-cadastro,
-- a conta ganha acesso de participante a todos os planejamentos onde aquele
-- cadastro já é participante ativo; ao entrar num planejamento novo depois,
-- o acesso acompanha. Acesso revogado pelo organizador continua revogado.
-- Teste: supabase/tests/account_link_grants_events.sql
begin;

create or replace function public.grant_member_event_access(member_uuid uuid, profile_uuid uuid, granter uuid)
returns void language sql security definer set search_path='' as $$
 insert into public.trip_access(trip_id,profile_id,role,granted_by)
 select tp.trip_id, profile_uuid, 'participant', granter
 from public.trip_participants tp
 where tp.member_id=member_uuid and tp.removed_at is null
   and not exists(select 1 from public.trip_access_revocations r
                  where r.trip_id=tp.trip_id and r.profile_id=profile_uuid)
 on conflict do nothing;
$$;

create or replace function public.member_link_grants_events() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.status='active' then
  perform public.grant_member_event_access(new.member_id,new.profile_id,new.authorized_by);
 end if;
 return new;
end $$;

drop trigger if exists member_link_grants_events on public.member_profile_links;
create trigger member_link_grants_events
 after insert or update of status, profile_id on public.member_profile_links
 for each row execute function public.member_link_grants_events();

create or replace function public.participant_grants_linked_account() returns trigger
language plpgsql security definer set search_path='' as $$
declare link public.member_profile_links;
begin
 if new.removed_at is null then
  select * into link from public.member_profile_links
   where member_id=new.member_id and status='active';
  if link.id is not null then
   perform public.grant_member_event_access(new.member_id,link.profile_id,link.authorized_by);
  end if;
 end if;
 return new;
end $$;

drop trigger if exists participant_grants_linked_account on public.trip_participants;
create trigger participant_grants_linked_account
 after insert or update of member_id, removed_at on public.trip_participants
 for each row execute function public.participant_grants_linked_account();

-- Quem já tinha conta ligada ganha os eventos que faltavam.
do $$
declare link record;
begin
 for link in select member_id,profile_id,authorized_by from public.member_profile_links where status='active' loop
  perform public.grant_member_event_access(link.member_id,link.profile_id,link.authorized_by);
 end loop;
end $$;

revoke all on function public.grant_member_event_access(uuid,uuid,uuid),
  public.member_link_grants_events(), public.participant_grants_linked_account()
  from public, anon, authenticated;

commit;
