-- À exécuter après 20261201_operational_roles.sql.
begin;

create or replace function public.resolve_client_id(p_local_id text, p_nom text, p_tel text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  resolved_id uuid;
begin
  if coalesce(public.my_role(), '') not in (
    'admin', 'secretaire', 'caissier', 'agent', 'agent_maritime', 'agent_aerien'
  ) then
    raise exception using errcode = '42501', message = 'Permission refusée pour associer un client';
  end if;
  if nullif(trim(p_nom), '') is null or nullif(trim(p_tel), '') is null then
    raise exception using errcode = '23514', message = 'Nom et téléphone client obligatoires';
  end if;

  insert into public.clients (local_id, nom, tel)
  values (p_local_id, trim(p_nom), trim(p_tel))
  on conflict (tel) do update set tel = excluded.tel
  returning id into resolved_id;
  return resolved_id;
end;
$$;
revoke all on function public.resolve_client_id(text, text, text) from public, anon;
grant execute on function public.resolve_client_id(text, text, text) to authenticated;

create or replace function public.prevent_parcel_edits_after_receipt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.docs
    where colis_id = old.id and type = 'recu'
  ) and (to_jsonb(new) - array['statut', 'date_arrivee', 'date_retrait'])
      <> (to_jsonb(old) - array['statut', 'date_arrivee', 'date_retrait']) then
    raise exception using
      errcode = '23514',
      message = 'PARCEL_LOCKED_AFTER_RECEIPT';
  end if;
  return new;
end;
$$;

drop trigger if exists parcel_edit_guard_after_receipt on public.colis;
create trigger parcel_edit_guard_after_receipt before update on public.colis
  for each row execute function public.prevent_parcel_edits_after_receipt();

create or replace function public.prevent_receipt_after_cashier_closure()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.type = 'recu' and new.par is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      73921,
      pg_catalog.hashtext(new.par::text || ':' || new.date::text)
    );
    if exists (
      select 1 from public.closures
      where caissier_id = new.par and date = new.date
    ) then
      raise exception using
        errcode = '23514',
        message = 'CASHIER_DAY_CLOSED';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists receipt_after_cashier_closure on public.docs;
create trigger receipt_after_cashier_closure before insert on public.docs
  for each row execute function public.prevent_receipt_after_cashier_closure();

create or replace function public.validate_cashier_closure_totals()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  actual_count integer;
  actual_amount bigint;
begin
  if new.caissier_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      73921,
      pg_catalog.hashtext(new.caissier_id::text || ':' || new.date::text)
    );
    select count(*)::integer, coalesce(sum(avance), 0)::bigint
      into actual_count, actual_amount
      from public.docs
      where type = 'recu'
        and not annule
        and par = new.caissier_id
        and date = new.date;
    if new.recus <> actual_count or new.expected_amount <> actual_amount then
      raise exception using
        errcode = '23514',
        message = 'CLOSURE_TOTALS_STALE';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists validate_cashier_closure_totals on public.closures;
create trigger validate_cashier_closure_totals before insert on public.closures
  for each row execute function public.validate_cashier_closure_totals();

commit;
