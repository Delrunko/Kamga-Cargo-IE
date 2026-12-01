-- À exécuter une fois après supabase/schema.sql dans Supabase SQL Editor.
begin;

alter table public.profiles add column if not exists email text;
create unique index if not exists profiles_email_key on public.profiles(email) where email is not null;
alter table public.clients add column if not exists local_id text;
create unique index if not exists clients_local_id_key on public.clients(local_id);

alter table public.colis add column if not exists local_id text;
alter table public.colis add column if not exists nom text;
alter table public.colis add column if not exists tel text;
alter table public.colis add column if not exists date_arrivee date;
alter table public.colis add column if not exists date_retrait date;
alter table public.colis add column if not exists remise_magasinage integer not null default 0;
alter table public.colis add column if not exists motif_remise text;
create unique index if not exists colis_local_id_key on public.colis(local_id);

alter table public.docs add column if not exists local_id text;
alter table public.docs add column if not exists caissier_nom text;
alter table public.docs add column if not exists mode_paiement text;
alter table public.docs add column if not exists frais_magasinage integer not null default 0;
alter table public.docs add column if not exists remise_magasinage integer not null default 0;
alter table public.docs add column if not exists motif_remise text;
alter table public.docs add column if not exists total_du integer;
alter table public.docs add column if not exists reste integer;
alter table public.docs add column if not exists annule boolean not null default false;
alter table public.docs add column if not exists motif_annulation text;
alter table public.docs add column if not exists annule_le timestamptz;
alter table public.docs add column if not exists annule_par uuid references public.profiles(id);
alter table public.docs add column if not exists cartons integer;
alter table public.docs add column if not exists cbm numeric(8,2);
alter table public.docs add column if not exists prix_unitaire integer;
alter table public.docs add column if not exists forfait integer;
alter table public.docs add column if not exists ref text;
alter table public.docs add column if not exists nom text;
alter table public.docs add column if not exists tel text;
update public.docs set total_du = montant where total_du is null;
update public.docs set reste = greatest(0, coalesce(total_du, montant, 0) - coalesce(avance, 0)) where reste is null;
create unique index if not exists docs_local_id_key on public.docs(local_id);
alter table public.docs drop constraint if exists docs_mode_paiement_check;
alter table public.docs add constraint docs_mode_paiement_check
  check (mode_paiement is null or mode_paiement in ('Espèces', 'Orange Money', 'MTN MoMo', 'Virement'));
alter table public.docs drop constraint if exists docs_annulation_motif_check;
alter table public.docs add constraint docs_annulation_motif_check
  check (not annule or (motif_annulation is not null and length(trim(motif_annulation)) > 0));

create table if not exists public.activity (
  id uuid primary key default gen_random_uuid(),
  local_id text unique,
  date timestamptz not null default now(),
  user_id uuid references public.profiles(id),
  utilisateur text not null,
  action text not null,
  element text not null
);
create index if not exists activity_date_idx on public.activity(date desc);

create table if not exists public.closures (
  id uuid primary key default gen_random_uuid(),
  local_id text unique,
  date date not null,
  caissier_id uuid references public.profiles(id),
  caissier text not null,
  recus integer not null default 0,
  expected_amount integer not null default 0,
  counted_amount integer not null default 0,
  variance integer not null default 0,
  by_mode jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create unique index if not exists closures_cashier_day_key on public.closures(date, caissier_id) where caissier_id is not null;

create table if not exists public.settings (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

alter table public.activity enable row level security;
alter table public.closures enable row level security;
alter table public.settings enable row level security;

drop policy if exists d_del on public.docs;
drop policy if exists d_update on public.docs;
create policy d_update on public.docs for update to authenticated
  using (not annule and (my_role() = 'admin' or (type = 'devis' and my_role() = 'caissier')))
  with check (annule = true and annule_par = auth.uid()
    and (my_role() = 'admin' or type = 'devis'));

create or replace function public.prevent_document_edits()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.annule or not new.annule
    or (to_jsonb(new) - array['annule', 'motif_annulation', 'annule_le', 'annule_par'])
       <> (to_jsonb(old) - array['annule', 'motif_annulation', 'annule_le', 'annule_par']) then
    raise exception 'Un document existant ne peut être modifié que pour son annulation';
  end if;
  return new;
end;
$$;
drop trigger if exists docs_immutable_except_cancellation on public.docs;
create trigger docs_immutable_except_cancellation before update on public.docs
  for each row execute function public.prevent_document_edits();

drop policy if exists activity_read on public.activity;
drop policy if exists activity_insert on public.activity;
create policy activity_read on public.activity for select to authenticated using (my_role() = 'admin');
create policy activity_insert on public.activity for insert to authenticated with check (my_role() is not null);

drop policy if exists closures_read on public.closures;
drop policy if exists closures_insert on public.closures;
create policy closures_read on public.closures for select to authenticated
  using (my_role() = 'admin' or caissier_id = auth.uid());
create policy closures_insert on public.closures for insert to authenticated
  with check (my_role() = 'admin' or caissier_id = auth.uid());

drop policy if exists settings_read on public.settings;
drop policy if exists settings_admin on public.settings;
drop policy if exists settings_admin_insert on public.settings;
drop policy if exists settings_admin_update on public.settings;
create policy settings_read on public.settings for select to authenticated using (my_role() is not null);
create policy settings_admin_insert on public.settings for insert to authenticated
  with check (my_role() = 'admin');
create policy settings_admin_update on public.settings for update to authenticated
  using (my_role() = 'admin') with check (my_role() = 'admin');

drop policy if exists c_write on public.clients;
drop policy if exists c_insert on public.clients;
drop policy if exists c_update on public.clients;
create policy c_insert on public.clients for insert to authenticated with check (my_role() is not null);
create policy c_update on public.clients for update to authenticated
  using (my_role() is not null) with check (my_role() is not null);

drop policy if exists k_write on public.colis;
drop policy if exists k_insert on public.colis;
drop policy if exists k_update on public.colis;
create policy k_insert on public.colis for insert to authenticated with check (my_role() is not null);
create policy k_update on public.colis for update to authenticated
  using (my_role() is not null) with check (my_role() is not null);

create or replace function public.my_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.next_numero(t text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  candidate text;
begin
  if t = 'recu' then
    if coalesce(public.my_role(), '') not in ('admin', 'caissier') then
      raise exception 'Permission refusée pour créer un reçu';
    end if;
    loop
      candidate := lpad(nextval('public.recu_seq')::text, 7, '0');
      exit when not exists (select 1 from public.docs where numero = candidate);
    end loop;
  elsif t = 'devis' then
    if coalesce(public.my_role(), '') not in ('admin', 'caissier', 'agent') then
      raise exception 'Permission refusée pour créer un devis';
    end if;
    loop
      candidate := 'D-' || lpad(nextval('public.devis_seq')::text, 4, '0');
      exit when not exists (select 1 from public.docs where numero = candidate);
    end loop;
  else
    raise exception 'Type de document inconnu';
  end if;
  return candidate;
end;
$$;

revoke all on function public.next_numero(text) from public, anon;
grant execute on function public.next_numero(text) to authenticated;

commit;
