-- Link pessoal de quem escolheu pela lista e pedido para participar do evento. Tudo é desfeito no rollback.
begin;
do $$
declare
 owner_id uuid; joiner uuid; stranger uuid; g uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); m uuid:=gen_random_uuid();
 token text; personal text; again jsonb; result jsonb; pudim uuid; farofa uuid; claim uuid; blocked boolean; guest uuid; renewed text;
begin
 select id into owner_id from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) order by created_at limit 1;
 select id into joiner from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) and id<>owner_id order by created_at limit 1;
 select id into stranger from auth.users where email_confirmed_at is not null and not coalesce(is_anonymous,false) and id not in (owner_id,joiner) order by created_at limit 1;
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 insert into public.travel_groups(id,owner_id,name) values(g,owner_id,'Guest links fixture');
 insert into public.trips(id,group_id,organizer_id,name,event_type) values(t,g,owner_id,'Natal fixture','celebration');
 insert into public.trip_snapshots(trip_id,payload,revision,updated_by) values(t,jsonb_build_object('trip',jsonb_build_object('id','local','potluckMode','potluck'),'people','[]'::jsonb),1,owner_id);
 insert into public.event_potluck_settings(trip_id,mode,allow_extras) values(t,'potluck',true);
 insert into public.event_potluck_items(trip_id,name,category,quantity,unit,created_by,from_list) values(t,'Pudim','Sobremesas',3,'un',owner_id,true) returning id into pudim;
 insert into public.event_potluck_items(trip_id,name,category,quantity,unit,created_by,from_list) values(t,'Farofa','Acompanhamentos',1,'un',owner_id,true) returning id into farofa;
 perform set_config('role','authenticated',true);
 token:=public.get_potluck_share_link(t);

 -- Pelo link do grupo, "Beto" escolhe e recebe o link pessoal só na primeira vez.
 perform set_config('role','anon',true);perform set_config('request.jwt.claim.sub','',true);
 result:=public.claim_potluck_by_link(token,'','Beto',jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',1)),repeat('b',64));
 personal:=result->>'guest_token';
 if personal !~ '^[a-f0-9]{64}$' or result->>'guest_name'<>'Beto' then raise exception 'no personal link: %',result; end if;
 again:=public.claim_potluck_by_link(token,'','beto',jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',2)),repeat('c',64));
 if again ? 'guest_token' then raise exception 'second device got the personal link'; end if;

 -- Link pessoal: de outro aparelho vê as próprias escolhas, troca e desiste; não mexe nas dos outros.
 result:=public.get_potluck_by_guest(personal);
 if result->'guest'->>'name'<>'Beto' or result->'guest'->>'join_status'<>'none' then raise exception 'guest view: %',result->'guest'; end if;
 if not exists(select 1 from jsonb_array_elements(result->'items') i, jsonb_array_elements(i->'claims') c where c->>'label'='Beto' and (c->>'mine')::boolean and (c->>'quantity')::numeric=2) then raise exception 'mine missing'; end if;
 result:=public.claim_potluck_by_guest(personal,jsonb_build_array(jsonb_build_object('item_id',farofa,'quantity',1)));
 select (c->>'id')::uuid into claim from jsonb_array_elements(result->'items') i, jsonb_array_elements(i->'claims') c where i->>'name'='Pudim' and c->>'label'='Beto';
 again:=public.claim_potluck_by_link(token,'','Ana',jsonb_build_array(jsonb_build_object('item_id',pudim,'quantity',1)),repeat('a',64));
 blocked:=false;begin
  perform public.unclaim_potluck_by_guest(personal,(select (c->>'id')::uuid from jsonb_array_elements(again->'items') i, jsonb_array_elements(i->'claims') c where c->>'label'='Ana'));
 exception when others then blocked:=sqlerrm='access denied';end;
 if not blocked then raise exception 'unclaimed someone else'; end if;
 result:=public.unclaim_potluck_by_guest(personal,claim);
 if exists(select 1 from jsonb_array_elements(result->'items') i, jsonb_array_elements(i->'claims') c where i->>'name'='Pudim' and c->>'label'='Beto') then raise exception 'unclaim failed'; end if;
 if public.get_potluck_by_guest(repeat('f',64))->>'status'<>'invalid' then raise exception 'unknown token accepted'; end if;

 -- Pedir para participar exige conta confirmada.
 blocked:=false;begin perform public.request_potluck_join(personal);exception when others then blocked:=sqlerrm in ('confirmed account required','permission denied for function request_potluck_join');end;
 if not blocked then raise exception 'anonymous join request accepted'; end if;
 perform set_config('role','authenticated',true);perform set_config('request.jwt.claim.sub',joiner::text,true);
 if public.request_potluck_join(personal)->>'status'<>'requested' then raise exception 'request failed'; end if;
 perform set_config('request.jwt.claim.sub',stranger::text,true);
 blocked:=false;begin perform public.request_potluck_join(personal);exception when others then blocked:=sqlerrm='link already requested';end;
 if not blocked then raise exception 'second account took the request'; end if;
 blocked:=false;begin perform public.review_potluck_join(t,gen_random_uuid(),true,'p-beto');exception when others then blocked:=sqlerrm='access denied';end;
 if not blocked then raise exception 'non-organizer reviewed'; end if;

 -- Organizador vê o pedido, inclui a pessoa (participante p-beto) e aprova: a conta passa a ter acesso.
 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 result:=public.get_event_potluck(t);
 if jsonb_array_length(result->'join_requests')<>1 or result->'join_requests'->0->>'label'<>'Beto' then raise exception 'request not listed: %',result->'join_requests'; end if;
 guest:=(result->'join_requests'->0->>'id')::uuid;
 perform set_config('role','none',true);
 insert into public.group_members(id,group_id,display_name,created_by,local_source_id) values(m,g,'Roberto Silva',owner_id,'member-beto');
 insert into public.trip_participants(trip_id,member_id,local_source_id) values(t,m,'p-beto');
 perform set_config('role','authenticated',true);
 perform public.assign_potluck_name(t,'Beto','p-beto','Roberto Silva');
 perform public.review_potluck_join(t,guest,true,'p-beto');
 perform set_config('role','none',true);
 if not exists(select 1 from public.trip_access where trip_id=t and profile_id=joiner and role='participant') then raise exception 'access not granted'; end if;
 if not exists(select 1 from public.member_profile_links where member_id=m and profile_id=joiner and status='active') then raise exception 'member not linked'; end if;
 perform set_config('role','anon',true);perform set_config('request.jwt.claim.sub','',true);
 result:=public.get_potluck_by_guest(personal);
 if result->'guest'->>'name'<>'Roberto Silva' or result->'guest'->>'join_status'<>'approved' or not (result->'guest'->>'in_event')::boolean then raise exception 'personal link lost after rename: %',result->'guest'; end if;

 -- Organizador gera o link pessoal de quem não tem (Ana) e renova (o anterior deixa de valer).
 perform set_config('role','authenticated',true);perform set_config('request.jwt.claim.sub',owner_id::text,true);
 renewed:=public.potluck_guest_link(t,'ana');
 perform set_config('role','anon',true);perform set_config('request.jwt.claim.sub','',true);
 if public.get_potluck_by_guest(renewed)->'guest'->>'name'<>'Ana' then raise exception 'organizer link failed'; end if;
 perform set_config('role','authenticated',true);perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform public.potluck_guest_link(t,'Ana');
 if public.get_potluck_by_guest(renewed)->>'status'<>'invalid' then raise exception 'old link still valid'; end if;
 perform set_config('role','none',true);
 if has_function_privilege('anon','public.review_potluck_join(uuid,uuid,boolean,text)','EXECUTE') or has_function_privilege('anon','public.potluck_guest_link(uuid,text)','EXECUTE')
   or has_function_privilege('authenticated','public.potluck_guest_issue(uuid,text,text,boolean)','EXECUTE') or has_function_privilege('anon','public.potluck_public_view(uuid,text,text)','EXECUTE') then raise exception 'privileges too wide'; end if;
 raise notice 'PASS: personal link issued once, view/change/unclaim own, join request needs account, organizer approves and links, rename keeps link, renew';
end $$;
rollback;
