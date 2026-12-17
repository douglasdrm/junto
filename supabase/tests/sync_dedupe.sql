-- Sync dedupe: mesmo conteúdo (só exportedAt difere) não grava nem sobe revisão;
-- conteúdo novo grava e sobe; revisão velha com conteúdo diferente continua conflito.
-- Tudo é desfeito no rollback.
begin;
do $$
declare
 owner_id uuid; g uuid:=gen_random_uuid(); t uuid:=gen_random_uuid();
 payload jsonb; rev bigint; stored_rev bigint; stored_at timestamptz;
begin
 select id into owner_id from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) order by created_at limit 1;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 insert into public.travel_groups(id,owner_id,name) values(g,owner_id,'Sync dedupe fixture');
 insert into public.trips(id,group_id,organizer_id,name) values(t,g,owner_id,'Nome velho do diretório');
 payload:=jsonb_build_object('schemaVersion',1,'exportedAt','2026-12-17T10:00:00Z',
   'trip',jsonb_build_object('id','local-1','name','Dedupe','groupId',g::text),
   'group',jsonb_build_object('id',g::text,'name','Sync dedupe fixture'),
   'people','[]'::jsonb,'members','[]'::jsonb);
 insert into public.trip_snapshots(trip_id,payload,revision,updated_by,updated_at)
 values(t,payload,5,owner_id,'2026-12-17T10:00:00Z');

 perform set_config('role','authenticated',true);

 -- Mesmo conteúdo, exportedAt novo: retorna 5, sem gravar.
 rev:=public.sync_trip_snapshot(t,jsonb_set(payload,'{exportedAt}','"2026-12-17T11:00:00Z"'),5);
 select revision,updated_at into stored_rev,stored_at from public.trip_snapshots where trip_id=t;
 if rev<>5 or stored_rev<>5 or stored_at<>'2026-12-17T10:00:00Z'::timestamptz then
   raise exception 'unchanged sync wrote: rev=% stored=% at=%',rev,stored_rev,stored_at;
 end if;
 -- Mas a linha de diretório em trips reconcilia mesmo sem mudança.
 if (select name from public.trips where id=t)<>'Dedupe' then
   raise exception 'unchanged sync did not reconcile directory row';
 end if;

 -- Mesmo conteúdo com revisão esperada velha: adota a atual, sem conflito.
 rev:=public.sync_trip_snapshot(t,jsonb_set(payload,'{exportedAt}','"2026-12-17T11:05:00Z"'),3);
 if rev<>5 then raise exception 'unchanged sync with stale revision should return current: %',rev; end if;

 -- Conteúdo novo: grava e sobe para 6.
 rev:=public.sync_trip_snapshot(t,jsonb_set(jsonb_set(payload,'{exportedAt}','"2026-12-17T12:00:00Z"'),'{trip,name}','"Dedupe editado"'),5);
 select revision into stored_rev from public.trip_snapshots where trip_id=t;
 if rev<>6 or stored_rev<>6 then raise exception 'changed sync should bump revision: %/%',rev,stored_rev; end if;

 -- Conteúdo diferente com revisão velha: conflito continua existindo.
 begin
   perform public.sync_trip_snapshot(t,jsonb_set(payload,'{trip,name}','"Outro nome"'),5);
   raise exception 'stale changed sync should conflict';
 exception when raise_exception then
   if sqlerrm<>'sync conflict' then raise; end if;
 end;
 raise notice 'PASS: sync dedupe unchanged no-write, stale unchanged adopts current, changed bumps, stale changed conflicts';
end $$;
rollback;
