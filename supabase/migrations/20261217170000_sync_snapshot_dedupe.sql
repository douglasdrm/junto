-- Sync enxuto (pacote 3 da organização, 17/12/2026): dedupe no servidor.
-- Antes, todo save() reenviava o bundle inteiro e sync_trip_snapshot gravava,
-- subia a revisão e rodava os loops de membros/participantes mesmo sem
-- nenhuma mudança de conteúdo (exportedAt sempre difere). Agora, conteúdo
-- igual ao salvo retorna a revisão atual sem escrever. O front também faz
-- dedupe por hash antes de chamar; esta é a rede de segurança para clientes
-- antigos e abas divergentes. Corpo idêntico ao de
-- 20261029142436_shared_trip_departure_settings.sql, mais o retorno cedo.
-- Teste: supabase/tests/sync_dedupe.sql
begin;

create or replace function public.sync_trip_snapshot(target_trip uuid, new_payload jsonb, expected_revision bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  next_revision bigint; group_uuid uuid; owner uuid; member_uuid uuid; participant_uuid uuid;
  member_row jsonb; person_row jsonb; existing_participant record; is_removed boolean;
  current_payload jsonb; current_revision bigint;
begin
  if not public.is_trip_organizer(target_trip) then raise exception 'access denied'; end if;
  if octet_length(new_payload::text)>5242880 then raise exception 'trip payload too large'; end if;
  if jsonb_array_length(coalesce(new_payload->'people','[]'::jsonb))>500 then raise exception 'too many participants'; end if;
  select group_id,organizer_id into group_uuid,owner from public.trips where id=target_trip;
  -- Dedupe: conteúdo igual ao já salvo (exportedAt muda a cada montagem do
  -- bundle e não é conteúdo) retorna a revisão atual sem escrever, sem subir
  -- revisão e sem rodar os loops de membros/participantes. O lock da linha
  -- serializa syncs simultâneos do mesmo planejamento.
  select payload,revision into current_payload,current_revision
  from public.trip_snapshots where trip_id=target_trip for update;
  if current_revision is not null
     and (current_payload - 'exportedAt') = (new_payload - 'exportedAt') then
    -- A linha de diretório (nome/datas em trips) pode estar atrás do snapshot
    -- (ex.: snapshot gravado por outro caminho); reconcilia só ela, que é
    -- barata, e pula a gravação do snapshot e os loops.
    update public.trips set name=coalesce(nullif(btrim(new_payload->'trip'->>'name'),''),name),
      starts_on=case when new_payload->'trip' ? 'start' then nullif(new_payload->'trip'->>'start','')::date else starts_on end,
      ends_on=case when new_payload->'trip' ? 'end' then nullif(new_payload->'trip'->>'end','')::date else ends_on end,
      updated_at=now() where id=target_trip;
    return current_revision;
  end if;
  update public.trip_snapshots set payload=new_payload,revision=revision+1,updated_by=auth.uid(),updated_at=now()
  where trip_id=target_trip and revision=expected_revision returning revision into next_revision;
  if next_revision is null then raise exception 'sync conflict'; end if;

  for member_row in select value from jsonb_array_elements(coalesce(new_payload->'members','[]'::jsonb)) loop
    member_uuid:=null;
    select id into member_uuid from public.group_members
    where group_id=group_uuid
      and (id::text=member_row->>'id' or local_source_id=member_row->>'id')
    order by case when id::text=member_row->>'id' then 0 else 1 end
    limit 1;
    if member_uuid is null then
      insert into public.group_members(group_id,display_name,email,phone,birth_date,active,local_source_id,created_by)
      values(group_uuid,coalesce(nullif(member_row->>'name',''),'Pessoa'),nullif(lower(member_row->>'email'),''),nullif(member_row->>'phone',''),nullif(member_row->>'birthDate','')::date,coalesce((member_row->>'active')::boolean,true),member_row->>'id',owner)
      returning id into member_uuid;
    else
      update public.group_members set
        display_name=coalesce(nullif(member_row->>'name',''),'Pessoa'),
        email=nullif(lower(member_row->>'email'),''),phone=nullif(member_row->>'phone',''),
        birth_date=nullif(member_row->>'birthDate','')::date,
        active=coalesce((member_row->>'active')::boolean,true),updated_at=now()
      where id=member_uuid;
    end if;
  end loop;

  for person_row in select value from jsonb_array_elements(coalesce(new_payload->'people','[]'::jsonb)) loop
    member_uuid:=null;participant_uuid:=null;
    select id into member_uuid from public.group_members
    where group_id=group_uuid
      and (id::text=person_row->>'memberId' or local_source_id=person_row->>'memberId')
    order by case when id::text=person_row->>'memberId' then 0 else 1 end
    limit 1;
    if member_uuid is null then
      insert into public.group_members(group_id,display_name,birth_date,active,local_source_id,created_by)
      values(group_uuid,coalesce(nullif(person_row->>'name',''),'Pessoa'),nullif(person_row->>'birthDate','')::date,true,coalesce(person_row->>'memberId','participant-'||(person_row->>'id')),owner)
      returning id into member_uuid;
    end if;
    select id into participant_uuid from public.trip_participants
    where trip_id=target_trip
      and (id::text=person_row->>'id' or local_source_id=person_row->>'id' or member_id=member_uuid)
    order by case when id::text=person_row->>'id' then 0 when local_source_id=person_row->>'id' then 1 else 2 end
    limit 1;
    is_removed:=coalesce((person_row->>'removedFromTrip')::boolean,false);
    if participant_uuid is null then
      insert into public.trip_participants(trip_id,member_id,contributes,removed_at,settings,local_source_id)
      values(target_trip,member_uuid,coalesce((person_row->>'contributes')::boolean,true),case when is_removed then now() else null end,person_row,person_row->>'id')
      returning id into participant_uuid;
    else
      update public.trip_participants set member_id=member_uuid,
        contributes=coalesce((person_row->>'contributes')::boolean,true),
        removed_at=case when is_removed then coalesce(removed_at,now()) else null end,
        settings=person_row,updated_at=now()
      where id=participant_uuid;
    end if;
  end loop;

  for existing_participant in select id,member_id,local_source_id from public.trip_participants where trip_id=target_trip loop
    if not exists(
      select 1 from jsonb_array_elements(coalesce(new_payload->'people','[]'::jsonb)) p
      where (p->>'id'=existing_participant.local_source_id or p->>'id'=existing_participant.id::text)
        and not coalesce((p->>'removedFromTrip')::boolean,false)
    ) then
      update public.trip_participants set removed_at=coalesce(removed_at,now()),updated_at=now()
      where id=existing_participant.id;
      update public.trip_invites set status='cancelled'
      where participant_id=existing_participant.id and status='pending';
      delete from public.trip_access a using public.member_profile_links mpl
      where a.trip_id=target_trip and a.role in ('participant','financial_responsible')
        and mpl.member_id=existing_participant.member_id and mpl.profile_id=a.profile_id;
    end if;
  end loop;
  update public.trips set name=coalesce(nullif(btrim(new_payload->'trip'->>'name'),''),name),
    starts_on=case when new_payload->'trip' ? 'start' then nullif(new_payload->'trip'->>'start','')::date else starts_on end,
    ends_on=case when new_payload->'trip' ? 'end' then nullif(new_payload->'trip'->>'end','')::date else ends_on end,
    updated_at=now() where id=target_trip;
  return next_revision;
end;
$$;

commit;
