-- À exécuter après les migrations existantes, notamment 20261203_conteneurs.sql
-- et 20261206_espace_client.sql.
-- Les validations navigateur améliorent l'ergonomie; ces triggers protègent aussi
-- les écritures REST/RPC si un client contourne ou modifie les contrôles du formulaire.
begin;

create or replace function public.validate_client_form_input()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  normalized_tel text;
begin
  if new.nom is null or pg_catalog.btrim(new.nom) = '' then
    raise exception using errcode = '23514', message = 'CLIENT_NAME_REQUIRED';
  end if;
  if new.tel is null or pg_catalog.btrim(new.tel) = '' then
    raise exception using errcode = '23514', message = 'CLIENT_PHONE_REQUIRED';
  end if;
  normalized_tel := public.normaliser_tel(new.tel);
  if normalized_tel is null then
    raise exception using errcode = '23514', message = 'CLIENT_PHONE_INVALID';
  end if;
  new.tel := normalized_tel;
  return new;
end;
$$;

drop trigger if exists validate_client_form_input on public.clients;
create trigger validate_client_form_input
  before insert or update of nom, tel on public.clients
  for each row execute function public.validate_client_form_input();

create or replace function public.validate_parcel_form_input()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  normalized_tel text;
  calculated_amount numeric;
begin
  if new.ref is null or pg_catalog.btrim(new.ref) = '' then
    raise exception using errcode = '23514', message = 'PARCEL_REFERENCE_REQUIRED';
  end if;
  if new.transport is null or public.normalize_transport(new.transport) not in ('maritime', 'aerien') then
    raise exception using errcode = '23514', message = 'PARCEL_TRANSPORT_INVALID';
  end if;
  if new.nom is null or pg_catalog.btrim(new.nom) = '' then
    raise exception using errcode = '23514', message = 'PARCEL_CLIENT_NAME_REQUIRED';
  end if;
  if new.tel is null or pg_catalog.btrim(new.tel) = '' then
    raise exception using errcode = '23514', message = 'PARCEL_CLIENT_PHONE_REQUIRED';
  end if;
  normalized_tel := public.normaliser_tel(new.tel);
  if normalized_tel is null then
    raise exception using errcode = '23514', message = 'PARCEL_CLIENT_PHONE_INVALID';
  end if;
  if new.cbm is null or new.cbm < 0 or new.cartons is null or new.cartons < 1 then
    raise exception using errcode = '23514', message = 'PARCEL_QUANTITY_INVALID';
  end if;
  if new.prix_unitaire is null or new.prix_unitaire < 0
    or new.forfait is null or new.forfait < 0 or new.montant is null or new.montant < 0 then
    raise exception using errcode = '23514', message = 'PARCEL_AMOUNT_INVALID';
  end if;

  calculated_amount := case
    when new.forfait > 0 then new.forfait
    else pg_catalog.round(new.cbm * new.prix_unitaire)
  end;
  if calculated_amount > 2147483647 or new.montant <> calculated_amount then
    raise exception using errcode = '23514', message = 'PARCEL_AMOUNT_MISMATCH';
  end if;

  new.ref := pg_catalog.btrim(new.ref);
  new.nom := pg_catalog.btrim(new.nom);
  new.tel := normalized_tel;
  new.transport := public.normalize_transport(new.transport);
  return new;
end;
$$;

drop trigger if exists validate_parcel_form_input on public.colis;
create trigger validate_parcel_form_input
  before insert or update of ref, nom, tel, cartons, cbm, prix_unitaire, forfait, montant
  on public.colis
  for each row execute function public.validate_parcel_form_input();

create or replace function public.validate_container_form_input()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.numero is null or pg_catalog.btrim(new.numero) = '' or pg_catalog.length(pg_catalog.btrim(new.numero)) > 80 then
    raise exception using errcode = '23514', message = 'CONTAINER_NUMBER_INVALID';
  end if;
  if new.mode not in ('maritime', 'aerien') then
    raise exception using errcode = '23514', message = 'CONTAINER_MODE_INVALID';
  end if;
  if new.notes is not null and pg_catalog.length(new.notes) > 1000 then
    raise exception using errcode = '23514', message = 'CONTAINER_NOTES_TOO_LONG';
  end if;
  if new.date_depart is not null and new.date_arrivee_prevue is not null
    and new.date_arrivee_prevue < new.date_depart then
    raise exception using errcode = '23514', message = 'CONTAINER_ARRIVAL_BEFORE_DEPARTURE';
  end if;
  new.numero := pg_catalog.upper(pg_catalog.btrim(new.numero));
  return new;
end;
$$;

drop trigger if exists validate_container_form_input on public.conteneurs;
create trigger validate_container_form_input
  before insert or update of numero, mode, notes, date_depart, date_arrivee_prevue
  on public.conteneurs
  for each row execute function public.validate_container_form_input();

create or replace function public.validate_parcel_note_input()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.type = 'note' and (
    new.message is null or pg_catalog.btrim(new.message) = ''
    or pg_catalog.length(pg_catalog.btrim(new.message)) > 1000
  ) then
    raise exception using errcode = '23514', message = 'PARCEL_NOTE_INVALID';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_parcel_note_input on public.colis_events;
create trigger validate_parcel_note_input
  before insert or update of type, message on public.colis_events
  for each row execute function public.validate_parcel_note_input();

create or replace function public.validate_closure_form_input()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.counted_amount < 0 then
    raise exception using errcode = '23514', message = 'CLOSURE_AMOUNT_INVALID';
  end if;
  if new.date > current_date then
    raise exception using errcode = '23514', message = 'CLOSURE_DATE_IN_FUTURE';
  end if;
  return new;
end;
$$;

drop trigger if exists validate_closure_form_input on public.closures;
create trigger validate_closure_form_input
  before insert on public.closures
  for each row execute function public.validate_closure_form_input();

create or replace function public.validate_profile_form_input()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.nom is null or pg_catalog.btrim(new.nom) = '' then
    raise exception using errcode = '23514', message = 'PROFILE_NAME_REQUIRED';
  end if;
  new.nom := pg_catalog.btrim(new.nom);
  return new;
end;
$$;

drop trigger if exists validate_profile_form_input on public.profiles;
create trigger validate_profile_form_input
  before update of nom on public.profiles
  for each row execute function public.validate_profile_form_input();

create or replace function public.validate_poste_form_input()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.nom is null or pg_catalog.btrim(new.nom) = '' then
    raise exception using errcode = '23514', message = 'POSTE_NAME_REQUIRED';
  end if;
  if new.portee not in ('tout', 'maritime', 'aerien', 'magasinier') then
    raise exception using errcode = '23514', message = 'POSTE_SCOPE_INVALID';
  end if;
  new.nom := pg_catalog.btrim(new.nom);
  return new;
end;
$$;

drop trigger if exists validate_poste_form_input on public.postes;
create trigger validate_poste_form_input
  before insert or update of nom, portee on public.postes
  for each row execute function public.validate_poste_form_input();

create or replace function public.validate_document_form_input()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.type is null or new.type not in ('devis', 'recu')
    or new.numero is null or pg_catalog.btrim(new.numero) = '' or new.colis_id is null
    or new.date is null or new.montant is null or new.montant < 0
    or coalesce(new.avance, 0) < 0 then
    raise exception using errcode = '23514', message = 'DOCUMENT_REQUIRED_FIELDS_INVALID';
  end if;
  if new.type = 'recu' and (
    new.avance is null or new.avance <= 0
    or new.mode_paiement is null
    or new.mode_paiement not in ('Espèces', 'Orange Money', 'MTN MoMo', 'Virement')
    or new.total_du is null or new.total_du < new.avance
    or new.reste is null or new.reste < 0
  ) then
    raise exception using errcode = '23514', message = 'RECEIPT_PAYMENT_INVALID';
  end if;
  new.numero := pg_catalog.btrim(new.numero);
  return new;
end;
$$;

drop trigger if exists validate_document_form_input on public.docs;
create trigger validate_document_form_input
  before insert on public.docs
  for each row execute function public.validate_document_form_input();

revoke all on function public.validate_client_form_input() from public, anon, authenticated;
revoke all on function public.validate_parcel_form_input() from public, anon, authenticated;
revoke all on function public.validate_container_form_input() from public, anon, authenticated;
revoke all on function public.validate_parcel_note_input() from public, anon, authenticated;
revoke all on function public.validate_closure_form_input() from public, anon, authenticated;
revoke all on function public.validate_profile_form_input() from public, anon, authenticated;
revoke all on function public.validate_poste_form_input() from public, anon, authenticated;
revoke all on function public.validate_document_form_input() from public, anon, authenticated;

commit;
