begin;

create table if not exists public.conteneurs (
  id uuid primary key default gen_random_uuid(),
  local_id text unique,
  numero text not null unique,
  mode text not null check (mode in ('maritime', 'aerien')),
  statut text not null default 'chargement'
    check (statut in ('chargement', 'en_route', 'arrive', 'decharge')),
  date_depart date,
  date_arrivee_prevue date,
  date_arrivee date,
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.colis
  add column if not exists conteneur_id uuid references public.conteneurs(id) on delete set null;
alter table public.colis
  add column if not exists emballage text
    check (emballage is null or emballage in ('caisse', 'colis', 'carton'));
alter table public.colis
  add column if not exists poids_kg numeric(10, 2)
    check (poids_kg is null or poids_kg >= 0);
create index if not exists colis_conteneur_id_idx on public.colis(conteneur_id);

create table if not exists public.colis_events (
  id uuid primary key default gen_random_uuid(),
  local_id text unique,
  colis_id uuid not null references public.colis(id) on delete cascade,
  conteneur_id uuid references public.conteneurs(id) on delete set null,
  type text not null check (type in ('affecte', 'depart', 'arrivee', 'decharge', 'statut', 'note')),
  message text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index if not exists colis_events_colis_created_at_idx
  on public.colis_events(colis_id, created_at desc);

create or replace view public.conteneurs_resume
with (security_invoker = true)
as
select
  container.id as conteneur_id,
  count(parcel.id)::integer as nb_colis,
  coalesce(sum(parcel.poids_kg), 0::numeric) as poids_total_kg,
  coalesce(sum(parcel.cbm), 0::numeric) as cbm_total
from public.conteneurs as container
left join public.colis as parcel on parcel.conteneur_id = container.id
group by container.id;

create or replace function public.set_conteneurs_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

create or replace function public.prevent_magasinier_conteneur_edits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.my_role() = 'magasinier'
    and (to_jsonb(new) - array['statut', 'updated_at'])
      <> (to_jsonb(old) - array['statut', 'updated_at']) then
    raise exception using
      errcode = '42501',
      message = 'Le magasinier ne peut modifier que le statut du conteneur';
  end if;
  return new;
end;
$$;

create or replace function public.log_conteneur_status_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  event_type text;
begin
  if new.statut is not distinct from old.statut then
    return new;
  end if;
  event_type := case new.statut
    when 'en_route' then 'depart'
    when 'arrive' then 'arrivee'
    when 'decharge' then 'decharge'
    else null
  end;
  if event_type is not null then
    insert into public.colis_events (colis_id, conteneur_id, type, created_by)
    select parcel.id, new.id, event_type, auth.uid()
    from public.colis as parcel
    where parcel.conteneur_id = new.id;
  end if;
  return new;
end;
$$;

create or replace function public.log_colis_conteneur_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.conteneur_id is not null then
      insert into public.colis_events (colis_id, conteneur_id, type, created_by)
      values (new.id, new.conteneur_id, 'affecte', auth.uid());
    end if;
  elsif new.conteneur_id is not null and new.conteneur_id is distinct from old.conteneur_id then
    insert into public.colis_events (colis_id, conteneur_id, type, created_by)
    values (new.id, new.conteneur_id, 'affecte', auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists conteneurs_magasinier_edit_guard on public.conteneurs;
create trigger conteneurs_magasinier_edit_guard
  before update on public.conteneurs
  for each row execute function public.prevent_magasinier_conteneur_edits();

drop trigger if exists conteneurs_updated_at on public.conteneurs;
create trigger conteneurs_updated_at
  before update on public.conteneurs
  for each row execute function public.set_conteneurs_updated_at();

drop trigger if exists conteneurs_status_event on public.conteneurs;
create trigger conteneurs_status_event
  after update of statut on public.conteneurs
  for each row execute function public.log_conteneur_status_event();

drop trigger if exists colis_conteneur_assignment_event on public.colis;
create trigger colis_conteneur_assignment_event
  after insert or update of conteneur_id on public.colis
  for each row execute function public.log_colis_conteneur_assignment();

alter table public.conteneurs enable row level security;
alter table public.colis_events enable row level security;

drop policy if exists conteneurs_read on public.conteneurs;
create policy conteneurs_read on public.conteneurs for select to authenticated
  using (
    public.my_role() is not null
    and (
      public.my_role() not in ('agent_maritime', 'agent_aerien')
      or (public.my_role() = 'agent_maritime' and mode = 'maritime')
      or (public.my_role() = 'agent_aerien' and mode = 'aerien')
    )
  );

drop policy if exists conteneurs_insert on public.conteneurs;
create policy conteneurs_insert on public.conteneurs for insert to authenticated
  with check (
    public.my_role() in ('admin', 'secretaire')
    or (public.my_role() = 'agent_maritime' and mode = 'maritime')
    or (public.my_role() = 'agent_aerien' and mode = 'aerien')
  );

drop policy if exists conteneurs_update on public.conteneurs;
create policy conteneurs_update on public.conteneurs for update to authenticated
  using (
    public.my_role() in ('admin', 'secretaire', 'magasinier')
    or (public.my_role() = 'agent_maritime' and mode = 'maritime')
    or (public.my_role() = 'agent_aerien' and mode = 'aerien')
  )
  with check (
    public.my_role() in ('admin', 'secretaire')
    or (public.my_role() = 'agent_maritime' and mode = 'maritime')
    or (public.my_role() = 'agent_aerien' and mode = 'aerien')
    or (public.my_role() = 'magasinier' and statut in ('arrive', 'decharge'))
  );

drop policy if exists colis_events_read on public.colis_events;
create policy colis_events_read on public.colis_events for select to authenticated
  using (
    public.my_role() is not null
    and exists (
      select 1
      from public.colis as parcel
      where parcel.id = colis_events.colis_id
    )
  );

drop policy if exists colis_events_insert on public.colis_events;
create policy colis_events_insert on public.colis_events for insert to authenticated
  with check (
    public.my_role() is not null
    and created_by = auth.uid()
    and exists (
      select 1
      from public.colis as parcel
      where parcel.id = colis_events.colis_id
    )
  );

revoke all on table public.conteneurs from public, anon, authenticated;
grant select, insert, update on table public.conteneurs to authenticated;
revoke all on table public.colis_events from public, anon, authenticated;
grant select, insert on table public.colis_events to authenticated;
revoke all on table public.conteneurs_resume from public, anon, authenticated;
grant select on table public.conteneurs_resume to authenticated;
grant select, insert, update on table public.colis to authenticated;

revoke all on function public.set_conteneurs_updated_at() from public, anon, authenticated;
revoke all on function public.prevent_magasinier_conteneur_edits() from public, anon, authenticated;
revoke all on function public.log_conteneur_status_event() from public, anon, authenticated;
revoke all on function public.log_colis_conteneur_assignment() from public, anon, authenticated;

commit;

-- Contrôles à lancer après la migration.
-- 1) Existence des tables et de la vue.
-- select to_regclass('public.conteneurs') as conteneurs,
--        to_regclass('public.colis_events') as colis_events,
--        to_regclass('public.conteneurs_resume') as conteneurs_resume;
--
-- 2) Présence des policies ajoutées.
-- select schemaname, tablename, policyname, cmd
-- from pg_policies
-- where schemaname = 'public'
--   and tablename in ('conteneurs', 'colis_events')
-- order by tablename, policyname;
--
-- 3) Privilèges de table utilisés par le front (les colonnes ajoutées à colis
-- héritent des privilèges de table existants).
-- select object_name,
--        has_table_privilege('authenticated', object_name, 'SELECT') as can_select,
--        has_table_privilege('authenticated', object_name, 'INSERT') as can_insert,
--        has_table_privilege('authenticated', object_name, 'UPDATE') as can_update,
--        has_table_privilege('authenticated', object_name, 'DELETE') as can_delete
-- from (values
--   ('public.conteneurs'),
--   ('public.colis_events'),
--   ('public.conteneurs_resume'),
--   ('public.colis')
-- ) as objects(object_name);
--
-- 4) Test d'insertion avec le premier profil admin actif; l'insertion est annulée.
-- begin;
-- select set_config(
--   'request.jwt.claim.sub',
--   (select id::text from public.profiles where role = 'admin' and status = 'active' limit 1),
--   true
-- );
-- set local role authenticated;
-- insert into public.conteneurs (local_id, numero, mode, created_by)
-- values ('__migration_check_admin__', '__migration_check_admin__', 'maritime', auth.uid())
-- returning id, numero, mode, created_by;
-- rollback;
