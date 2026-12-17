-- Emergência de CPU (16/12/2026): um cliente com revisão desatualizada chamava
-- save_account_people_workspace em loop, cada tentativa falhando com "revision conflict"
-- depois de varrer trip_snapshots/trip_access em account_people_foreign_groups
-- (~189 rollbacks/segundo, 275,9 milhões acumulados, CPU da instância Nano em 100%).
--
-- Correções no servidor, que também protegem clientes antigos já abertos:
-- 1. A revisão é conferida ANTES de qualquer varredura. Conflito custa uma leitura por PK.
-- 2. Conflito não é mais erro: devolve a revisão e o payload atuais com conflict=true.
--    Cliente antigo trata como sucesso, marca o payload como enviado e para de tentar.
--    Cliente novo lê conflict=true, recarrega uma vez e só salva se houver mudança local.
-- 3. Payload igual ao salvo não gera escrita nem sobe a revisão (dedupe no servidor).
-- Teste: supabase/tests/account_people_workspace.sql
begin;

create or replace function public.save_account_people_workspace(new_payload jsonb, expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid:=auth.uid();
  stored public.account_people_workspaces;
  foreign_ids text[];
  clean jsonb:='{}'::jsonb;
  key text;
  next_revision bigint;
begin
  if me is null or not exists(select 1 from auth.users where id=me and not coalesce(is_anonymous,false)) then
    raise exception 'registered account required' using errcode='42501';
  end if;
  if new_payload is null or jsonb_typeof(new_payload)<>'object' then raise exception 'invalid payload' using errcode='22023'; end if;
  if octet_length(new_payload::text)>5242880 then raise exception 'payload too large' using errcode='54000'; end if;

  -- 1+2. Conflito de revisão: resposta barata e sem erro, antes de qualquer varredura.
  select * into stored from public.account_people_workspaces where owner_id=me;
  if found and stored.revision<>coalesce(expected_revision,-1) then
    return jsonb_build_object('revision',stored.revision,'payload',stored.payload,'conflict',true);
  end if;
  if not found and coalesce(expected_revision,0)<>0 then
    return jsonb_build_object('revision',0,'payload',null,'conflict',true);
  end if;

  select coalesce(array_agg(id),'{}') into foreign_ids from public.account_people_foreign_groups(me) id;
  -- Mantém só listas conhecidas e descarta grupos de planejamentos de outras pessoas.
  clean:=jsonb_build_object('schemaVersion',1,'groups',coalesce((
    select jsonb_agg(item) from jsonb_array_elements(case when jsonb_typeof(new_payload->'groups')='array' then new_payload->'groups' else '[]'::jsonb end) item
    where jsonb_typeof(item)='object' and not (item->>'id' = any(foreign_ids))),'[]'::jsonb));
  foreach key in array array['members','groupFamilies','relationships','peopleMapLayouts','roomPreferences'] loop
    clean:=clean||jsonb_build_object(key,coalesce((
      select jsonb_agg(item) from jsonb_array_elements(case when jsonb_typeof(new_payload->key)='array' then new_payload->key else '[]'::jsonb end) item
      where jsonb_typeof(item)='object' and not (coalesce(item->>'groupId','') = any(foreign_ids))),'[]'::jsonb));
  end loop;

  -- 3. Nada mudou: não escreve, não sobe revisão, não acorda os outros aparelhos.
  if found and clean=stored.payload then
    return jsonb_build_object('revision',stored.revision,'payload',stored.payload,'unchanged',true);
  end if;

  insert into public.account_people_workspaces as w(owner_id,payload,revision,updated_at)
  values(me,clean,1,now())
  on conflict (owner_id) do update set payload=excluded.payload,revision=w.revision+1,updated_at=now()
    where w.revision=expected_revision
  returning revision into next_revision;
  if next_revision is null or (next_revision=1 and expected_revision<>0) then
    -- Corrida perdida entre a conferência e a escrita: mesmo tratamento, sem erro.
    select * into stored from public.account_people_workspaces where owner_id=me;
    return jsonb_build_object('revision',coalesce(stored.revision,0),'payload',stored.payload,'conflict',true);
  end if;
  return jsonb_build_object('revision',next_revision,'payload',clean);
end $$;

revoke all on function public.save_account_people_workspace(jsonb,bigint) from public, anon;
grant execute on function public.save_account_people_workspace(jsonb,bigint) to authenticated;

commit;
