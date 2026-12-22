-- "Cada um leva" simplificado (decisão do Douglas, 22/12/2026): escolheu pelo
-- link, entrou no evento e no rateio automaticamente. Acaba o estado
-- intermediário "nome na lista, fora do evento" esperando o organizador
-- clicar em "Incluir no evento" um por um. Quem já é participante mantém o
-- ajuste de rateio que o organizador definiu; só quem entra agora entra
-- contribuindo. Nomes que já estavam só na lista são incluídos na aplicação.
-- Teste: supabase/tests/potluck_auto_include.sql
begin;

-- Garante a pessoa como participante do evento (contribuindo) e devolve o
-- participant_ref. Reaproveita participante/cadastro com o mesmo nome quando
-- existe; senão cria cadastro no grupo, participante e as entradas no
-- snapshot (joinedByLink, para o app do organizador incorporar no próximo
-- sync sem conflito). Quem chama já validou acesso e segura a trava do evento.
create or replace function public.potluck_auto_include(t uuid, who text, ref text) returns text
language plpgsql security definer set search_path='' as $$
declare
 g public.event_potluck_guests; snap jsonb; group_uuid uuid; owner uuid;
 member_uuid uuid; participant_uuid uuid; person_id text; existing_ref text;
begin
 if ref is not null then return ref; end if;
 select * into g from public.event_potluck_guests where trip_id=t and lower(label)=lower(who) for update;
 if g.participant_ref is not null then return g.participant_ref; end if;
 select payload into snap from public.trip_snapshots where trip_id=t for update;
 -- Já é participante com esse nome (só não escolheu o nome na lista): liga nele.
 select p->>'id' into existing_ref
 from jsonb_array_elements(case when jsonb_typeof(snap->'people')='array' then snap->'people' else '[]'::jsonb end) p
 where lower(btrim(p->>'name'))=lower(who) and coalesce((p->>'removedFromTrip')::boolean,false)=false
 limit 1;
 if existing_ref is not null then
  if g.id is not null then update public.event_potluck_guests set participant_ref=existing_ref where id=g.id; end if;
  update public.event_potluck_claims c set participant_ref=existing_ref
   from public.event_potluck_items i
   where i.id=c.item_id and i.trip_id=t and c.profile_id is null and lower(c.label)=lower(who) and c.participant_ref is null;
  return existing_ref;
 end if;
 select group_id,organizer_id into group_uuid,owner from public.trips where id=t;
 -- Cadastro salvo no grupo com o mesmo nome: reaproveita, sem duplicar.
 select id into member_uuid from public.group_members
  where group_id=group_uuid and lower(btrim(display_name))=lower(who) and active
  order by created_at limit 1;
 if member_uuid is null then
  insert into public.group_members(group_id,display_name,active,local_source_id,created_by)
  values(group_uuid,who,true,'potluck-'||gen_random_uuid()::text,owner)
  returning id into member_uuid;
 end if;
 select id,local_source_id into participant_uuid,person_id from public.trip_participants
  where trip_id=t and member_id=member_uuid and removed_at is null limit 1;
 if participant_uuid is null then
  participant_uuid:=gen_random_uuid(); person_id:=participant_uuid::text;
  insert into public.trip_participants(id,trip_id,member_id,contributes,settings,local_source_id)
  values(participant_uuid,t,member_uuid,true,
    jsonb_build_object('name',who,'contributes',true,'contributionStatus','configured','joinedByLink',true),
    person_id);
 end if;
 -- Snapshot: membro e participante entram uma vez só; revisão sobe uma vez.
 snap:=jsonb_set(snap,'{members}',
   (select coalesce(jsonb_agg(value),'[]'::jsonb)
    from jsonb_array_elements(case when jsonb_typeof(snap->'members')='array' then snap->'members' else '[]'::jsonb end) as item(value)
    where value->>'id'<>member_uuid::text)
   || jsonb_build_array(jsonb_build_object('id',member_uuid::text,'groupId',group_uuid::text,'name',who,'active',true)));
 snap:=jsonb_set(snap,'{people}',
   (select coalesce(jsonb_agg(value),'[]'::jsonb)
    from jsonb_array_elements(case when jsonb_typeof(snap->'people')='array' then snap->'people' else '[]'::jsonb end) as item(value)
    where value->>'id'<>person_id)
   || jsonb_build_array(jsonb_build_object(
     'id',person_id,'memberId',member_uuid::text,'trip',snap->'trip'->>'id','name',who,
     'participantType','adult','contributes',true,'share',1,'useAgeRule',true,
     'contributionStatus','configured','joinedByLink',true)));
 if jsonb_typeof(snap->'trip'->'contributionPlan'->'participantIds')='array'
    and not (snap->'trip'->'contributionPlan'->'participantIds' @> to_jsonb(person_id)) then
  snap:=jsonb_set(snap,'{trip,contributionPlan,participantIds}',
    (snap->'trip'->'contributionPlan'->'participantIds')||to_jsonb(person_id));
 end if;
 update public.trip_snapshots set payload=snap,revision=revision+1,updated_by=owner,updated_at=now() where trip_id=t;
 if g.id is not null then update public.event_potluck_guests set participant_ref=person_id where id=g.id; end if;
 update public.event_potluck_claims c set participant_ref=person_id
  from public.event_potluck_items i
  where i.id=c.item_id and i.trip_id=t and c.profile_id is null and lower(c.label)=lower(who) and c.participant_ref is null;
 return person_id;
end $$;

-- Em produção os nomes dos parâmetros diferem dos das migrations antigas;
-- drop + recriação (com grants refeitos no fim) em vez de create or replace.
drop function if exists public.claim_potluck_by_link(text,text,text,jsonb,text);
drop function if exists public.claim_potluck_by_guest(text,jsonb);
drop function if exists public.claim_potluck_for_person(uuid,text,text,jsonb);

-- Link do grupo: inclui no evento+rateio antes de gravar a escolha.
create function public.claim_potluck_by_link(raw_token text, person_ref text, person_name text, selections jsonb, device_key text) returns jsonb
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
 ref:=public.potluck_auto_include(t,who,ref);
 perform public.potluck_claim_named(t,ref,who,selections,'link',device);
 guest:=public.potluck_guest_issue(t,who,ref,false);
 return public.potluck_public_view(t,device,null)||case when guest is null then '{}'::jsonb else jsonb_build_object('guest_token',guest,'guest_name',who) end;
end $$;

-- Link pessoal de quem ainda estava só com o nome: inclui ao trocar a escolha.
create function public.claim_potluck_by_guest(guest_token text, selections jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare g public.event_potluck_guests:=public.potluck_guest_by_token(guest_token); s public.event_potluck_settings; ref text;
begin
 if g.id is null then raise exception 'invalid link' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(g.trip_id::text,7214));
 select * into s from public.event_potluck_settings where trip_id=g.trip_id for update;
 if s.trip_id is null or s.mode='off' then raise exception 'list disabled'; end if;
 ref:=public.potluck_auto_include(g.trip_id,g.label,g.participant_ref);
 perform public.potluck_claim_named(g.trip_id,ref,g.label,selections,'link',null);
 return public.get_potluck_by_guest(guest_token);
end $$;

-- Organizador anota por alguém: nome livre também entra no evento+rateio.
create function public.claim_potluck_for_person(target_trip uuid, person_ref text, person_name text, selections jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s public.event_potluck_settings; who text; ref text:=nullif(btrim(person_ref),''); typed text:=btrim(regexp_replace(coalesce(person_name,''),'\s+',' ','g'));
begin
 if auth.uid() is null or not public.is_trip_organizer(target_trip) then raise exception 'access denied'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_trip::text,7214));
 select * into s from public.event_potluck_settings where trip_id=target_trip for update;
 if s.trip_id is null or s.mode='off' then raise exception 'list disabled'; end if;
 who:=coalesce(case when ref is not null then public.potluck_participant_name(target_trip,ref) end,nullif(typed,''));
 if who is null or char_length(who) not between 2 and 100 then raise exception 'invalid name' using errcode='22023'; end if;
 ref:=public.potluck_auto_include(target_trip,left(who,100),ref);
 perform public.potluck_claim_named(target_trip,ref,left(who,100),selections,'organizer',null);
 return public.get_event_potluck(target_trip);
end $$;

-- Quem já estava só com o nome na lista entra agora, sem o organizador clicar um por um.
do $$
declare g record;
begin
 for g in
  select distinct on (gu.trip_id, lower(gu.label)) gu.trip_id, gu.label
  from public.event_potluck_guests gu
  where gu.participant_ref is null
    and exists(select 1 from public.event_potluck_claims c join public.event_potluck_items i on i.id=c.item_id
               where i.trip_id=gu.trip_id and c.profile_id is null and lower(c.label)=lower(gu.label))
  order by gu.trip_id, lower(gu.label), gu.created_at
 loop
  perform pg_advisory_xact_lock(hashtextextended(g.trip_id::text,7214));
  perform public.potluck_auto_include(g.trip_id,g.label,null);
 end loop;
end $$;

revoke all on function public.potluck_auto_include(uuid,text,text) from public, anon, authenticated;
revoke all on function public.claim_potluck_by_link(text,text,text,jsonb,text),
  public.claim_potluck_by_guest(text,jsonb) from public;
grant execute on function public.claim_potluck_by_link(text,text,text,jsonb,text),
  public.claim_potluck_by_guest(text,jsonb) to anon, authenticated;
revoke all on function public.claim_potluck_for_person(uuid,text,text,jsonb) from public, anon;
grant execute on function public.claim_potluck_for_person(uuid,text,text,jsonb) to authenticated;

commit;
