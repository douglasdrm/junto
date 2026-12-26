-- "Vou levar outra coisa" também na lista pública (pedido do Douglas,
-- 26/12/2026): quem recebe o link adiciona item fora da lista sem login,
-- respeitando o bloqueio de extras do organizador, e entra no evento e
-- no rateio como quem escolhe item da lista.
-- Teste: supabase/tests/potluck_extra_by_link.sql
begin;

-- Cria o item fora da lista e a escolha da pessoa. Quem chama já validou
-- acesso, segurou a trava do evento e incluiu a pessoa (auto-include).
create or replace function public.potluck_add_extra(t uuid, ref text, who text, item jsonb, device text) returns void
language plpgsql security definer set search_path='' as $$
declare s public.event_potluck_settings; owner uuid; new_item uuid;
 item_name text:=btrim(regexp_replace(coalesce(item->>'name',''),'\s+',' ','g'));
 category text:=btrim(coalesce(item->>'category',''));
 unit text:=btrim(coalesce(item->>'unit',''));
 q numeric;
begin
 select * into s from public.event_potluck_settings where trip_id=t;
 if s.trip_id is null or s.mode='off' then raise exception 'list disabled'; end if;
 if not coalesce(s.allow_extras,true) then raise exception 'only listed items'; end if;
 if char_length(item_name) not between 2 and 100 then raise exception 'invalid item' using errcode='22023'; end if;
 if char_length(category) not between 1 and 60 then category:='Outros'; end if;
 if char_length(unit) not between 1 and 40 then unit:='un'; end if;
 q:=(item->>'quantity')::numeric;
 if q is null or q<=0 or q>10000 or q<>round(q,2) then raise exception 'invalid quantity' using errcode='22023'; end if;
 select organizer_id into owner from public.trips where id=t;
 insert into public.event_potluck_items(trip_id,name,category,quantity,unit,note,created_by,from_list)
 values(t,item_name,category,q,unit,'',owner,false) returning id into new_item;
 perform public.potluck_claim_named(t,ref,who,
   jsonb_build_array(jsonb_build_object('item_id',new_item,'quantity',q)),'link',device);
 update public.event_potluck_settings set revision=revision+1 where trip_id=t;
end $$;

create or replace function public.add_potluck_extra_by_link(raw_token text, person_ref text, person_name text, item jsonb, device_key text) returns jsonb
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
 perform public.potluck_add_extra(t,ref,who,item,device);
 guest:=public.potluck_guest_issue(t,who,ref,false);
 return public.potluck_public_view(t,device,null)||case when guest is null then '{}'::jsonb else jsonb_build_object('guest_token',guest,'guest_name',who) end;
end $$;

create or replace function public.add_potluck_extra_by_guest(guest_token text, item jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare g public.event_potluck_guests:=public.potluck_guest_by_token(guest_token); s public.event_potluck_settings; ref text;
begin
 if g.id is null then raise exception 'invalid link' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(g.trip_id::text,7214));
 select * into s from public.event_potluck_settings where trip_id=g.trip_id for update;
 if s.trip_id is null or s.mode='off' then raise exception 'list disabled'; end if;
 ref:=public.potluck_auto_include(g.trip_id,g.label,g.participant_ref);
 perform public.potluck_add_extra(g.trip_id,ref,g.label,item,null);
 return public.get_potluck_by_guest(guest_token);
end $$;

-- A página pública precisa saber se extras estão liberados.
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
  'allow_extras',coalesce(s.allow_extras,true),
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

revoke all on function public.potluck_add_extra(uuid,text,text,jsonb,text) from public, anon, authenticated;
revoke all on function public.add_potluck_extra_by_link(text,text,text,jsonb,text),
  public.add_potluck_extra_by_guest(text,jsonb) from public;
grant execute on function public.add_potluck_extra_by_link(text,text,text,jsonb,text),
  public.add_potluck_extra_by_guest(text,jsonb) to anon, authenticated;

commit;
