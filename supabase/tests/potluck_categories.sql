-- Categorias da lista "Cada um leva": criar, renomear, ordenar e remover. Tudo é desfeito no rollback.
begin;
do $$
declare
 owner_id uuid; guest uuid; g uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); token text; result jsonb; blocked boolean;
begin
 select id into owner_id from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) order by created_at limit 1;
 select id into guest from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) and id<>owner_id order by created_at limit 1;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 insert into public.travel_groups(id,owner_id,name) values(g,owner_id,'Categories fixture');
 insert into public.trips(id,group_id,organizer_id,name,event_type) values(t,g,owner_id,'Natal fixture','celebration');
 insert into public.trip_snapshots(trip_id,payload,revision,updated_by) values(t,jsonb_build_object('trip',jsonb_build_object('id','local','potluckMode','potluck'),'people','[]'::jsonb),1,owner_id);
 insert into public.trip_access(trip_id,profile_id,role,granted_by) values(t,guest,'participant',owner_id);
 insert into public.event_potluck_settings(trip_id,mode,allow_extras) values(t,'potluck',true);
 insert into public.event_potluck_items(trip_id,name,category,quantity,unit,created_by,from_list) values
  (t,'Pudim','Doces',1,'un',owner_id,true),(t,'Refri','Bebidas',1,'un',owner_id,true),(t,'Pratos','Descartáveis',1,'un',owner_id,true),(t,'Farofa','acompanhamentos',1,'un',owner_id,true);

 perform set_config('role','authenticated',true);
 if public.get_event_potluck(t)->'categories'<>'null'::jsonb then raise exception 'default should be null'; end if;
 -- Renomeia Doces -> Sobremesas, cria Salgados (vazia), tira Descartáveis (itens vão para Outros), ignora "Outros" e corrige a caixa.
 result:=public.save_potluck_categories(t,'["Sobremesas","Salgados"," Bebidas ","Acompanhamentos","Outros"]','[{"from":"Doces","to":"Sobremesas"}]');
 if result->'categories'<>'["Sobremesas","Salgados","Bebidas","Acompanhamentos"]'::jsonb then raise exception 'order wrong: %',result->'categories'; end if;
 perform set_config('role','none',true);
 if (select category from public.event_potluck_items where trip_id=t and name='Pudim')<>'Sobremesas' then raise exception 'rename failed'; end if;
 if (select category from public.event_potluck_items where trip_id=t and name='Pratos')<>'Outros' then raise exception 'removed category not moved'; end if;
 if (select category from public.event_potluck_items where trip_id=t and name='Farofa')<>'Acompanhamentos' then raise exception 'case not normalized'; end if;
 perform set_config('role','authenticated',true);

 blocked:=false;begin perform public.save_potluck_categories(t,'["A","a"]','[]');exception when others then blocked:=sqlerrm='invalid categories';end;
 if not blocked then raise exception 'duplicate accepted'; end if;
 blocked:=false;begin perform public.save_potluck_categories(t,jsonb_build_array(repeat('x',41)),'[]');exception when others then blocked:=sqlerrm='invalid categories';end;
 if not blocked then raise exception 'long name accepted'; end if;

 -- Só o organizador mexe nas categorias.
 perform set_config('request.jwt.claim.sub',guest::text,true);
 blocked:=false;begin perform public.save_potluck_categories(t,'[]','[]');exception when others then blocked:=sqlerrm='access denied';end;
 if not blocked then raise exception 'participant changed categories'; end if;

 -- O link público recebe a mesma ordem.
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 token:=public.get_potluck_share_link(t);
 perform set_config('role','anon',true);perform set_config('request.jwt.claim.sub','',true);
 if public.get_potluck_by_link(token)->'categories'<>'["Sobremesas","Salgados","Bebidas","Acompanhamentos"]'::jsonb then raise exception 'link categories missing'; end if;
 perform set_config('role','none',true);
 if has_function_privilege('anon','public.save_potluck_categories(uuid,jsonb,jsonb)','EXECUTE') then raise exception 'anon can save categories'; end if;
 raise notice 'PASS: potluck categories rename, create, reorder, remove to Outros, organizer-only, link order';
end $$;
rollback;
