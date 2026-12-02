-- "Cada um leva": link pessoal de quem escolheu pela lista e pedido para participar do evento.
-- Quem escolhe pelo link do grupo recebe um link só seu: de qualquer celular vê, troca e desiste do que vai levar.
-- Pelo link pessoal, quem tem conta no Juntô pede para participar do evento; o organizador aprova,
-- escolhe o cadastro (e se entra no rateio) e a conta fica ligada a esse participante.
-- Teste: supabase/tests/potluck_guest_links.sql
begin;

-- Uma pessoa "sem conta" da lista = um nome no evento (as escolhas sem conta já são únicas por nome).
create table public.event_potluck_guests (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 100),
  token_hash text unique check (token_hash ~ '^[a-f0-9]{64}$'),
  participant_ref text check (participant_ref is null or length(participant_ref) between 1 and 100),
  join_status text not null default 'none' check (join_status in ('none','requested','approved','rejected')),
  requested_by uuid references public.profiles(id) on delete set null,
  requested_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index event_potluck_guests_name on public.event_potluck_guests(trip_id, lower(label));
alter table public.event_potluck_guests enable row level security;
revoke all on public.event_potluck_guests from public, anon, authenticated;

create or replace function public.potluck_guest_by_token(raw_token text) returns public.event_potluck_guests
language sql stable security definer set search_path='' as $$
  select g.* from public.event_potluck_guests g
  where raw_token ~ '^[a-f0-9]{64}$' and g.token_hash=encode(extensions.digest(raw_token,'sha256'),'hex');
$$;

-- Garante o registro da pessoa; devolve um token novo só quando ela ainda não tinha link pessoal.
create or replace function public.potluck_guest_issue(t uuid, who text, ref text, renew boolean) returns text
language plpgsql security definer set search_path='' as $$
declare g public.event_potluck_guests; raw text;
begin
 select * into g from public.event_potluck_guests where trip_id=t and lower(label)=lower(who) for update;
 if g.id is null then
  insert into public.event_potluck_guests(trip_id,label,participant_ref) values(t,who,ref) returning * into g;
 elsif ref is not null and g.participant_ref is null then
  update public.event_potluck_guests set participant_ref=ref where id=g.id;
 end if;
 if g.token_hash is not null and not renew then return null; end if;
 raw:=encode(extensions.gen_random_bytes(32),'hex');
 update public.event_potluck_guests set token_hash=encode(extensions.digest(raw,'sha256'),'hex') where id=g.id;
 return raw;
end $$;

-- Vista pública da lista (link do grupo ou link pessoal). "mine": escolhas deste aparelho ou desta pessoa.
create or replace function public.potluck_public_view(t uuid, device text, who text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s public.event_potluck_settings; snap jsonb;
begin
 select * into s from public.event_potluck_settings where trip_id=t;
 select payload into snap from public.trip_snapshots where trip_id=t;
 if coalesce(s.mode,snap->'trip'->>'potluckMode','off')='off' then return jsonb_build_object('status','closed','name',(select name from public.trips where id=t)); end if;
 return jsonb_build_object(
  'status','open',
  'name',(select name from public.trips where id=t),
  'date',coalesce(nullif(snap->'trip'->>'eventDate',''),nullif(snap->'trip'->>'start','')),
  'revision',coalesce(s.revision,1),
  'categories',to_jsonb(s.categories),
  'people',coalesce((select jsonb_agg(jsonb_build_object('ref',p->>'id','name',left(p->>'name',100)) order by lower(p->>'name'))
     from jsonb_array_elements(case when jsonb_typeof(snap->'people')='array' then snap->'people' else '[]'::jsonb end) p
     where coalesce((p->>'removedFromTrip')::boolean,false)=false and nullif(btrim(p->>'name'),'') is not null),'[]'::jsonb),
  'items',coalesce((select jsonb_agg(jsonb_build_object(
     'id',i.id,'name',i.name,'category',i.category,'quantity',i.quantity,'unit',i.unit,'note',i.note,
     'can_choose',i.from_list or coalesce(s.allow_extras,true),
     'remaining',greatest(0,i.quantity-coalesce((select sum(c.quantity) from public.event_potluck_claims c where c.item_id=i.id),0)),
     'claims',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'label',c.label,'quantity',c.quantity,
        'mine',(device is not null and c.link_device=device) or (who is not null and c.profile_id is null and lower(c.label)=lower(who))) order by c.created_at,c.id)
        from public.event_potluck_claims c where c.item_id=i.id),'[]'::jsonb)
   ) order by i.created_at,i.id) from public.event_potluck_items i where i.trip_id=t),'[]'::jsonb));
end $$;

create or replace function public.get_potluck_by_link(raw_token text, device_key text default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare t uuid:=public.potluck_link_trip(raw_token);
begin
 if t is null then return jsonb_build_object('status','invalid'); end if;
 return public.potluck_public_view(t,public.potluck_device_hash(device_key),null);
end $$;

-- Link do grupo: grava as escolhas e, na primeira vez desse nome, devolve o link pessoal (guest_token).
create or replace function public.claim_potluck_by_link(raw_token text, person_ref text, person_name text, selections jsonb, device_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t uuid:=public.potluck_link_trip(raw_token); s public.event_potluck_settings; snap jsonb; device text:=public.potluck_device_hash(device_key);
 who text; ref text:=nullif(btrim(person_ref),''); guest text;
begin
 if t is null then raise exception 'invalid link' using errcode='42501'; end if;
 if device is null then raise exception 'invalid device' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(t::text,7214));
 select * into s from public.event_potluck_settings where trip_id=t for update;
 select payload into snap from public.trip_snapshots where trip_id=t;
 if coalesce(s.mode,snap->'trip'->>'potluckMode','off')='off' then raise exception 'list disabled'; end if;
 if s.trip_id is null then
  insert into public.event_potluck_settings(trip_id,mode,allow_extras) values(t,coalesce(snap->'trip'->>'potluckMode','potluck'),true);
 end if;
 if ref is not null then
  who:=public.potluck_participant_name(t,ref);
  if who is null then raise exception 'unknown person' using errcode='22023'; end if;
 else
  who:=btrim(regexp_replace(coalesce(person_name,''),'\s+',' ','g'));
  if char_length(who) not between 2 and 60 then raise exception 'invalid name' using errcode='22023'; end if;
 end if;
 if (select count(*) from public.event_potluck_claims c join public.event_potluck_items ei on ei.id=c.item_id
     where ei.trip_id=t and c.created_via='link' and c.created_at>now()-interval '10 minutes')>=200 then
  raise exception 'too many requests' using errcode='54000';
 end if;
 perform public.potluck_claim_named(t,ref,who,selections,'link',device);
 guest:=public.potluck_guest_issue(t,who,ref,false);
 return public.potluck_public_view(t,device,null)||case when guest is null then '{}'::jsonb else jsonb_build_object('guest_token',guest,'guest_name',who) end;
end $$;

-- Link pessoal: a lista com as escolhas da pessoa e a situação do pedido para participar.
create or replace function public.get_potluck_by_guest(guest_token text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare g public.event_potluck_guests:=public.potluck_guest_by_token(guest_token);
begin
 if g.id is null then return jsonb_build_object('status','invalid'); end if;
 return public.potluck_public_view(g.trip_id,null,g.label)||jsonb_build_object('guest',jsonb_build_object(
   'name',g.label,'join_status',g.join_status,'in_event',g.participant_ref is not null,
   'member',auth.uid() is not null and exists(select 1 from public.trip_access a where a.trip_id=g.trip_id and a.profile_id=auth.uid())));
end $$;

create or replace function public.claim_potluck_by_guest(guest_token text, selections jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare g public.event_potluck_guests:=public.potluck_guest_by_token(guest_token); s public.event_potluck_settings;
begin
 if g.id is null then raise exception 'invalid link' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(g.trip_id::text,7214));
 select * into s from public.event_potluck_settings where trip_id=g.trip_id for update;
 if s.trip_id is null or s.mode='off' then raise exception 'list disabled'; end if;
 perform public.potluck_claim_named(g.trip_id,g.participant_ref,g.label,selections,'link',null);
 return public.get_potluck_by_guest(guest_token);
end $$;

create or replace function public.unclaim_potluck_by_guest(guest_token text, claim_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare g public.event_potluck_guests:=public.potluck_guest_by_token(guest_token); removed uuid;
begin
 if g.id is null then raise exception 'invalid link' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(g.trip_id::text,7214));
 delete from public.event_potluck_claims c using public.event_potluck_items i
  where c.id=claim_id and i.id=c.item_id and i.trip_id=g.trip_id and c.profile_id is null and lower(c.label)=lower(g.label)
  returning c.id into removed;
 if removed is null then raise exception 'access denied' using errcode='42501'; end if;
 update public.event_potluck_settings set revision=revision+1 where trip_id=g.trip_id;
 return public.get_potluck_by_guest(guest_token);
end $$;

-- Pedido para participar: conta confirmada, pelo link pessoal. O organizador aprova depois.
create or replace function public.request_potluck_join(guest_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare g public.event_potluck_guests:=public.potluck_guest_by_token(guest_token);
begin
 if not public.is_registered_user() or not exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null) then raise exception 'confirmed account required'; end if;
 if g.id is null then raise exception 'invalid link' using errcode='42501'; end if;
 if exists(select 1 from public.trip_access where trip_id=g.trip_id and profile_id=auth.uid()) then return jsonb_build_object('status','member','trip_id',g.trip_id); end if;
 if exists(select 1 from public.trip_access_revocations where trip_id=g.trip_id and profile_id=auth.uid()) then raise exception 'access denied' using errcode='42501'; end if;
 select * into g from public.event_potluck_guests where id=g.id for update;
 if g.join_status='requested' and g.requested_by is distinct from auth.uid() then raise exception 'link already requested'; end if;
 update public.event_potluck_guests set requested_by=auth.uid(),requested_at=now(),join_status='requested' where id=g.id;
 return jsonb_build_object('status','requested','name',(select name from public.trips where id=g.trip_id));
end $$;

-- Organizador aprova (ligando a conta ao participante já incluído no evento) ou recusa.
create or replace function public.review_potluck_join(target_trip uuid, guest_id uuid, approve boolean, local_participant_id text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare g public.event_potluck_guests; participant public.trip_participants%rowtype; existing_profile uuid;
begin
 if auth.uid() is null or not public.is_trip_organizer(target_trip) then raise exception 'access denied'; end if;
 select * into g from public.event_potluck_guests where id=guest_id and trip_id=target_trip for update;
 if g.id is null or g.join_status<>'requested' or g.requested_by is null then raise exception 'request unavailable'; end if;
 if not approve then
  update public.event_potluck_guests set join_status='rejected' where id=g.id;
  return public.get_event_potluck(target_trip);
 end if;
 if not exists(select 1 from auth.users where id=g.requested_by and email_confirmed_at is not null and not coalesce(is_anonymous,false)) then raise exception 'confirmed account required'; end if;
 select * into participant from public.trip_participants where trip_id=target_trip and local_source_id=local_participant_id and removed_at is null for update;
 if participant.id is null then raise exception 'participant not found'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_trip::text||':'||g.requested_by::text,0));
 perform 1 from public.group_members where id=participant.member_id for update;
 select profile_id into existing_profile from public.member_profile_links where member_id=participant.member_id;
 if existing_profile is not null and existing_profile<>g.requested_by then raise exception 'participant already linked'; end if;
 if exists(select 1 from public.trip_participants tp join public.member_profile_links mpl on mpl.member_id=tp.member_id where tp.trip_id=target_trip and tp.removed_at is null and tp.member_id<>participant.member_id and mpl.profile_id=g.requested_by and mpl.status='active') then raise exception 'account already linked to another participant'; end if;
 insert into public.member_profile_links(member_id,profile_id,status,authorized_by,linked_at) values(participant.member_id,g.requested_by,'active',auth.uid(),now())
  on conflict(member_id) do update set status='active',authorized_by=excluded.authorized_by,linked_at=excluded.linked_at;
 delete from public.trip_access_revocations where trip_id=target_trip and profile_id=g.requested_by;
 insert into public.trip_access(trip_id,profile_id,role,granted_by) values(target_trip,g.requested_by,'participant',auth.uid()) on conflict do nothing;
 update public.event_potluck_guests set join_status='approved',participant_ref=local_participant_id where id=g.id;
 return public.get_event_potluck(target_trip);
end $$;

-- Organizador gera (ou renova) o link pessoal de alguém que está na lista só com o nome.
create or replace function public.potluck_guest_link(target_trip uuid, person_label text) returns text
language plpgsql security definer set search_path='' as $$
declare who text;
begin
 if auth.uid() is null or not public.is_trip_organizer(target_trip) then raise exception 'access denied'; end if;
 select c.label into who from public.event_potluck_claims c join public.event_potluck_items i on i.id=c.item_id
  where i.trip_id=target_trip and c.profile_id is null and lower(c.label)=lower(btrim(person_label)) limit 1;
 if who is null then raise exception 'person not found'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_trip::text,7214));
 return public.potluck_guest_issue(target_trip,who,null,true);
end $$;

-- Ligar um nome a um participante também atualiza o registro da pessoa (o link pessoal continua valendo).
create or replace function public.assign_potluck_name(target_trip uuid, old_label text, participant_ref text, new_label text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.event_potluck_claims; existing public.event_potluck_claims; target text:=left(btrim(regexp_replace(coalesce(new_label,''),'\s+',' ','g')),100); ref text:=nullif(btrim(participant_ref),'');
 old_guest public.event_potluck_guests; new_guest public.event_potluck_guests;
begin
 if auth.uid() is null or not public.is_trip_organizer(target_trip) then raise exception 'access denied'; end if;
 if ref is null or char_length(target)<2 or nullif(btrim(old_label),'') is null then raise exception 'invalid name' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_trip::text,7214));
 for c in select ec.* from public.event_potluck_claims ec join public.event_potluck_items ei on ei.id=ec.item_id
          where ei.trip_id=target_trip and ec.profile_id is null and lower(ec.label)=lower(btrim(old_label)) for update of ec loop
  select * into existing from public.event_potluck_claims where item_id=c.item_id and profile_id is null and lower(label)=lower(target) and id<>c.id;
  if existing.id is not null then
   update public.event_potluck_claims set quantity=existing.quantity+c.quantity,participant_ref=ref where id=existing.id;
   delete from public.event_potluck_claims where id=c.id;
  else
   update public.event_potluck_claims set label=target,participant_ref=ref where id=c.id;
  end if;
 end loop;
 select * into old_guest from public.event_potluck_guests where trip_id=target_trip and lower(label)=lower(btrim(old_label)) for update;
 select * into new_guest from public.event_potluck_guests where trip_id=target_trip and lower(label)=lower(target) and id is distinct from old_guest.id for update;
 if old_guest.id is not null and new_guest.id is not null then
  -- Já existia registro com o novo nome: ele fica, herdando o link e o pedido de quem foi ligado.
  delete from public.event_potluck_guests where id=old_guest.id;
  update public.event_potluck_guests set participant_ref=ref,
    token_hash=coalesce(new_guest.token_hash,old_guest.token_hash),
    join_status=case when new_guest.join_status='none' then old_guest.join_status else new_guest.join_status end,
    requested_by=coalesce(new_guest.requested_by,old_guest.requested_by),requested_at=coalesce(new_guest.requested_at,old_guest.requested_at)
   where id=new_guest.id;
 elsif old_guest.id is not null then
  update public.event_potluck_guests set label=target,participant_ref=ref where id=old_guest.id;
 elsif new_guest.id is not null then
  update public.event_potluck_guests set participant_ref=ref where id=new_guest.id;
 end if;
 update public.event_potluck_settings set revision=revision+1 where trip_id=target_trip;
 return public.get_event_potluck(target_trip);
end $$;

-- Lista do app: pedidos para participar (só organizador).
create or replace function public.get_event_potluck(target_trip uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb; organizer boolean;
begin
 result:=public.get_event_potluck_without_companions(target_trip);
 organizer:=coalesce((result->>'organizer')::boolean,false);
 result:=result||jsonb_build_object('companions',public.get_event_companions(target_trip),
   'categories',(select to_jsonb(s.categories) from public.event_potluck_settings s where s.trip_id=target_trip),
   'join_requests',case when organizer then coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'label',g.label,'participant_ref',g.participant_ref,
       'requester_name',p.display_name,'requester_email',u.email,'requested_at',g.requested_at) order by g.requested_at)
     from public.event_potluck_guests g left join public.profiles p on p.id=g.requested_by left join auth.users u on u.id=g.requested_by
     where g.trip_id=target_trip and g.join_status='requested'),'[]'::jsonb) else '[]'::jsonb end);
 result:=jsonb_set(result,'{items}',coalesce((select jsonb_agg(i||jsonb_build_object('claims',coalesce((select jsonb_agg(c||(
   select jsonb_build_object('companion_id',ec.companion_id,'via_link',ec.created_via='link','via',ec.created_via,
     'participant_ref',case when organizer then ec.participant_ref end) from public.event_potluck_claims ec where ec.id=(c->>'id')::uuid)
 ) from jsonb_array_elements(i->'claims') c),'[]'::jsonb))) from jsonb_array_elements(result->'items') i),'[]'::jsonb));
 return result;
end $$;

revoke all on function public.potluck_guest_by_token(text), public.potluck_guest_issue(uuid,text,text,boolean), public.potluck_public_view(uuid,text,text) from public, anon, authenticated;
revoke all on function public.get_potluck_by_link(text,text), public.claim_potluck_by_link(text,text,text,jsonb,text),
  public.get_potluck_by_guest(text), public.claim_potluck_by_guest(text,jsonb), public.unclaim_potluck_by_guest(text,uuid) from public;
grant execute on function public.get_potluck_by_link(text,text), public.claim_potluck_by_link(text,text,text,jsonb,text),
  public.get_potluck_by_guest(text), public.claim_potluck_by_guest(text,jsonb), public.unclaim_potluck_by_guest(text,uuid) to anon, authenticated;
revoke all on function public.request_potluck_join(text), public.review_potluck_join(uuid,uuid,boolean,text), public.potluck_guest_link(uuid,text),
  public.assign_potluck_name(uuid,text,text,text), public.get_event_potluck(uuid) from public, anon;
grant execute on function public.request_potluck_join(text), public.review_potluck_join(uuid,uuid,boolean,text), public.potluck_guest_link(uuid,text),
  public.assign_potluck_name(uuid,text,text,text), public.get_event_potluck(uuid) to authenticated;

commit;
