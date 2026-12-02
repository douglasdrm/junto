-- "Cada um leva": o organizador anota escolhas por outras pessoas (ex.: combinou no WhatsApp) e liga um
-- nome digitado no link a um participante do evento depois de incluí-lo no rateio.
-- Teste: supabase/tests/potluck_organizer_claims.sql
begin;

alter table public.event_potluck_claims drop constraint if exists event_potluck_claims_created_via_check;
alter table public.event_potluck_claims add constraint event_potluck_claims_created_via_check check (created_via in ('app','link','organizer'));
alter table public.event_potluck_claims drop constraint if exists event_potluck_claims_owner;
alter table public.event_potluck_claims add constraint event_potluck_claims_owner check (profile_id is not null or created_via in ('link','organizer'));

-- Nome de um participante ativo no snapshot do evento (ou null).
create or replace function public.potluck_participant_name(t uuid, ref text) returns text
language sql stable security definer set search_path='' as $$
  select left(p->>'name',100)
  from public.trip_snapshots s, jsonb_array_elements(case when jsonb_typeof(s.payload->'people')='array' then s.payload->'people' else '[]'::jsonb end) p
  where s.trip_id=t and p->>'id'=ref and coalesce((p->>'removedFromTrip')::boolean,false)=false and nullif(btrim(p->>'name'),'') is not null
  limit 1;
$$;

-- Núcleo comum: grava escolhas "com nome" (sem conta). Quem chama já validou acesso, nome e trava.
create or replace function public.potluck_claim_named(t uuid, ref text, who text, selections jsonb, via text, device text) returns void
language plpgsql security definer set search_path='' as $$
declare s public.event_potluck_settings; sel jsonb; i public.event_potluck_items; q numeric; others numeric;
begin
 if jsonb_typeof(selections)<>'array' or jsonb_array_length(selections) not between 1 and 30 then raise exception 'invalid selection' using errcode='22023'; end if;
 select * into s from public.event_potluck_settings where trip_id=t;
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
  values(i.id,null,q,'person',who,via,ref,device)
  on conflict (item_id,lower(label)) where profile_id is null
  do update set quantity=excluded.quantity,participant_ref=coalesce(excluded.participant_ref,public.event_potluck_claims.participant_ref),
    link_device=coalesce(excluded.link_device,public.event_potluck_claims.link_device),created_via=excluded.created_via,delivered=false;
 end loop;
 update public.event_potluck_settings set revision=revision+1 where trip_id=t;
end $$;

-- Link público: mesmas regras de antes, agora pelo núcleo comum.
create or replace function public.claim_potluck_by_link(raw_token text, person_ref text, person_name text, selections jsonb, device_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t uuid:=public.potluck_link_trip(raw_token); s public.event_potluck_settings; snap jsonb; device text:=public.potluck_device_hash(device_key);
 who text; ref text:=nullif(btrim(person_ref),'');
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
 return public.get_potluck_by_link(raw_token,device_key);
end $$;

-- Organizador anota por alguém: participante do evento (ref) ou nome livre.
create or replace function public.claim_potluck_for_person(target_trip uuid, person_ref text, person_name text, selections jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.event_potluck_settings; who text; ref text:=nullif(btrim(person_ref),''); typed text:=btrim(regexp_replace(coalesce(person_name,''),'\s+',' ','g'));
begin
 if auth.uid() is null or not public.is_trip_organizer(target_trip) then raise exception 'access denied'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_trip::text,7214));
 select * into s from public.event_potluck_settings where trip_id=target_trip for update;
 if s.trip_id is null or s.mode='off' then raise exception 'list disabled'; end if;
 -- O participante pode ter acabado de ser incluído e o snapshot ainda não chegou: vale o nome enviado.
 who:=coalesce(case when ref is not null then public.potluck_participant_name(target_trip,ref) end,nullif(typed,''));
 if who is null or char_length(who) not between 2 and 100 then raise exception 'invalid name' using errcode='22023'; end if;
 perform public.potluck_claim_named(target_trip,ref,left(who,100),selections,'organizer',null);
 return public.get_event_potluck(target_trip);
end $$;

-- Liga um nome (escolhas sem conta) a um participante; junta quantidades se ele já tinha o mesmo item.
create or replace function public.assign_potluck_name(target_trip uuid, old_label text, participant_ref text, new_label text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.event_potluck_claims; existing public.event_potluck_claims; target text:=left(btrim(regexp_replace(coalesce(new_label,''),'\s+',' ','g')),100); ref text:=nullif(btrim(participant_ref),'');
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
 update public.event_potluck_settings set revision=revision+1 where trip_id=target_trip;
 return public.get_event_potluck(target_trip);
end $$;

-- Lista do app: origem da escolha e, para o organizador, a qual participante ela está ligada.
create or replace function public.get_event_potluck(target_trip uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb; organizer boolean;
begin
 result:=public.get_event_potluck_without_companions(target_trip);
 organizer:=coalesce((result->>'organizer')::boolean,false);
 result:=result||jsonb_build_object('companions',public.get_event_companions(target_trip));
 result:=jsonb_set(result,'{items}',coalesce((select jsonb_agg(i||jsonb_build_object('claims',coalesce((select jsonb_agg(c||(
   select jsonb_build_object('companion_id',ec.companion_id,'via_link',ec.created_via='link','via',ec.created_via,
     'participant_ref',case when organizer then ec.participant_ref end) from public.event_potluck_claims ec where ec.id=(c->>'id')::uuid)
 ) from jsonb_array_elements(i->'claims') c),'[]'::jsonb))) from jsonb_array_elements(result->'items') i),'[]'::jsonb));
 return result;
end $$;

revoke all on function public.potluck_participant_name(uuid,text), public.potluck_claim_named(uuid,text,text,jsonb,text,text) from public, anon, authenticated;
revoke all on function public.claim_potluck_for_person(uuid,text,text,jsonb), public.assign_potluck_name(uuid,text,text,text), public.get_event_potluck(uuid) from public, anon;
grant execute on function public.claim_potluck_for_person(uuid,text,text,jsonb), public.assign_potluck_name(uuid,text,text,text), public.get_event_potluck(uuid) to authenticated;
revoke all on function public.claim_potluck_by_link(text,text,text,jsonb,text) from public;
grant execute on function public.claim_potluck_by_link(text,text,text,jsonb,text) to anon, authenticated;

commit;
