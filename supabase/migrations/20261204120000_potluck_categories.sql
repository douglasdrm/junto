-- "Cada um leva": o organizador cria, renomeia, ordena e remove categorias (abas) da lista.
-- A ordem fica em event_potluck_settings.categories (null = categorias padrão). "Outros" é fixa e fica por último.
-- Teste: supabase/tests/potluck_categories.sql
begin;

alter table public.event_potluck_settings add column if not exists categories text[];

-- categories: lista final, na ordem das abas. renames: [{"from":"Doces","to":"Sobremesas"}].
-- Itens de uma categoria que saiu da lista vão para "Outros".
create or replace function public.save_potluck_categories(target_trip uuid, categories jsonb, renames jsonb default '[]'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare final text[]; r jsonb; old_name text; new_name text;
begin
 if auth.uid() is null or not public.is_trip_organizer(target_trip) then raise exception 'access denied'; end if;
 if jsonb_typeof(categories)<>'array' or jsonb_array_length(categories)>30 then raise exception 'invalid categories' using errcode='22023'; end if;
 if renames is not null and jsonb_typeof(renames)<>'array' then raise exception 'invalid categories' using errcode='22023'; end if;
 select coalesce(array_agg(name order by pos),'{}') into final from (
   select btrim(regexp_replace(value,'\s+',' ','g')) name, pos from jsonb_array_elements_text(categories) with ordinality e(value,pos)) x
   where name<>'' and lower(name)<>'outros';
 if exists(select 1 from unnest(final) n where char_length(n)>40)
   or (select count(distinct lower(n)) from unnest(final) n)<>cardinality(final) then raise exception 'invalid categories' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(target_trip::text,7214));
 if not exists(select 1 from public.event_potluck_settings where trip_id=target_trip) then raise exception 'list disabled'; end if;
 for r in select * from jsonb_array_elements(coalesce(renames,'[]'::jsonb)) loop
  old_name:=btrim(coalesce(r->>'from',''));new_name:=btrim(regexp_replace(coalesce(r->>'to',''),'\s+',' ','g'));
  if old_name<>'' and new_name<>'' and char_length(new_name)<=40 then
   update public.event_potluck_items set category=new_name where trip_id=target_trip and category=old_name;
  end if;
 end loop;
 update public.event_potluck_items set category='Outros'
  where trip_id=target_trip and category<>'Outros' and not (lower(category) = any(select lower(n) from unnest(final) n));
 -- Mesma categoria escrita com outra caixa passa a usar o nome da lista.
 update public.event_potluck_items i set category=n from unnest(final) n where i.trip_id=target_trip and lower(i.category)=lower(n) and i.category<>n;
 update public.event_potluck_settings set categories=final,revision=revision+1 where trip_id=target_trip;
 return public.get_event_potluck(target_trip);
end $$;

-- Lista do app: inclui a ordem das categorias.
create or replace function public.get_event_potluck(target_trip uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb; organizer boolean;
begin
 result:=public.get_event_potluck_without_companions(target_trip);
 organizer:=coalesce((result->>'organizer')::boolean,false);
 result:=result||jsonb_build_object('companions',public.get_event_companions(target_trip),
   'categories',(select to_jsonb(s.categories) from public.event_potluck_settings s where s.trip_id=target_trip));
 result:=jsonb_set(result,'{items}',coalesce((select jsonb_agg(i||jsonb_build_object('claims',coalesce((select jsonb_agg(c||(
   select jsonb_build_object('companion_id',ec.companion_id,'via_link',ec.created_via='link','via',ec.created_via,
     'participant_ref',case when organizer then ec.participant_ref end) from public.event_potluck_claims ec where ec.id=(c->>'id')::uuid)
 ) from jsonb_array_elements(i->'claims') c),'[]'::jsonb))) from jsonb_array_elements(result->'items') i),'[]'::jsonb));
 return result;
end $$;

-- Página pública do link: mesma ordem de categorias.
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
  'categories',to_jsonb(s.categories),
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

revoke all on function public.save_potluck_categories(uuid,jsonb,jsonb), public.get_event_potluck(uuid) from public, anon;
grant execute on function public.save_potluck_categories(uuid,jsonb,jsonb), public.get_event_potluck(uuid) to authenticated;
revoke all on function public.get_potluck_by_link(text,text) from public;
grant execute on function public.get_potluck_by_link(text,text) to anon, authenticated;

commit;
