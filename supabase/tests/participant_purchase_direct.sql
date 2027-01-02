begin;
do $$
declare own uuid; guest uuid; g uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); sid uuid; b uuid; revision integer; items jsonb; before_summary jsonb; payments jsonb:='[{"id":"p","amountCents":12345}]';
begin
 select id into own from auth.users where not coalesce(is_anonymous,false) and email_confirmed_at is not null order by created_at limit 1;
 select id into guest from auth.users where not coalesce(is_anonymous,false) and email_confirmed_at is not null and id<>own order by created_at limit 1;
 if guest is null then raise exception 'two confirmed fixture accounts required'; end if;
 perform set_config('request.jwt.claim.sub',own::text,true);
 insert into public.travel_groups(id,owner_id,name) values(g,own,'Temporary direct purchase test');
 insert into public.trips(id,group_id,organizer_id,name) values(t,g,own,'Temporary direct purchase test');
 insert into public.trip_access(trip_id,profile_id,role,granted_by) values(t,own,'organizer',own),(t,guest,'participant',own);
 insert into public.group_members(id,group_id,display_name,created_by) values(m,g,'Guest fixture',own);
 insert into public.trip_participants(trip_id,member_id,local_source_id) values(t,m,'guest');
 insert into public.member_profile_links(member_id,profile_id,status,authorized_by) values(m,guest,'active',own);
 insert into public.trip_snapshots(trip_id,payload,revision,updated_by) values(t,jsonb_build_object('trip',jsonb_build_object('id',t),'shoppingYear',2027,'shoppingItems','[{"id":"a","year":2027,"name":"Arroz","quantity":1,"unitPriceCents":1000,"purchased":false},{"id":"b","year":2027,"name":"Gelo","quantity":1,"unitPriceCents":500,"purchased":false},{"id":"c","year":2027,"name":"Sal","quantity":1,"unitPriceCents":300,"purchased":false}]'::jsonb,'payments',payments,'expenses','[]'::jsonb),1,own);

 perform set_config('request.jwt.claim.sub',guest::text,true);
 before_summary:=public.compute_trip_financials((select payload from public.trip_snapshots where trip_id=t));
 if before_summary->>'available_cents' is null then raise exception 'cashbox value missing'; end if;
 -- Com o próprio dinheiro: entra na hora, no nome de quem comprou, e espera reembolso.
 sid:=public.submit_shopping_purchase(t,'a','Arroz',2,'kg',2100,current_date,'personal','',null);
 if (select status from public.shopping_purchase_submissions where id=sid)<>'confirmed' then raise exception 'own money purchase not confirmed'; end if;
 select payload->'shoppingItems' into items from public.trip_snapshots where trip_id=t;
 if items->0->>'purchased'<>'true' or items->0->>'buyerProfileId'<>guest::text or items->0->>'paidFrom'<>'personal' or items->0 ? 'reimbursedAt' then raise exception 'purchase not attributed to buyer'; end if;
 if items->1->>'purchased'<>'false' then raise exception 'another item changed'; end if;
 if (select payload->'payments' from public.trip_snapshots where trip_id=t)<>payments then raise exception 'payments changed'; end if;
 if public.compute_trip_financials((select payload from public.trip_snapshots where trip_id=t))->>'available_cents' is distinct from before_summary->>'available_cents' then raise exception 'cashbox changed before reimbursement'; end if;
 if not exists(select 1 from jsonb_array_elements(public.get_shopping_purchase_workspace(t)->'items') x where x->>'id'='a' and x->>'buyer_name' is not distinct from (select display_name from public.profiles where id=guest)) then raise exception 'buyer name not shared'; end if;
 begin perform public.submit_shopping_purchase(t,'a','Arroz',1,'kg',900,current_date,'personal','',null); raise exception 'bought twice'; exception when others then if sqlerrm<>'item already purchased' then raise; end if; end;
 -- Com dinheiro da caixinha: continua esperando o organizador, e a pessoa não aprova a si mesma.
 sid:=public.submit_shopping_purchase(t,'b','Gelo',1,'saco',500,current_date,'fund','',null);
 if (select status from public.shopping_purchase_submissions where id=sid)<>'submitted' then raise exception 'cashbox purchase skipped review'; end if;
 begin perform public.review_shopping_purchase(sid,true); raise exception 'self approval'; exception when others then if sqlerrm<>'access denied' then raise; end if; end;
 if has_function_privilege('authenticated','public.review_shopping_purchase_item(uuid,boolean)','execute') then raise exception 'internal review exposed'; end if;
 -- Carrinho com o próprio dinheiro.
 b:=public.start_market_purchase(t);
 revision:=public.save_market_purchase_item(b,'{"id":"c","source_item_id":"c","name":"Sal","quantity":1,"total_cents":350,"picked":true}',1);
 if public.finalize_market_purchase(b,revision,'Mercado',current_date,'personal',350,null)<>'confirmed' then raise exception 'cart not confirmed'; end if;
 if (select payload->'shoppingItems'->2->>'buyerProfileId' from public.trip_snapshots where trip_id=t)<>guest::text then raise exception 'cart not attributed'; end if;
end $$;
rollback;
select 'PASS: own-money purchases confirmed and attributed, cashbox untouched until reimbursement, cashbox purchases reviewed; all fixture writes rolled back' as result;
