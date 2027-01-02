-- Compra feita por participante com o próprio dinheiro entra na hora como comprada por ele.
-- A caixinha não muda: o valor fica "a reembolsar" até o organizador confirmar o reembolso.
-- Compra com dinheiro da caixinha continua esperando a conferência do organizador.
-- create or replace mantém as permissões: review_shopping_purchase_item segue sem acesso direto.
create or replace function public.review_shopping_purchase_item(submission_id uuid, approve boolean)
returns void language plpgsql security definer set search_path='' as $$
declare submission public.shopping_purchase_submissions%rowtype; snapshot jsonb; entries jsonb; item jsonb; updated_item jsonb; official_id text; selected_year integer; found boolean:=false;
begin
 select * into submission from public.shopping_purchase_submissions where id=submission_id for update;
 if submission.id is null or not (public.is_trip_organizer(submission.trip_id) or coalesce(approve and submission.submitted_by=auth.uid() and submission.paid_from='personal' and public.can_submit_trip_purchase(submission.trip_id),false)) then raise exception 'access denied'; end if;
 if submission.status<>'submitted' then raise exception 'purchase already reviewed'; end if;
 if not approve then update public.shopping_purchase_submissions set status='rejected',reviewed_at=now(),reviewed_by=auth.uid() where id=submission.id; return; end if;
 if submission.participant_id is not null and not exists(select 1 from public.trip_participants where id=submission.participant_id and trip_id=submission.trip_id and removed_at is null) then raise exception 'participant no longer active'; end if;
 select payload into snapshot from public.trip_snapshots where trip_id=submission.trip_id for update;
 if snapshot is null then raise exception 'trip not found'; end if;
 selected_year:=coalesce(nullif(snapshot->>'shoppingYear','')::integer,extract(year from current_date)::integer);
 entries:='[]'; official_id:=coalesce(submission.shopping_item_id,gen_random_uuid()::text);
 for item in select value from jsonb_array_elements(coalesce(snapshot->'shoppingItems','[]')) loop
  if item->>'id'=submission.shopping_item_id then
   found:=true;
   if coalesce((item->>'purchased')::boolean,true) and not public.is_trip_organizer(submission.trip_id) then raise exception 'item already purchased'; end if;
   -- A guest submission must not overwrite a purchase confirmed in the meantime.
   if coalesce((item->>'purchased')::boolean,true) and submission.participant_id is not null and submission.submitted_by<>auth.uid() then raise exception 'item already purchased'; end if;
   updated_item:=item||jsonb_build_object('name',submission.item_name,'quantity',submission.quantity,'unit',submission.unit,'actualTotalCents',submission.total_cents,'unitPriceCents',round(submission.total_cents/submission.quantity),'purchased',true,'purchasedAt',submission.purchased_on,'buyerProfileId',submission.submitted_by,'paidFrom',submission.paid_from,'purchaseSubmissionId',submission.id,'updatedAt',now());
   entries:=entries||jsonb_build_array(updated_item);
  else entries:=entries||jsonb_build_array(item); end if;
 end loop;
 if submission.shopping_item_id is not null and not found then raise exception 'shopping item no longer available'; end if;
 if submission.shopping_item_id is null then entries:=entries||jsonb_build_array(jsonb_build_object('id',official_id,'trip',snapshot->'trip'->>'id','year',selected_year,'name',submission.item_name,'quantity',submission.quantity,'unit',submission.unit,'actualTotalCents',submission.total_cents,'unitPriceCents',round(submission.total_cents/submission.quantity),'purchased',true,'purchasedAt',submission.purchased_on,'buyerProfileId',submission.submitted_by,'paidFrom',submission.paid_from,'purchaseSubmissionId',submission.id,'createdAt',now())); end if;
 update public.trip_snapshots set payload=jsonb_set(snapshot,'{shoppingItems}',entries),revision=revision+1,updated_at=now(),updated_by=auth.uid() where trip_id=submission.trip_id;
 update public.shopping_purchase_submissions set status='confirmed',official_item_id=official_id,reviewed_at=now(),reviewed_by=auth.uid() where id=submission.id;
end $$;

create or replace function public.submit_shopping_purchase(target_trip uuid, item_id text, item_name text, item_quantity numeric, item_unit text, amount_cents bigint, purchase_date date, funds_source text, purchase_note text default '', receipt_object text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare participant uuid; submission uuid; snapshot jsonb; source_item jsonb; organizer boolean;
begin
 if not public.can_submit_trip_purchase(target_trip) then raise exception 'access denied'; end if;
 organizer:=public.is_trip_organizer(target_trip);
 if not organizer then select tp.id into participant from public.trip_participants tp join public.member_profile_links mpl on mpl.member_id=tp.member_id and mpl.profile_id=auth.uid() and mpl.status='active' where tp.trip_id=target_trip and tp.removed_at is null limit 1; end if;
 select payload into snapshot from public.trip_snapshots where trip_id=target_trip;
 if snapshot is null then raise exception 'trip not found'; end if;
 if item_id is not null then
  select value into source_item from jsonb_array_elements(coalesce(snapshot->'shoppingItems','[]')) where value->>'id'=item_id and value->>'year'=coalesce(snapshot->>'shoppingYear',(select max(x->>'year') from jsonb_array_elements(coalesce(snapshot->'shoppingItems','[]')) x));
  if source_item is null then raise exception 'shopping item not found'; end if;
  if not organizer and coalesce((source_item->>'purchased')::boolean,true) then raise exception 'item already purchased'; end if;
 end if;
 if receipt_object is not null and (split_part(receipt_object,'/',1)<>target_trip::text or not public.shopping_receipt_permission(receipt_object,true) or not exists(select 1 from storage.objects where bucket_id='shopping-receipts' and name=receipt_object)) then raise exception 'receipt unavailable'; end if;
 insert into public.shopping_purchase_submissions(trip_id,participant_id,submitted_by,shopping_item_id,item_name,quantity,unit,total_cents,purchased_on,paid_from,note,receipt_path)
 values(target_trip,participant,auth.uid(),item_id,trim(item_name),item_quantity,coalesce(item_unit,''),amount_cents,purchase_date,funds_source,coalesce(purchase_note,''),receipt_object) returning id into submission;
 if organizer or funds_source='personal' then perform public.review_shopping_purchase_item(submission,true); end if;
 return submission;
end $$;

create or replace function public.finalize_market_purchase(batch_id uuid, expected_revision integer, store_name text, purchase_date date, funds_source text, invoice_total bigint, receipt_object text default null)
returns text language plpgsql security definer set search_path='' as $$
declare batch public.shopping_purchase_batches%rowtype; item jsonb; total bigint; count_items integer; submission uuid; organizer boolean; new_status text; snapshot jsonb;
begin
 select * into batch from public.shopping_purchase_batches where id=batch_id for update;
 if batch.id is null or batch.submitted_by<>auth.uid() or not public.can_submit_trip_purchase(batch.trip_id) then raise exception 'access denied'; end if;
 if batch.status<>'draft' then raise exception 'purchase already finalized'; end if;
 if batch.revision<>expected_revision then raise exception 'draft changed; refresh before saving'; end if;
 select count(*),coalesce(sum((x->>'total_cents')::bigint),0) into count_items,total from jsonb_array_elements(batch.items) x where coalesce((x->>'picked')::boolean,false);
 if count_items=0 or exists(select 1 from jsonb_array_elements(batch.items) x where (x->>'picked')::boolean and (x->>'total_cents')::bigint<=0) then raise exception 'select items and set their prices'; end if;
 if invoice_total is null or total<>invoice_total then raise exception 'invoice total differs from items'; end if;
 if purchase_date is null or coalesce(length(store_name),0)>100 or funds_source not in ('personal','fund') then raise exception 'invalid purchase details'; end if;
 if receipt_object is not null and (split_part(receipt_object,'/',1)<>batch.trip_id::text or not public.shopping_receipt_permission(receipt_object,true) or not exists(select 1 from storage.objects where bucket_id='shopping-receipts' and name=receipt_object)) then raise exception 'receipt unavailable'; end if;
 organizer:=public.is_trip_organizer(batch.trip_id);
 select payload into snapshot from public.trip_snapshots where trip_id=batch.trip_id for update;
 -- All line submissions, official changes and the invoice commit together.
 for item in select value from jsonb_array_elements(batch.items) where (value->>'picked')::boolean loop
  if not coalesce((item->>'source_purchased')::boolean,false) and exists(select 1 from jsonb_array_elements(coalesce(snapshot->'shoppingItems','[]')) x where x->>'id'=item->>'source_item_id' and coalesce((x->>'purchased')::boolean,true)) then raise exception 'item already purchased'; end if;
  submission:=public.submit_shopping_purchase(batch.trip_id,nullif(item->>'source_item_id',''),item->>'name',(item->>'quantity')::numeric,item->>'unit',(item->>'total_cents')::bigint,purchase_date,funds_source,'Compra agrupada',receipt_object);
  update public.shopping_purchase_submissions set batch_id=batch.id where id=submission;
 end loop;
 new_status:=case when organizer or funds_source='personal' then 'confirmed' else 'submitted' end;
 update public.shopping_purchase_batches set status=new_status,store_name=coalesce(finalize_market_purchase.store_name,''),purchased_on=purchase_date,paid_from=funds_source,total_cents=total,receipt_path=receipt_object,revision=revision+1,updated_at=now(),reviewed_by=case when new_status='confirmed' then auth.uid() end,reviewed_at=case when new_status='confirmed' then now() end where id=batch.id;
 return new_status;
end $$;

create or replace function public.get_shopping_purchase_workspace(target_trip uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare snapshot jsonb; selected_year text; organizer boolean;
begin
 if not public.can_submit_trip_purchase(target_trip) then raise exception 'access denied'; end if;
 organizer:=public.is_trip_organizer(target_trip);
 select payload into snapshot from public.trip_snapshots where trip_id=target_trip;
 selected_year:=coalesce(snapshot->>'shoppingYear',(select max(item->>'year') from jsonb_array_elements(coalesce(snapshot->'shoppingItems','[]')) item));
 return jsonb_build_object('organizer',organizer,'items',(select coalesce(jsonb_agg(jsonb_build_object('id',item->>'id','name',item->>'name','category',coalesce(item->>'category',''),'quantity',item->'quantity','unit',item->>'unit','totalCents',coalesce((item->>'actualTotalCents')::numeric,round(coalesce((item->>'quantity')::numeric,0)*coalesce((item->>'unitPriceCents')::numeric,0))),'purchased',coalesce((item->>'purchased')::boolean,true),'buyer_name',(select b.display_name from public.profiles b where b.id::text=item->>'buyerProfileId'))),'[]') from jsonb_array_elements(coalesce(snapshot->'shoppingItems','[]')) item where item->>'year'=selected_year),
 'submissions',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'item_name',s.item_name,'quantity',s.quantity,'unit',s.unit,'total_cents',s.total_cents,'purchased_on',s.purchased_on,'paid_from',s.paid_from,'note',s.note,'status',s.status,'receipt_path',s.receipt_path,'buyer_name',p.display_name,'created_at',s.created_at) order by s.created_at desc),'[]') from public.shopping_purchase_submissions s join public.profiles p on p.id=s.submitted_by where s.trip_id=target_trip and (organizer or s.submitted_by=auth.uid())));
end $function$;
