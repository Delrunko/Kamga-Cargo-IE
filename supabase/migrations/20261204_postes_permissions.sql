-- À exécuter UNE SEULE FOIS : les fonctions de départ des postes système seraient réattribuées en cas de rejeu.
begin;

create table if not exists public.permissions (
  key text primary key,
  libelle text not null,
  groupe text not null
);

create table if not exists public.postes (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  nom text unique not null,
  description text,
  systeme boolean not null default false,
  portee text not null default 'tout'
    check (portee in ('tout', 'maritime', 'aerien', 'magasinier')),
  created_at timestamptz not null default now()
);

create table if not exists public.poste_permissions (
  poste_id uuid not null references public.postes(id) on delete cascade,
  permission_key text not null references public.permissions(key),
  primary key (poste_id, permission_key)
);

alter table public.profiles
  add column if not exists poste_id uuid references public.postes(id);
create index if not exists profiles_poste_id_idx on public.profiles(poste_id);
do $$
declare
  status_constraint text;
begin
  for status_constraint in
    select constraint_row.conname
    from pg_constraint as constraint_row
    join pg_attribute as status_column
      on status_column.attrelid = constraint_row.conrelid
    where constraint_row.conrelid = 'public.profiles'::regclass
      and constraint_row.contype = 'c'
      and status_column.attname = 'status'
      and status_column.attnum = any(constraint_row.conkey)
  loop
    execute format('alter table public.profiles drop constraint %I', status_constraint);
  end loop;
end;
$$;
alter table public.profiles add constraint profiles_status_check
  check (status in ('pending', 'active', 'rejected', 'disabled'));

insert into public.permissions (key, libelle, groupe) values
  ('tableau.voir', 'Voir le tableau de bord', 'Navigation'),
  ('colis.lire', 'Consulter les colis', 'Colis'),
  ('colis.creer', 'Créer un colis', 'Colis'),
  ('colis.modifier', 'Modifier un colis', 'Colis'),
  ('colis.statut', 'Changer le statut d’un colis', 'Colis'),
  ('colis.note', 'Ajouter une note au journal d’un colis', 'Colis'),
  ('devis.voir', 'Consulter les devis', 'Documents'),
  ('devis.creer', 'Créer un devis', 'Documents'),
  ('devis.annuler', 'Annuler un devis', 'Documents'),
  ('recu.voir', 'Consulter les reçus', 'Documents'),
  ('recu.creer', 'Créer un reçu', 'Documents'),
  ('document.annuler', 'Annuler un reçu', 'Documents'),
  ('client.lire', 'Consulter les clients', 'Clients'),
  ('client.gerer', 'Gérer les clients', 'Clients'),
  ('conteneur.lire', 'Consulter les conteneurs', 'Conteneurs'),
  ('conteneur.creer', 'Créer un conteneur', 'Conteneurs'),
  ('conteneur.statut', 'Changer le statut d’un conteneur', 'Conteneurs'),
  ('cloture.lire', 'Consulter les clôtures', 'Caisse'),
  ('cloture.tout_voir', 'Consulter toutes les clôtures', 'Caisse'),
  ('cloture.faire', 'Clôturer une caisse', 'Caisse'),
  ('rapports.voir', 'Consulter les rapports', 'Rapports'),
  ('journal.voir', 'Consulter le journal d’activité', 'Journal'),
  ('journal.ecrire', 'Enregistrer une activité', 'Journal'),
  ('reglages.modifier', 'Modifier les réglages', 'Administration'),
  ('utilisateurs.gerer', 'Consulter et gérer les utilisateurs', 'Administration'),
  ('postes.gerer', 'Gérer les postes et leurs fonctions', 'Administration'),
  ('whatsapp.envoyer', 'Envoyer un message WhatsApp', 'Opérations'),
  ('imprimante.utiliser', 'Utiliser l’imprimante de reçus', 'Opérations')
on conflict (key) do update
set libelle = excluded.libelle, groupe = excluded.groupe;

insert into public.postes (code, nom, description, systeme, portee) values
  ('admin', 'Administrateur', 'Accès complet à l’application.', true, 'tout'),
  ('secretaire', 'Secrétaire', 'Gestion des opérations.', true, 'tout'),
  ('caissier', 'Caissier', 'Gestion des colis, documents et encaissements.', true, 'tout'),
  ('agent', 'Agent local', 'Gestion des colis et devis.', true, 'tout'),
  ('agent_maritime', 'Agent maritime', 'Gestion des expéditions maritimes.', true, 'maritime'),
  ('agent_aerien', 'Agent aérien', 'Gestion des expéditions aériennes.', true, 'aerien'),
  ('magasinier', 'Magasinier', 'Traitement des arrivées et du déchargement.', true, 'magasinier')
on conflict (code) do nothing;

update public.postes
set description = 'Gestion des opérations.'
where code = 'secretaire';

insert into public.poste_permissions (poste_id, permission_key)
select poste.id, permission.key
from public.postes as poste
cross join public.permissions as permission
where poste.code = 'admin'
on conflict do nothing;

insert into public.poste_permissions (poste_id, permission_key)
select poste.id, mapping.permission_key
from (values
  ('secretaire', 'tableau.voir'),
  ('secretaire', 'colis.lire'), ('secretaire', 'colis.creer'), ('secretaire', 'colis.modifier'),
  ('secretaire', 'colis.statut'), ('secretaire', 'colis.note'),
  ('secretaire', 'devis.voir'), ('secretaire', 'devis.creer'),
  ('secretaire', 'recu.voir'), ('secretaire', 'recu.creer'),
  ('secretaire', 'client.lire'), ('secretaire', 'client.gerer'),
  ('secretaire', 'conteneur.lire'), ('secretaire', 'conteneur.creer'), ('secretaire', 'conteneur.statut'),
  ('secretaire', 'cloture.lire'), ('secretaire', 'cloture.tout_voir'), ('secretaire', 'cloture.faire'),
  ('secretaire', 'rapports.voir'), ('secretaire', 'journal.voir'), ('secretaire', 'journal.ecrire'),
  ('secretaire', 'whatsapp.envoyer'), ('secretaire', 'imprimante.utiliser'),
  ('caissier', 'colis.lire'), ('caissier', 'colis.creer'), ('caissier', 'colis.modifier'),
  ('caissier', 'colis.statut'), ('caissier', 'colis.note'),
  ('caissier', 'devis.voir'), ('caissier', 'devis.creer'), ('caissier', 'devis.annuler'),
  ('caissier', 'recu.voir'), ('caissier', 'recu.creer'),
  ('caissier', 'client.lire'), ('caissier', 'client.gerer'),
  ('caissier', 'cloture.lire'), ('caissier', 'cloture.faire'),
  ('caissier', 'journal.ecrire'), ('caissier', 'whatsapp.envoyer'), ('caissier', 'imprimante.utiliser'),
  ('agent', 'colis.lire'), ('agent', 'colis.creer'), ('agent', 'colis.note'),
  ('agent', 'devis.voir'), ('agent', 'devis.creer'),
  ('agent', 'client.lire'), ('agent', 'client.gerer'), ('agent', 'journal.ecrire'),
  ('agent_maritime', 'colis.lire'), ('agent_maritime', 'colis.creer'), ('agent_maritime', 'colis.modifier'),
  ('agent_maritime', 'colis.statut'), ('agent_maritime', 'colis.note'),
  ('agent_maritime', 'devis.voir'), ('agent_maritime', 'devis.creer'),
  ('agent_maritime', 'client.lire'), ('agent_maritime', 'client.gerer'),
  ('agent_maritime', 'conteneur.lire'), ('agent_maritime', 'conteneur.creer'), ('agent_maritime', 'conteneur.statut'),
  ('agent_maritime', 'journal.ecrire'),
  ('agent_aerien', 'colis.lire'), ('agent_aerien', 'colis.creer'), ('agent_aerien', 'colis.modifier'),
  ('agent_aerien', 'colis.statut'), ('agent_aerien', 'colis.note'),
  ('agent_aerien', 'devis.voir'), ('agent_aerien', 'devis.creer'),
  ('agent_aerien', 'client.lire'), ('agent_aerien', 'client.gerer'),
  ('agent_aerien', 'conteneur.lire'), ('agent_aerien', 'conteneur.creer'), ('agent_aerien', 'conteneur.statut'),
  ('agent_aerien', 'journal.ecrire'),
  ('magasinier', 'colis.lire'), ('magasinier', 'colis.statut'), ('magasinier', 'colis.note'),
  ('magasinier', 'client.lire'), ('magasinier', 'conteneur.lire'), ('magasinier', 'conteneur.statut'),
  ('magasinier', 'journal.ecrire')
) as mapping(poste_code, permission_key)
join public.postes as poste on poste.code = mapping.poste_code
on conflict do nothing;

delete from public.poste_permissions as assignment
using public.postes as poste
where assignment.poste_id = poste.id
  and poste.code = 'secretaire'
  and assignment.permission_key = 'utilisateurs.gerer';

update public.profiles as profile
set poste_id = poste.id
from public.postes as poste
where profile.poste_id is null
  and poste.code = profile.role;

create or replace function public.has_perm(p text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles as profile
    where profile.id = auth.uid()
      and profile.status = 'active'
      and (
        profile.role = 'admin'
        or exists (
          select 1
          from public.poste_permissions as assignment
          where assignment.poste_id = profile.poste_id
            and assignment.permission_key = p
        )
      )
  )
$$;

create or replace function public.my_scope()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select poste.portee
    from public.profiles as profile
    left join public.postes as poste on poste.id = profile.poste_id
    where profile.id = auth.uid()
      and profile.status = 'active'
  ), 'tout')
$$;

create or replace function public.normalize_transport(p_transport text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case lower(btrim(p_transport))
    when 'aérien' then 'aerien'
    when 'aerien' then 'aerien'
    when 'air' then 'aerien'
    when 'maritime' then 'maritime'
    when 'mer' then 'maritime'
    else lower(btrim(p_transport))
  end
$$;

create or replace function public.guard_profile_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  poste_code text;
  poste_scope text;
  active_admins integer;
begin
  if new.id is distinct from old.id then
    raise exception using errcode = '42501', message = 'PROFILE_ID_IMMUTABLE';
  end if;
  if auth.uid() is not null and not public.has_perm('postes.gerer') then
    raise exception using errcode = '42501', message = 'PROFILE_UPDATE_FORBIDDEN';
  end if;
  if new.poste_id is distinct from old.poste_id and new.poste_id is not null then
    select poste.code, poste.portee into poste_code, poste_scope
    from public.postes as poste where poste.id = new.poste_id;
    new.role := case poste_code
      when 'admin' then 'admin'
      when 'secretaire' then 'secretaire'
      when 'caissier' then 'caissier'
      when 'agent_maritime' then 'agent_maritime'
      when 'agent_aerien' then 'agent_aerien'
      when 'magasinier' then 'magasinier'
      else case poste_scope
        when 'maritime' then 'agent_maritime'
        when 'aerien' then 'agent_aerien'
        when 'magasinier' then 'magasinier'
        else 'agent'
      end
    end;
  end if;
  if new.status is distinct from old.status and (
    old.status <> 'pending' and new.status = 'pending'
    or old.status = 'pending' and new.status not in ('active', 'rejected')
  ) then
    raise exception using errcode = '23514', message = 'INVALID_PROFILE_STATUS_CHANGE';
  end if;
  if new.status = 'active' and new.poste_id is null then
    raise exception using errcode = '23514', message = 'ACTIVE_PROFILE_REQUIRES_POSTE';
  end if;
  if old.id = auth.uid() and old.role = 'admin' and new.status <> 'active' then
    raise exception using errcode = '42501', message = 'ADMIN_CANNOT_DISABLE_SELF';
  end if;
  if old.status = 'active' and old.role = 'admin'
    and (new.status <> 'active' or new.role <> 'admin') then
    select count(*) into active_admins
    from public.profiles as profile
    where profile.id <> old.id and profile.status = 'active' and profile.role = 'admin';
    if active_admins = 0 then
      raise exception using errcode = '42501', message = 'LAST_ACTIVE_ADMIN_REQUIRED';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_update_guard on public.profiles;
create trigger profiles_update_guard
  before update on public.profiles
  for each row execute function public.guard_profile_update();

create or replace function public.audit_profile_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_poste text;
  new_poste text;
begin
  if new.poste_id is distinct from old.poste_id then
    select nom into old_poste from public.postes where id = old.poste_id;
    select nom into new_poste from public.postes where id = new.poste_id;
    insert into public.activity (date, user_id, utilisateur, action, element)
    values (now(), auth.uid(), coalesce((select nom from public.profiles where id = auth.uid()), 'Équipe'),
      'Modification', 'Poste de ' || old.nom || ' : ' || coalesce(old_poste, 'aucun') || ' → ' || coalesce(new_poste, 'aucun'));
  end if;
  if new.status is distinct from old.status then
    insert into public.activity (date, user_id, utilisateur, action, element)
    values (now(), auth.uid(), coalesce((select nom from public.profiles where id = auth.uid()), 'Équipe'),
      'Modification', 'Statut du compte ' || coalesce(new.nom, new.email, old.id::text) || ' : ' || old.status || ' → ' || new.status);
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_update_activity on public.profiles;
create trigger profiles_update_activity
  after update on public.profiles
  for each row execute function public.audit_profile_update();

create or replace function public.guard_poste_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.systeme or exists (select 1 from public.profiles where poste_id = old.id) then
      raise exception using errcode = '42501', message = 'POSTE_PROTEGE_OU_ATTRIBUE';
    end if;
    return old;
  end if;
  if old.code is not null and (
    new.code is distinct from old.code
    or new.systeme is distinct from true
    or new.portee is distinct from old.portee
  ) then
    raise exception using errcode = '42501', message = 'POSTE_SYSTEME_PROTEGE';
  end if;
  return new;
end;
$$;

drop trigger if exists postes_guard on public.postes;
create trigger postes_guard
  before update or delete on public.postes
  for each row execute function public.guard_poste_changes();

create or replace function public.audit_poste_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  poste_name text;
  action_name text;
begin
  poste_name := case when tg_op = 'DELETE' then old.nom else new.nom end;
  action_name := case when tg_op = 'INSERT' then 'Création'
    when tg_op = 'DELETE' then 'Suppression' else 'Modification' end;
  insert into public.activity (date, user_id, utilisateur, action, element)
  values (now(), auth.uid(), coalesce((select nom from public.profiles where id = auth.uid()), 'Équipe'),
    action_name, 'Poste ' || poste_name);
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists postes_activity on public.postes;
create trigger postes_activity
  after insert or update or delete on public.postes
  for each row execute function public.audit_poste_change();

create or replace function public.save_poste_permissions(p_poste_id uuid, p_permission_keys text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  poste_name text;
  poste_code text;
begin
  if not public.has_perm('postes.gerer') then
    raise exception using errcode = '42501', message = 'POSTE_PERMISSION_FORBIDDEN';
  end if;
  select nom, code into poste_name, poste_code
  from public.postes where id = p_poste_id for update;
  if poste_name is null then
    raise exception using errcode = '23503', message = 'POSTE_NOT_FOUND';
  end if;
  if poste_code = 'admin' and (
    p_permission_keys is null
    or not ('postes.gerer' = any(p_permission_keys))
    or not ('utilisateurs.gerer' = any(p_permission_keys))
  ) then
    raise exception using errcode = '42501', message = 'ADMIN_POSTE_PERMISSIONS_REQUIRED';
  end if;
  if coalesce(poste_code, '') <> 'admin' and 'postes.gerer' = any(p_permission_keys) then
    raise exception using errcode = '42501', message = 'POSTE_MANAGEMENT_RESERVED';
  end if;
  delete from public.poste_permissions where poste_id = p_poste_id;
  insert into public.poste_permissions (poste_id, permission_key)
  select p_poste_id, requested.permission_key
  from (select distinct unnest(p_permission_keys) as permission_key) as requested;
  insert into public.activity (date, user_id, utilisateur, action, element)
  values (now(), auth.uid(), coalesce((select nom from public.profiles where id = auth.uid()), 'Équipe'),
    'Modification', 'Fonctions du poste ' || poste_name);
end;
$$;

create or replace function public.prevent_magasinier_parcel_edits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_perm('colis.modifier')
    and public.has_perm('colis.statut')
    and (to_jsonb(new) - array['statut', 'date_arrivee', 'date_retrait'])
      <> (to_jsonb(old) - array['statut', 'date_arrivee', 'date_retrait']) then
    raise exception using errcode = '42501', message = 'PARCEL_FIELDS_FORBIDDEN';
  end if;
  return new;
end;
$$;

drop trigger if exists colis_permission_edit_guard on public.colis;
create trigger colis_permission_edit_guard
  before update on public.colis
  for each row execute function public.prevent_magasinier_parcel_edits();

create or replace function public.prevent_magasinier_conteneur_edits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_perm('conteneur.creer')
    and public.has_perm('conteneur.statut')
    and (to_jsonb(new) - array['statut', 'updated_at'])
      <> (to_jsonb(old) - array['statut', 'updated_at']) then
    raise exception using errcode = '42501', message = 'CONTAINER_FIELDS_FORBIDDEN';
  end if;
  return new;
end;
$$;

drop policy if exists permissions_read on public.permissions;
create policy permissions_read on public.permissions for select to authenticated
  using (public.my_role() is not null);
drop policy if exists postes_read on public.postes;
drop policy if exists postes_insert on public.postes;
drop policy if exists postes_update on public.postes;
drop policy if exists postes_delete on public.postes;
create policy postes_read on public.postes for select to authenticated
  using (public.my_role() is not null);
create policy postes_insert on public.postes for insert to authenticated
  with check (public.has_perm('postes.gerer') and code is null and not systeme);
create policy postes_update on public.postes for update to authenticated
  using (public.has_perm('postes.gerer'))
  with check (public.has_perm('postes.gerer'));
create policy postes_delete on public.postes for delete to authenticated
  using (public.has_perm('postes.gerer') and not systeme
    and not exists (select 1 from public.profiles where profiles.poste_id = postes.id));

drop policy if exists poste_permissions_read on public.poste_permissions;
create policy poste_permissions_read on public.poste_permissions for select to authenticated
  using (public.my_role() is not null);

drop policy if exists p_read on public.profiles;
drop policy if exists p_admin on public.profiles;
drop policy if exists profiles_approve on public.profiles;
drop policy if exists profiles_read on public.profiles;
drop policy if exists profiles_admin_update on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid()
    or (public.my_role() is not null and public.has_perm('utilisateurs.gerer')));
create policy profiles_admin_update on public.profiles for update to authenticated
  using (public.has_perm('postes.gerer'))
  with check (public.has_perm('postes.gerer'));

drop policy if exists c_read on public.clients;
drop policy if exists c_write on public.clients;
drop policy if exists c_insert on public.clients;
drop policy if exists c_update on public.clients;
create policy c_read on public.clients for select to authenticated
  using (
    public.has_perm('client.lire')
    and (
      public.my_scope() not in ('maritime', 'aerien')
      or exists (
        select 1 from public.colis as parcel
        where parcel.client_id = clients.id
          and (
            public.normalize_transport(parcel.transport) is null
            or public.normalize_transport(parcel.transport) = public.my_scope()
          )
      )
    )
  );
create policy c_insert on public.clients for insert to authenticated
  with check (public.has_perm('client.gerer'));
create policy c_update on public.clients for update to authenticated
  using (public.has_perm('client.gerer'))
  with check (public.has_perm('client.gerer'));

drop policy if exists k_read on public.colis;
drop policy if exists k_write on public.colis;
drop policy if exists k_insert on public.colis;
drop policy if exists k_update on public.colis;
create policy k_read on public.colis for select to authenticated
  using (
    public.has_perm('colis.lire')
    and (
      public.my_scope() not in ('maritime', 'aerien')
      or public.normalize_transport(transport) is null
      or public.normalize_transport(transport) = public.my_scope()
    )
  );
create policy k_insert on public.colis for insert to authenticated
  with check (
    public.has_perm('colis.creer')
    and (
      public.my_scope() not in ('maritime', 'aerien')
      or public.normalize_transport(transport) = public.my_scope()
    )
  );
create policy k_update on public.colis for update to authenticated
  using (
    (public.has_perm('colis.modifier') or public.has_perm('colis.statut'))
    and (
      public.my_scope() not in ('maritime', 'aerien')
      or public.normalize_transport(transport) = public.my_scope()
    )
  )
  with check (
    (public.has_perm('colis.modifier') or public.has_perm('colis.statut'))
    and (
      public.my_scope() not in ('maritime', 'aerien')
      or public.normalize_transport(transport) = public.my_scope()
    )
  );

drop policy if exists d_read on public.docs;
drop policy if exists d_insert on public.docs;
drop policy if exists d_update on public.docs;
drop policy if exists d_del on public.docs;
create policy d_read on public.docs for select to authenticated
  using (
    (type = 'devis' and public.has_perm('devis.voir')
      or type = 'recu' and public.has_perm('recu.voir'))
    and (
      public.my_scope() not in ('maritime', 'aerien')
      or (type = 'devis' and exists (
        select 1 from public.colis as parcel
        where parcel.id = docs.colis_id
          and public.normalize_transport(parcel.transport) = public.my_scope()
      ))
    )
  );
create policy d_insert on public.docs for insert to authenticated
  with check (
    (type = 'devis' and public.has_perm('devis.creer')
      or type = 'recu' and public.has_perm('recu.creer'))
    and (
      public.my_scope() not in ('maritime', 'aerien')
      or (type = 'devis' and exists (
        select 1 from public.colis as parcel
        where parcel.id = docs.colis_id
          and public.normalize_transport(parcel.transport) = public.my_scope()
      ))
    )
  );
create policy d_update on public.docs for update to authenticated
  using (
    not annule and (
      type = 'recu' and public.has_perm('document.annuler')
      or type = 'devis' and public.has_perm('devis.annuler')
    )
  )
  with check (
    annule and annule_par = auth.uid() and (
      type = 'recu' and public.has_perm('document.annuler')
      or type = 'devis' and public.has_perm('devis.annuler')
    )
  );

drop policy if exists activity_read on public.activity;
drop policy if exists activity_insert on public.activity;
create policy activity_read on public.activity for select to authenticated
  using (public.has_perm('journal.voir'));
create policy activity_insert on public.activity for insert to authenticated
  with check (public.has_perm('journal.ecrire'));

drop policy if exists closures_read on public.closures;
drop policy if exists closures_insert on public.closures;
create policy closures_read on public.closures for select to authenticated
  using (public.has_perm('cloture.tout_voir') or (
    public.has_perm('cloture.lire') and caissier_id = auth.uid()
  ));
create policy closures_insert on public.closures for insert to authenticated
  with check (
    public.has_perm('cloture.faire')
    and (public.has_perm('cloture.tout_voir') or caissier_id = auth.uid())
  );

drop policy if exists settings_admin on public.settings;
drop policy if exists settings_admin_insert on public.settings;
drop policy if exists settings_admin_update on public.settings;
create policy settings_admin_insert on public.settings for insert to authenticated
  with check (public.has_perm('reglages.modifier'));
create policy settings_admin_update on public.settings for update to authenticated
  using (public.has_perm('reglages.modifier'))
  with check (public.has_perm('reglages.modifier'));

drop policy if exists conteneurs_read on public.conteneurs;
drop policy if exists conteneurs_insert on public.conteneurs;
drop policy if exists conteneurs_update on public.conteneurs;
create policy conteneurs_read on public.conteneurs for select to authenticated
  using (
    public.has_perm('conteneur.lire')
    and (
      public.my_scope() not in ('maritime', 'aerien')
      or mode = public.my_scope()
    )
  );
create policy conteneurs_insert on public.conteneurs for insert to authenticated
  with check (
    public.has_perm('conteneur.creer')
    and (public.my_scope() not in ('maritime', 'aerien') or mode = public.my_scope())
  );
create policy conteneurs_update on public.conteneurs for update to authenticated
  using (
    (public.has_perm('conteneur.creer') or public.has_perm('conteneur.statut'))
    and (public.my_scope() not in ('maritime', 'aerien') or mode = public.my_scope())
  )
  with check (
    (public.my_scope() = 'magasinier'
      and public.has_perm('conteneur.statut') and statut in ('arrive', 'decharge'))
    or (
      public.my_scope() <> 'magasinier'
      and (public.has_perm('conteneur.creer') or public.has_perm('conteneur.statut'))
      and (public.my_scope() not in ('maritime', 'aerien') or mode = public.my_scope())
    )
  );

drop policy if exists colis_events_read on public.colis_events;
drop policy if exists colis_events_insert on public.colis_events;
create policy colis_events_read on public.colis_events for select to authenticated
  using (exists (
    select 1 from public.colis as parcel where parcel.id = colis_events.colis_id
  ));
create policy colis_events_insert on public.colis_events for insert to authenticated
  with check (
    type = 'note' and public.has_perm('colis.note') and created_by = auth.uid()
    and exists (select 1 from public.colis as parcel where parcel.id = colis_events.colis_id)
  );

alter table public.permissions enable row level security;
alter table public.postes enable row level security;
alter table public.poste_permissions enable row level security;

revoke all on table public.permissions from public, anon, authenticated;
grant select on table public.permissions to authenticated;
revoke all on table public.postes from public, anon, authenticated;
grant select on table public.postes to authenticated;
grant insert (nom, description, portee) on table public.postes to authenticated;
grant update (nom, description, portee) on table public.postes to authenticated;
grant delete on table public.postes to authenticated;
revoke all on table public.poste_permissions from public, anon, authenticated;
grant select on table public.poste_permissions to authenticated;
revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;
revoke update on table public.profiles from authenticated;
grant update (nom, poste_id, status, reviewed_by, reviewed_at) on table public.profiles to authenticated;
grant select, insert on table public.activity to authenticated;

revoke all on function public.has_perm(text) from public, anon;
grant execute on function public.has_perm(text) to authenticated;
revoke all on function public.my_scope() from public, anon;
grant execute on function public.my_scope() to authenticated;
revoke all on function public.normalize_transport(text) from public, anon;
grant execute on function public.normalize_transport(text) to authenticated;
revoke all on function public.guard_profile_update() from public, anon, authenticated;
revoke all on function public.audit_profile_update() from public, anon, authenticated;
revoke all on function public.guard_poste_changes() from public, anon, authenticated;
revoke all on function public.audit_poste_change() from public, anon, authenticated;
revoke all on function public.save_poste_permissions(uuid, text[]) from public, anon;
grant execute on function public.save_poste_permissions(uuid, text[]) to authenticated;
revoke all on function public.prevent_magasinier_parcel_edits() from public, anon, authenticated;
revoke all on function public.prevent_magasinier_conteneur_edits() from public, anon, authenticated;

create or replace function public.resolve_client_id(p_local_id text, p_nom text, p_tel text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  resolved_id uuid;
begin
  if not public.has_perm('client.gerer') then
    raise exception using errcode = '42501', message = 'CLIENT_CREATE_FORBIDDEN';
  end if;
  if nullif(trim(p_nom), '') is null or nullif(trim(p_tel), '') is null then
    raise exception using errcode = '23514', message = 'CLIENT_FIELDS_REQUIRED';
  end if;
  insert into public.clients (local_id, nom, tel)
  values (p_local_id, trim(p_nom), trim(p_tel))
  on conflict (tel) do update set tel = excluded.tel
  returning id into resolved_id;
  return resolved_id;
end;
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
    if not public.has_perm('recu.creer') then
      raise exception using errcode = '42501', message = 'RECEIPT_NUMBER_FORBIDDEN';
    end if;
    loop
      candidate := lpad(nextval('public.recu_seq')::text, 7, '0');
      exit when not exists (select 1 from public.docs where numero = candidate);
    end loop;
  elsif t = 'devis' then
    if not public.has_perm('devis.creer') then
      raise exception using errcode = '42501', message = 'QUOTE_NUMBER_FORBIDDEN';
    end if;
    loop
      candidate := 'D-' || lpad(nextval('public.devis_seq')::text, 4, '0');
      exit when not exists (select 1 from public.docs where numero = candidate);
    end loop;
  else
    raise exception using errcode = '22023', message = 'UNKNOWN_DOCUMENT_TYPE';
  end if;
  return candidate;
end;
$$;

revoke all on function public.resolve_client_id(text, text, text) from public, anon;
grant execute on function public.resolve_client_id(text, text, text) to authenticated;
revoke all on function public.next_numero(text) from public, anon;
grant execute on function public.next_numero(text) to authenticated;

commit;

-- Contrôles à lancer après la migration.
-- 1) Présence des tables et colonnes principales.
-- select to_regclass('public.permissions') as permissions,
--        to_regclass('public.postes') as postes,
--        to_regclass('public.poste_permissions') as poste_permissions,
--        to_regclass('public.profiles') as profiles;
--
-- 2) Liste des règles d’accès liées aux postes et aux profils.
-- select schemaname, tablename, policyname, cmd
-- from pg_policies
-- where schemaname = 'public'
--   and tablename in ('permissions', 'postes', 'poste_permissions', 'profiles')
-- order by tablename, policyname;
--
-- 3) Droits explicites du rôle authentifié.
-- select object_name,
--        has_table_privilege('authenticated', object_name, 'SELECT') as can_select,
--        has_table_privilege('authenticated', object_name, 'INSERT') as can_insert,
--        has_table_privilege('authenticated', object_name, 'UPDATE') as can_update,
--        has_table_privilege('authenticated', object_name, 'DELETE') as can_delete
-- from (values
--   ('public.permissions'), ('public.postes'), ('public.poste_permissions')
-- ) as objects(object_name);
--
-- 4) Sous un profil non administrateur actif, vérifier que les deux changements restent sans effet.
-- Remplacer la valeur JWT par celle du premier profil actif non administrateur.
-- begin;
-- select set_config('request.jwt.claim.sub',
--   (select id::text from public.profiles where status = 'active' and role <> 'admin' limit 1), true);
-- set local role authenticated;
-- update public.profiles set poste_id = gen_random_uuid() where id = auth.uid() returning id;
-- update public.profiles set status = 'disabled' where id = auth.uid() returning id;
-- rollback;
--
-- Test d’insertion à lancer séparément avec un administrateur actif; l’insertion est annulée.
-- begin;
-- select set_config('request.jwt.claim.sub',
--   (select id::text from public.profiles where status = 'active' and role = 'admin' limit 1), true);
-- set local role authenticated;
-- insert into public.postes (nom, description, portee)
-- values ('Test temporaire', 'Vérification des droits', 'tout');
-- rollback;
