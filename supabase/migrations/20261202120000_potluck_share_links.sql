-- "Cada um leva" por link: a lista pode ser aberta sem login (link enviado no WhatsApp), a pessoa marca
-- os itens e informa o nome — escolhendo um participante do evento ou digitando um nome novo.
-- Quem digita um nome novo NÃO vira participante (participantes entram no rateio); a escolha fica com o nome.
-- Teste: supabase/tests/potluck_share_links.sql
begin;

-- Um link por evento; o organizador pode gerar outro (o anterior deixa de funcionar).
create table public.event_potluck_links (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  token text not null unique check (token ~ '^[a-f0-9]{64}$'),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
alter table public.event_potluck_links enable row level security;
revoke all on public.event_potluck_links from anon, authenticated;

-- Escolhas feitas pelo link não têm conta: ficam com o nome, o participante (se escolhido) e o aparelho.
alter table public.event_potluck_claims alter column profile_id drop not null;
alter table public.event_potluck_claims add column created_via text not null default 'app' check (created_via in ('app','link'));
alter table public.event_potluck_claims add column participant_ref text check (participant_ref is null or length(participant_ref) between 1 and 100);
alter table public.event_potluck_claims add column link_device text check (link_device is null or link_device ~ '^[a-f0-9]{64}$');
alter table public.event_potluck_claims add column created_at timestamptz not null default now();
alter table public.event_potluck_claims add constraint event_potluck_claims_owner check (profile_id is not null or created_via='link');
create unique index event_potluck_claims_link_person on public.event_potluck_claims(item_id, lower(label)) where profile_id is null;
create index event_potluck_claims_created_idx on public.event_potluck_claims(created_at) where created_via='link';

-- Correção: a soma "do que os outros já escolheram" usava profile_id<>auth.uid(), que ignora escolhas
-- sem conta (profile_id nulo). Mesma função de antes, com "is distinct from".
create or replace function public.change_event_potluck_without_companions(target_trip uuid, action text, body jsonb, expected_revision bigint) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.event_potluck_settings; i public.event_potluck_items; c public.event_potluck_claims; organizer boolean; prefs jsonb; q numeric; claimed numeric; chosen_item uuid; display text;
begin
 if auth.uid() is null or not public.can_submit_trip_purchase(target_trip) then raise exception 'access denied'; end if;
 organizer:=public.is_trip_organizer(target_trip);
 select payload->'trip' into prefs from public.trip_snapshots where trip_id=target_trip;
 insert into public.event_potluck_settings(trip_id,mode,allow_extras) values(target_trip,coalesce(prefs->>'potluckMode','off'),coalesce((prefs->>'potluckAllowExtras')::boolean,true)) on conflict do nothing;
 select * into s from public.event_potluck_settings where trip_id=target_trip for update;
 if s.revision<>expected_revision then raise exception 'list changed'; end if;
 if action='settings' then
  if not organizer then raise exception 'access denied'; end if;
  update public.event_potluck_settings set mode=body->>'mode',allow_extras=(body->>'allow_extras')::boolean where trip_id=target_trip;
 elsif s.mode='off' then raise exception 'list disabled';
 elsif action in ('item','extra') then
  if action='item' and not organizer then raise exception 'access denied'; end if;
  if action='extra' and not s.allow_extras then raise exception 'only listed items'; end if;
  q:=(body->>'quantity')::numeric;
  if q is null or q<=0 or q>10000 or q<>round(q,2) then raise exception 'invalid quantity'; end if;
  chosen_item:=nullif(body->>'id','')::uuid;
  if chosen_item is not null then
   select * into i from public.event_potluck_items where id=chosen_item and trip_id=target_trip;
   if i.id is null or not organizer or action<>'item' then raise exception 'access denied'; end if;
   select coalesce(sum(quantity),0) into claimed from public.event_potluck_claims where event_potluck_claims.item_id=i.id;
   if q<claimed then raise exception 'quantity below reserved'; end if;
   update public.event_potluck_items set name=btrim(body->>'name'),category=btrim(body->>'category'),quantity=q,unit=btrim(body->>'unit'),note=coalesce(body->>'note',''),from_list=true where id=i.id;
  else
   insert into public.event_potluck_items(trip_id,name,category,quantity,unit,note,created_by,from_list) values(target_trip,btrim(body->>'name'),btrim(body->>'category'),q,btrim(body->>'unit'),coalesce(body->>'note',''),auth.uid(),action='item') returning id into chosen_item;
   if action='extra' then
    select display_name into display from public.profiles where id=auth.uid();
    insert into public.event_potluck_claims(item_id,profile_id,quantity,scope,label) values(chosen_item,auth.uid(),q,body->>'scope',left(coalesce(nullif(btrim(body->>'label'),''),display,'Participante'),100));
   end if;
  end if;
 elsif action='claim' then
  select * into i from public.event_potluck_items where id=(body->>'item_id')::uuid and trip_id=target_trip;
  if i.id is null then raise exception 'item not found'; end if;
  if not i.from_list and not s.allow_extras then raise exception 'only listed items'; end if;
  q:=(body->>'quantity')::numeric;
  if q is null or q<=0 or q>10000 or q<>round(q,2) then raise exception 'invalid quantity'; end if;
  select coalesce(sum(quantity),0) into claimed from public.event_potluck_claims where event_potluck_claims.item_id=i.id and profile_id is distinct from auth.uid();
  if claimed+q>i.quantity then raise exception 'not enough remaining'; end if;
  select display_name into display from public.profiles where id=auth.uid();
  insert into public.event_potluck_claims(item_id,profile_id,quantity,scope,label) values(i.id,auth.uid(),q,body->>'scope',left(coalesce(nullif(btrim(body->>'label'),''),display,'Participante'),100))
  on conflict(item_id,profile_id) do update set quantity=excluded.quantity,scope=excluded.scope,label=excluded.label,delivered=false;
 elsif action in ('unclaim','delivered') then
  select ec.* into c from public.event_potluck_claims ec join public.event_potluck_items ei on ei.id=ec.item_id where ec.id=(body->>'id')::uuid and ei.trip_id=target_trip;
  if c.id is null or not (organizer or c.profile_id=auth.uid()) then raise exception 'access denied'; end if;
  if action='unclaim' then delete from public.event_potluck_claims where id=c.id;
  else update public.event_potluck_claims set delivered=coalesce((body->>'delivered')::boolean,false) where id=c.id; end if;
 elsif action='delete' then
  select * into i from public.event_potluck_items where id=(body->>'id')::uuid and trip_id=target_trip;
  if i.id is null or not organizer then raise exception 'access denied'; end if;
  if exists(select 1 from public.event_potluck_claims where event_potluck_claims.item_id=i.id) then raise exception 'remove reservations first'; end if;
  delete from public.event_potluck_items where id=i.id;
 else raise exception 'unknown action'; end if;
 update public.event_potluck_settings set revision=revision+1 where trip_id=target_trip;
 return public.get_event_potluck(target_trip);
end $$;
revoke all on function public.change_event_potluck_without_companions(uuid,text,jsonb,bigint) from public,anon,authenticated;

-- Lista para o app: marca as escolhas feitas pelo link.
create or replace function public.get_event_potluck(target_trip uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.get_event_potluck_without_companions(target_trip);
 result:=result||jsonb_build_object('companions',public.get_event_companions(target_trip));
 result:=jsonb_set(result,'{items}',coalesce((select jsonb_agg(i||jsonb_build_object('claims',coalesce((select jsonb_agg(c||(
   select jsonb_build_object('companion_id',ec.companion_id,'via_link',ec.created_via='link') from public.event_potluck_claims ec where ec.id=(c->>'id')::uuid)
 ) from jsonb_array_elements(i->'claims') c),'[]'::jsonb))) from jsonb_array_elements(result->'items') i),'[]'::jsonb));
 return result;
end $$;

-- Organizador: obtém (ou troca) o link da lista.
create or replace function public.get_potluck_share_link(target_trip uuid, renew boolean default false) returns text
language plpgsql security definer set search_path='' as $$
declare value text;
begin
 if auth.uid() is null or not public.is_trip_organizer(target_trip) then raise exception 'access denied'; end if;
 if renew then delete from public.event_potluck_links where trip_id=target_trip; end if;
 select token into value from public.event_potluck_links where trip_id=target_trip;
 if value is null then
  value:=encode(extensions.gen_random_bytes(32),'hex');
  insert into public.event_potluck_links(trip_id,token,created_by) values(target_trip,value,auth.uid());
 end if;
 return value;
end $$;

create or replace function public.potluck_link_trip(raw_token text) returns uuid
language sql stable security definer set search_path='' as $$
  select l.trip_id from public.event_potluck_links l
  where raw_token ~ '^[a-f0-9]{64}$' and l.token=raw_token;
$$;

create or replace function public.potluck_device_hash(device_key text) returns text
language sql immutable set search_path='' as $$
  select case when device_key ~ '^[a-f0-9]{64}$' then encode(extensions.digest(device_key,'sha256'),'hex') end;
$$;

-- Página pública da lista: só nomes, itens e quem leva o quê. Sem e-mails, telefones, valores ou ids de conta.
create or replace function public.get_potluck_by_link(raw_token text, device_key text default null) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare t uuid:=public.potluck_link_trip(raw_token); s public.event_potluck_settings; snap jsonb; device text:=public.potluck_device_hash(device_key);
begin
 if t is null then return jsonb_build_object('status','invalid'); end if;
 select * into s from public.event_potluck_settings where trip_id=t;
 select payload into snap from public.trip_snapshots where trip_id=t;
 if coalesce(s.mode,snap->'trip'->>'potluckMode','off')='off' then return jsonb_build_object('status','closed','name',(select name from public.trips where id=t)); end if;
 return jsonb_build_object(
  'status','open',
  'name',(select name from public.trips where id=t),
  'date',coalesce(nullif(snap->'trip'->>'eventDate',''),nullif(snap->'trip'->>'start','')),
  'revision',coalesce(s.revision,1),
  'people',coalesce((select jsonb_agg(jsonb_build_object('ref',p->>'id','name',left(p->>'name',100)) order by lower(p->>'name'))
     from jsonb_array_elements(case when jsonb_typeof(snap->'people')='array' then snap->'people' else '[]'::jsonb end) p
     where coalesce((p->>'removedFromTrip')::boolean,false)=false and nullif(btrim(p->>'name'),'') is not null),'[]'::jsonb),
  'items',coalesce((select jsonb_agg(jsonb_build_object(
     'id',i.id,'name',i.name,'category',i.category,'quantity',i.quantity,'unit',i.unit,'note',i.note,
     'can_choose',i.from_list or coalesce(s.allow_extras,true),
     'remaining',greatest(0,i.quantity-coalesce((select sum(c.quantity) from public.event_potluck_claims c where c.item_id=i.id),0)),
     'claims',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'label',c.label,'quantity',c.quantity,'mine',device is not null and c.link_device=device) order by c.created_at,c.id)
        from public.event_potluck_claims c where c.item_id=i.id),'[]'::jsonb)
   ) order by i.created_at,i.id) from public.event_potluck_items i where i.trip_id=t),'[]'::jsonb));
end $$;

create or replace function public.claim_potluck_by_link(raw_token text, person_ref text, person_name text, selections jsonb, device_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t uuid:=public.potluck_link_trip(raw_token); s public.event_potluck_settings; snap jsonb; device text:=public.potluck_device_hash(device_key);
 who text; ref text:=nullif(btrim(person_ref),''); sel jsonb; i public.event_potluck_items; q numeric; others numeric;
begin
 if t is null then raise exception 'invalid link' using errcode='42501'; end if;
 if device is null then raise exception 'invalid device' using errcode='22023'; end if;
 if jsonb_typeof(selections)<>'array' or jsonb_array_length(selections) not between 1 and 30 then raise exception 'invalid selection' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(t::text,7214));
 select * into s from public.event_potluck_settings where trip_id=t for update;
 select payload into snap from public.trip_snapshots where trip_id=t;
 if coalesce(s.mode,snap->'trip'->>'potluckMode','off')='off' then raise exception 'list disabled'; end if;
 if ref is not null then
  select left(p->>'name',100) into who from jsonb_array_elements(case when jsonb_typeof(snap->'people')='array' then snap->'people' else '[]'::jsonb end) p
   where p->>'id'=ref and coalesce((p->>'removedFromTrip')::boolean,false)=false;
  if who is null then raise exception 'unknown person' using errcode='22023'; end if;
 else
  who:=btrim(regexp_replace(coalesce(person_name,''),'\s+',' ','g'));
  if char_length(who) not between 2 and 60 then raise exception 'invalid name' using errcode='22023'; end if;
 end if;
 if (select count(*) from public.event_potluck_claims c join public.event_potluck_items ei on ei.id=c.item_id
     where ei.trip_id=t and c.created_via='link' and c.created_at>now()-interval '10 minutes')>=200 then
  raise exception 'too many requests' using errcode='54000';
 end if;
 for sel in select * from jsonb_array_elements(selections) loop
  select * into i from public.event_potluck_items where id=nullif(sel->>'item_id','')::uuid and trip_id=t;
  if i.id is null then raise exception 'item not found'; end if;
  if not i.from_list and not coalesce(s.allow_extras,true) then raise exception 'only listed items'; end if;
  q:=(sel->>'quantity')::numeric;
  if q is null or q<=0 or q>10000 or q<>round(q,2) then raise exception 'invalid quantity'; end if;
  select coalesce(sum(quantity),0) into others from public.event_potluck_claims c
   where c.item_id=i.id and not (c.profile_id is null and lower(c.label)=lower(who));
  if others+q>i.quantity then raise exception 'not enough remaining: %',i.name; end if;
  insert into public.event_potluck_claims(item_id,profile_id,quantity,scope,label,created_via,participant_ref,link_device)
  values(i.id,null,q,'person',who,'link',ref,device)
  on conflict (item_id,lower(label)) where profile_id is null
  do update set quantity=excluded.quantity,participant_ref=excluded.participant_ref,link_device=excluded.link_device,delivered=false;
 end loop;
 insert into public.event_potluck_settings(trip_id,mode,allow_extras,revision) values(t,coalesce(snap->'trip'->>'potluckMode','potluck'),true,1)
 on conflict (trip_id) do update set revision=public.event_potluck_settings.revision+1;
 return public.get_potluck_by_link(raw_token,device_key);
end $$;

-- Desistir pelo link: só escolhas feitas pelo link, no mesmo aparelho.
create or replace function public.unclaim_potluck_by_link(raw_token text, claim_id uuid, device_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t uuid:=public.potluck_link_trip(raw_token); device text:=public.potluck_device_hash(device_key); removed uuid;
begin
 if t is null then raise exception 'invalid link' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(t::text,7214));
 delete from public.event_potluck_claims c using public.event_potluck_items i
  where c.id=claim_id and i.id=c.item_id and i.trip_id=t and c.created_via='link' and device is not null and c.link_device=device
  returning c.id into removed;
 if removed is null then raise exception 'access denied' using errcode='42501'; end if;
 update public.event_potluck_settings set revision=revision+1 where trip_id=t;
 return public.get_potluck_by_link(raw_token,device_key);
end $$;

revoke all on function public.potluck_link_trip(text), public.potluck_device_hash(text) from public, anon, authenticated;
revoke all on function public.get_event_potluck(uuid), public.get_potluck_share_link(uuid,boolean) from public, anon;
grant execute on function public.get_event_potluck(uuid), public.get_potluck_share_link(uuid,boolean) to authenticated;
revoke all on function public.get_potluck_by_link(text,text), public.claim_potluck_by_link(text,text,text,jsonb,text), public.unclaim_potluck_by_link(text,uuid,text) from public;
grant execute on function public.get_potluck_by_link(text,text), public.claim_potluck_by_link(text,text,text,jsonb,text), public.unclaim_potluck_by_link(text,uuid,text) to anon, authenticated;

commit;
