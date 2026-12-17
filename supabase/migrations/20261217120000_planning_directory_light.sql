-- Listagem leve de planejamentos (pacote 2 da organização, 17/12/2026).
-- Antes, refreshPlanningDirectory() e restoreOnlineTrips() baixavam o payload
-- completo de TODOS os snapshots (com capa em base64 e todas as coleções) só para
-- montar a lista e decidir o que abrir no login. Esta RPC devolve só os metadados
-- que o cartão usa, extraídos no servidor; o snapshot completo só desce ao abrir
-- um planejamento. Detalhes e contagem só para organizador, como antes:
-- participante continua recebendo nome, tipo e atualização.
-- Teste: supabase/tests/planning_directory.sql
begin;

create or replace function public.list_my_planning_directory()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'trip_id', q.trip_id,
      'role', q.role,
      'name', q.name,
      'event_type', q.event_type,
      'updated_at', q.updated_at,
      'revision', q.revision,
      'details', q.details,
      'participantCount', q.participant_count
    ) order by q.updated_at desc), '[]'::jsonb)
  from (
    select
      t.id as trip_id,
      case when t.organizer_id = auth.uid() or bool_or(a.role = 'organizer')
        then 'organizer' else 'participant' end as role,
      case when t.organizer_id = auth.uid() or bool_or(a.role = 'organizer')
        then coalesce(nullif(s.payload->'trip'->>'name', ''), t.name)
        else t.name end as name,
      case when (t.organizer_id = auth.uid() or bool_or(a.role = 'organizer'))
             and s.payload->'trip'->>'eventType' = 'event'
        then 'celebration' else t.event_type end as event_type,
      s.updated_at,
      s.revision,
      case when t.organizer_id = auth.uid() or bool_or(a.role = 'organizer')
        then jsonb_build_object(
          'coverImage', s.payload->'trip'->>'coverImage',
          'region', s.payload->'trip'->>'region',
          'eventDate', s.payload->'trip'->>'eventDate',
          'start', s.payload->'trip'->>'start',
          'eventStartTime', s.payload->'trip'->>'eventStartTime'
        ) end as details,
      case when t.organizer_id = auth.uid() or bool_or(a.role = 'organizer')
        then (select count(*) from jsonb_array_elements(coalesce(s.payload->'people', '[]'::jsonb)) p
              where not coalesce((p->>'removedFromTrip')::boolean, false))
        end as participant_count
    from public.trips t
    join public.trip_snapshots s on s.trip_id = t.id
    left join public.trip_access a on a.trip_id = t.id and a.profile_id = auth.uid()
    where t.organizer_id = auth.uid() or a.profile_id is not null
    group by t.id, t.organizer_id, t.name, t.event_type, s.updated_at, s.revision, s.payload
  ) q;
$$;

revoke all on function public.list_my_planning_directory() from public, anon;
grant execute on function public.list_my_planning_directory() to authenticated;

commit;
