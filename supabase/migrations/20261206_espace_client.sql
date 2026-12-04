-- À exécuter une seule fois
begin;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

insert into public.permissions (key, libelle, groupe) values
  ('client.importer', 'Importer des clients', 'Clients'),
  ('client.acces', 'Gérer les accès clients', 'Clients')
on conflict (key) do update
set libelle = excluded.libelle, groupe = excluded.groupe;

insert into public.poste_permissions (poste_id, permission_key)
select poste.id, permission.key
from public.postes as poste
cross join public.permissions as permission
where poste.code = 'admin'
  and permission.key in ('client.importer', 'client.acces')
on conflict do nothing;

insert into public.poste_permissions (poste_id, permission_key)
select poste.id, permission.key
from public.postes as poste
cross join public.permissions as permission
where poste.code = 'secretaire'
  and permission.key in ('client.importer', 'client.acces')
on conflict do nothing;

create table if not exists public.client_acces (
  client_id uuid primary key references public.clients(id) on delete cascade,
  identifiant text unique not null,
  mot_de_passe_hash text not null,
  doit_changer boolean not null default true,
  actif boolean not null default true,
  echecs integer not null default 0,
  bloque_jusqua timestamptz,
  derniere_connexion timestamptz,
  cree_par uuid references public.profiles(id),
  cree_le timestamptz not null default now(),
  mis_a_jour_le timestamptz not null default now()
);

create table if not exists public.client_sessions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  jeton_hash text unique not null,
  expire_le timestamptz not null,
  cree_le timestamptz not null default now()
);
create index if not exists client_sessions_expire_le_idx
  on public.client_sessions(expire_le);
create index if not exists client_sessions_client_id_idx
  on public.client_sessions(client_id);

alter table public.client_acces enable row level security;
alter table public.client_sessions enable row level security;
revoke all on table public.client_acces from public, anon, authenticated;
revoke all on table public.client_sessions from public, anon, authenticated;

alter table public.colis_events
  add column if not exists visible_client boolean not null default false;
update public.colis_events
set visible_client = true
where type in ('affecte', 'depart', 'arrivee', 'decharge');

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
    insert into public.colis_events (colis_id, conteneur_id, type, created_by, visible_client)
    select parcel.id, new.id, event_type, auth.uid(), true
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
      insert into public.colis_events (colis_id, conteneur_id, type, created_by, visible_client)
      values (new.id, new.conteneur_id, 'affecte', auth.uid(), true);
    end if;
  elsif new.conteneur_id is not null and new.conteneur_id is distinct from old.conteneur_id then
    insert into public.colis_events (colis_id, conteneur_id, type, created_by, visible_client)
    values (new.id, new.conteneur_id, 'affecte', auth.uid(), true);
  end if;
  return new;
end;
$$;

drop policy if exists colis_events_insert on public.colis_events;
create policy colis_events_insert on public.colis_events for insert to authenticated
  with check (
    type = 'note' and public.has_perm('colis.note')
    and created_by = auth.uid()
    and visible_client in (true, false)
    and exists (
      select 1 from public.colis as parcel
      where parcel.id = colis_events.colis_id
    )
  );

revoke all on function public.log_conteneur_status_event() from public, anon, authenticated;
revoke all on function public.log_colis_conteneur_assignment() from public, anon, authenticated;

create or replace function public.normaliser_tel(p_tel text)
returns text
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  normalized text;
begin
  normalized := pg_catalog.regexp_replace(
    pg_catalog.btrim(coalesce(p_tel, '')),
    '[[:space:].-]',
    '',
    'g'
  );
  if normalized ~ '^\+237[0-9]{9}$' then
    return pg_catalog.substr(normalized, 5);
  elsif normalized ~ '^00237[0-9]{9}$' then
    return pg_catalog.substr(normalized, 6);
  elsif normalized ~ '^237[0-9]{9}$' then
    return pg_catalog.substr(normalized, 4);
  elsif normalized ~ '^[0-9]{9}$' then
    return normalized;
  elsif normalized ~ '^\+[0-9]+$' then
    return normalized;
  elsif normalized ~ '^00[0-9]+$' then
    return '+' || pg_catalog.substr(normalized, 3);
  end if;
  return null;
end;
$$;

create or replace function public.client_sessions_cleanup_internal()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.client_sessions
  where expire_le <= pg_catalog.now()
$$;

create or replace function public.client_session_interne(p_jeton text)
returns table(client_id uuid, session_id uuid, doit_changer boolean)
language sql
security definer
set search_path = ''
as $$
  select access.client_id, session_row.id, access.doit_changer
  from public.client_sessions as session_row
  join public.client_acces as access on access.client_id = session_row.client_id
  where session_row.jeton_hash = pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(coalesce(p_jeton, ''), 'UTF8'),
      'sha256'
    ),
    'hex'
  )
    and session_row.expire_le > pg_catalog.now()
    and access.actif
$$;

create or replace function public.client_log_activity_internal(p_action text, p_element text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.activity (date, user_id, utilisateur, action, element)
  values (
    pg_catalog.now(),
    auth.uid(),
    coalesce(
      (select nullif(pg_catalog.btrim(profile.nom), '')
       from public.profiles as profile where profile.id = auth.uid()),
      'Équipe'
    ),
    p_action,
    p_element
  );
end;
$$;

create or replace function public.client_issue_access_internal(p_client_id uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  client_row public.clients%rowtype;
  identifier text;
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  random_bytes bytea;
  password text := '';
  password_hash text;
  i integer;
begin
  select client.* into client_row
  from public.clients as client
  where client.id = p_client_id;
  if not found then
    raise exception using errcode = '22023', message = 'Client introuvable.';
  end if;
  identifier := public.normaliser_tel(client_row.tel);
  if identifier is null then
    raise exception using errcode = '22023', message = 'Téléphone invalide.';
  end if;

  random_bytes := extensions.gen_random_bytes(8);
  for i in 0..7 loop
    password := password || pg_catalog.substr(
      alphabet,
      (pg_catalog.get_byte(random_bytes, i) % pg_catalog.length(alphabet)) + 1,
      1
    );
  end loop;
  password_hash := extensions.crypt(password, extensions.gen_salt('bf'));

  insert into public.client_acces (
    client_id, identifiant, mot_de_passe_hash, doit_changer, actif,
    echecs, bloque_jusqua, cree_par, mis_a_jour_le
  )
  values (
    client_row.id, identifier, password_hash, true, true,
    0, null, auth.uid(), pg_catalog.now()
  )
  on conflict (client_id) do update
  set identifiant = excluded.identifiant,
      mot_de_passe_hash = excluded.mot_de_passe_hash,
      doit_changer = true,
      actif = true,
      echecs = 0,
      bloque_jusqua = null,
      cree_par = auth.uid(),
      mis_a_jour_le = pg_catalog.now();

  delete from public.client_sessions
  where client_id = client_row.id;

  perform public.client_log_activity_internal(
    p_action,
    'Accès client : ' || client_row.nom
  );

  return pg_catalog.jsonb_build_object(
    'client_id', client_row.id,
    'nom', client_row.nom,
    'identifiant', identifier,
    'mot_de_passe', password
  );
end;
$$;

create or replace function public.lister_acces_clients()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_perm('client.importer') and not public.has_perm('client.acces') then
    raise exception using errcode = '42501', message = 'Action non autorisée.';
  end if;
  return (
    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'client_id', client.id,
          'nom', client.nom,
          'tel', client.tel,
          'acces', case
            when access.client_id is null then 'aucun'
            when not access.actif then 'desactive'
            when access.doit_changer then 'a_changer'
            else 'actif'
          end
        )
        order by pg_catalog.lower(client.nom), client.id
      ),
      '[]'::jsonb
    )
    from public.clients as client
    left join public.client_acces as access on access.client_id = client.id
  );
end;
$$;

create or replace function public.importer_clients(p_lignes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ligne jsonb;
  line_number integer := 0;
  client_name text;
  identifier text;
  created boolean;
  created_count integer := 0;
  updated_count integer := 0;
  ignored jsonb := '[]'::jsonb;
begin
  if not public.has_perm('client.importer') then
    raise exception using errcode = '42501', message = 'Action non autorisée.';
  end if;
  if p_lignes is null or pg_catalog.jsonb_typeof(p_lignes) <> 'array' then
    raise exception using errcode = '22023', message = 'Liste invalide.';
  end if;
  if pg_catalog.jsonb_array_length(p_lignes) > 2000 then
    raise exception using errcode = '22023', message = 'Limite de 2 000 lignes dépassée.';
  end if;

  for ligne in select value from pg_catalog.jsonb_array_elements(p_lignes)
  loop
    line_number := line_number + 1;
    client_name := nullif(pg_catalog.btrim(ligne ->> 'nom'), '');
    identifier := public.normaliser_tel(ligne ->> 'tel');
    if client_name is null then
      ignored := ignored || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'ligne', line_number, 'raison', 'Nom manquant.'
      ));
      continue;
    end if;
    if identifier is null then
      ignored := ignored || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'ligne', line_number, 'raison', 'Téléphone invalide.'
      ));
      continue;
    end if;

    insert into public.clients (nom, tel)
    values (client_name, identifier)
    on conflict (tel) do update set nom = excluded.nom
    returning (xmax = 0) into created;
    if created then
      created_count := created_count + 1;
    else
      updated_count := updated_count + 1;
    end if;
  end loop;

  if created_count + updated_count > 0 then
    perform public.client_log_activity_internal(
      'Import',
      'Clients : ' || created_count::text || ' créé(s), ' || updated_count::text || ' mis à jour'
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'crees', created_count,
    'mis_a_jour', updated_count,
    'ignores', ignored
  );
end;
$$;

create or replace function public.generer_acces_clients(p_client_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  client_row record;
  access_results jsonb := '[]'::jsonb;
  failures jsonb := '[]'::jsonb;
  access_result jsonb;
begin
  if not public.has_perm('client.acces') then
    raise exception using errcode = '42501', message = 'Action non autorisée.';
  end if;
  if coalesce(pg_catalog.cardinality(p_client_ids), 0) > 2000 then
    raise exception using errcode = '22023', message = 'Sélection trop importante.';
  end if;
  for client_row in
    select client.id, client.nom
    from public.clients as client
    where client.id = any(coalesce(p_client_ids, array[]::uuid[]))
    order by client.id
  loop
    begin
      if exists (
        select 1 from public.client_acces as access
        where access.client_id = client_row.id
      ) then
        failures := failures || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'client_id', client_row.id,
            'nom', client_row.nom,
            'raison', 'Un accès existe déjà.'
          )
        );
      else
        access_result := public.client_issue_access_internal(client_row.id, 'Création');
        access_results := access_results || pg_catalog.jsonb_build_array(access_result);
      end if;
    exception when others then
      failures := failures || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'client_id', client_row.id,
          'nom', client_row.nom,
          'raison', 'Impossible de générer l’accès pour ce client.'
        )
      );
    end;
  end loop;
  return pg_catalog.jsonb_build_object('acces', access_results, 'echecs', failures);
end;
$$;

create or replace function public.reinitialiser_acces_client(p_client_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_perm('client.acces') then
    raise exception using errcode = '42501', message = 'Action non autorisée.';
  end if;
  return public.client_issue_access_internal(p_client_id, 'Réinitialisation');
end;
$$;

create or replace function public.desactiver_acces_client(p_client_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  client_name text;
begin
  if not public.has_perm('client.acces') then
    raise exception using errcode = '42501', message = 'Action non autorisée.';
  end if;
  select client.nom into client_name
  from public.clients as client
  where client.id = p_client_id;
  update public.client_acces
  set actif = false, mis_a_jour_le = pg_catalog.now()
  where client_id = p_client_id;
  if not found then
    return false;
  end if;
  delete from public.client_sessions where client_id = p_client_id;
  perform public.client_log_activity_internal(
    'Désactivation',
    'Accès client : ' || coalesce(client_name, p_client_id::text)
  );
  return true;
end;
$$;

create or replace function public.client_connexion(p_identifiant text, p_mot_de_passe text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  identifier text;
  access_row public.client_acces%rowtype;
  attempt_count integer;
  token text;
begin
  perform public.client_sessions_cleanup_internal();
  identifier := public.normaliser_tel(p_identifiant);
  if identifier is null then
    return pg_catalog.jsonb_build_object('erreur', 'Identifiant ou mot de passe incorrect.');
  end if;
  select access.* into access_row
  from public.client_acces as access
  where access.identifiant = identifier
  for update;
  if not found or not access_row.actif
    or (access_row.bloque_jusqua is not null and access_row.bloque_jusqua > pg_catalog.now()) then
    return pg_catalog.jsonb_build_object('erreur', 'Identifiant ou mot de passe incorrect.');
  end if;
  if access_row.bloque_jusqua is not null and access_row.bloque_jusqua <= pg_catalog.now() then
    update public.client_acces
    set echecs = 0, bloque_jusqua = null, mis_a_jour_le = pg_catalog.now()
    where client_id = access_row.client_id;
    access_row.echecs := 0;
  end if;
  if extensions.crypt(coalesce(p_mot_de_passe, ''), access_row.mot_de_passe_hash)
    is distinct from access_row.mot_de_passe_hash then
    attempt_count := access_row.echecs + 1;
    update public.client_acces
    set echecs = attempt_count,
        bloque_jusqua = case
          when attempt_count >= 5 then pg_catalog.now() + interval '15 minutes'
          else null
        end,
        mis_a_jour_le = pg_catalog.now()
    where client_id = access_row.client_id;
    return pg_catalog.jsonb_build_object('erreur', 'Identifiant ou mot de passe incorrect.');
  end if;

  update public.client_acces
  set echecs = 0, bloque_jusqua = null,
      derniere_connexion = pg_catalog.now(),
      mis_a_jour_le = pg_catalog.now()
  where client_id = access_row.client_id;
  token := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.client_sessions (client_id, jeton_hash, expire_le)
  values (
    access_row.client_id,
    pg_catalog.encode(extensions.digest(pg_catalog.convert_to(token, 'UTF8'), 'sha256'), 'hex'),
    pg_catalog.now() + interval '12 hours'
  );
  return pg_catalog.jsonb_build_object(
    'jeton', token,
    'doit_changer', access_row.doit_changer,
    'nom', (select client.nom from public.clients as client where client.id = access_row.client_id)
  );
end;
$$;

create or replace function public.client_changer_mot_de_passe(
  p_jeton text,
  p_ancien text,
  p_nouveau text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_session record;
  access_row public.client_acces%rowtype;
begin
  perform public.client_sessions_cleanup_internal();
  select * into current_session from public.client_session_interne(p_jeton) limit 1;
  if not found then
    return pg_catalog.jsonb_build_object('erreur', 'Identifiant ou mot de passe incorrect.');
  end if;
  select access.* into access_row
  from public.client_acces as access
  where access.client_id = current_session.client_id
  for update;
  if extensions.crypt(coalesce(p_ancien, ''), access_row.mot_de_passe_hash)
    is distinct from access_row.mot_de_passe_hash then
    return pg_catalog.jsonb_build_object('erreur', 'Identifiant ou mot de passe incorrect.');
  end if;
  if p_nouveau is null or pg_catalog.length(p_nouveau) < 8
    or p_nouveau !~ '[[:alpha:]]' or p_nouveau !~ '[[:digit:]]' then
    return pg_catalog.jsonb_build_object(
      'erreur',
      'Le nouveau mot de passe doit comporter au moins 8 caractères et inclure une lettre et un chiffre.'
    );
  end if;
  update public.client_acces
  set mot_de_passe_hash = extensions.crypt(p_nouveau, extensions.gen_salt('bf')),
      doit_changer = false, echecs = 0, bloque_jusqua = null,
      mis_a_jour_le = pg_catalog.now()
  where client_id = current_session.client_id;
  delete from public.client_sessions
  where client_id = current_session.client_id and id <> current_session.session_id;
  return pg_catalog.jsonb_build_object('ok', true);
end;
$$;

create or replace function public.client_deconnexion(p_jeton text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  perform public.client_sessions_cleanup_internal();
  delete from public.client_sessions
  where jeton_hash = pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(coalesce(p_jeton, ''), 'UTF8'),
      'sha256'
    ),
    'hex'
  );
  get diagnostics removed = row_count;
  return removed > 0;
end;
$$;

create or replace function public.client_espace(p_jeton text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_session record;
  client_name text;
begin
  perform public.client_sessions_cleanup_internal();
  select * into current_session from public.client_session_interne(p_jeton) limit 1;
  if not found then
    return pg_catalog.jsonb_build_object('erreur', 'Identifiant ou mot de passe incorrect.');
  end if;
  if current_session.doit_changer then
    return pg_catalog.jsonb_build_object('doit_changer', true);
  end if;
  select client.nom into client_name
  from public.clients as client where client.id = current_session.client_id;

  return pg_catalog.jsonb_build_object(
    'nom', client_name,
    'colis', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'ref', parcel.ref,
          'cartons', parcel.cartons,
          'emballage', parcel.emballage,
          'poids_kg', parcel.poids_kg,
          'cbm', parcel.cbm,
          'montant', parcel.montant,
          'statut', parcel.statut,
          'date_arrivee', parcel.date_arrivee,
          'date_retrait', parcel.date_retrait,
          'conteneur', container.numero,
          'mode', coalesce(container.mode, parcel.transport)
        ) order by parcel.created_at desc
      )
      from public.colis as parcel
      left join public.conteneurs as container on container.id = parcel.conteneur_id
      where parcel.client_id = current_session.client_id
    ), '[]'::jsonb),
    'documents', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'type', document.type,
          'numero', document.numero,
          'date', document.date,
          'montant', document.montant,
          'avance', document.avance,
          'reste', document.reste,
          'annule', document.annule
        ) order by document.date desc, document.numero
      )
      from public.docs as document
      join public.colis as parcel on parcel.id = document.colis_id
      where parcel.client_id = current_session.client_id
    ), '[]'::jsonb),
    'evenements', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'type', event.type,
          'ref', parcel.ref,
          'date', event.created_at,
          'message', event.message
        ) order by event.created_at desc
      )
      from public.colis_events as event
      join public.colis as parcel on parcel.id = event.colis_id
      where parcel.client_id = current_session.client_id
        and event.visible_client
    ), '[]'::jsonb),
    'conteneurs', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'numero', container.numero,
          'mode', container.mode,
          'statut', container.statut,
          'date_depart', container.date_depart,
          'date_arrivee_prevue', container.date_arrivee_prevue,
          'date_arrivee', container.date_arrivee
        ) order by container.numero
      )
      from (
        select distinct container_row.id, container_row.numero, container_row.mode,
          container_row.statut, container_row.date_depart,
          container_row.date_arrivee_prevue, container_row.date_arrivee
        from public.conteneurs as container_row
        join public.colis as parcel on parcel.conteneur_id = container_row.id
        where parcel.client_id = current_session.client_id
      ) as container
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.normaliser_tel(text) from public, anon, authenticated;
grant execute on function public.normaliser_tel(text) to authenticated;
revoke all on function public.client_sessions_cleanup_internal() from public, anon, authenticated;
revoke all on function public.client_session_interne(text) from public, anon, authenticated;
revoke all on function public.client_log_activity_internal(text, text) from public, anon, authenticated;
revoke all on function public.client_issue_access_internal(uuid, text) from public, anon, authenticated;
revoke all on function public.lister_acces_clients() from public, anon, authenticated;
grant execute on function public.lister_acces_clients() to authenticated;
revoke all on function public.importer_clients(jsonb) from public, anon, authenticated;
grant execute on function public.importer_clients(jsonb) to authenticated;
revoke all on function public.generer_acces_clients(uuid[]) from public, anon, authenticated;
grant execute on function public.generer_acces_clients(uuid[]) to authenticated;
revoke all on function public.reinitialiser_acces_client(uuid) from public, anon, authenticated;
grant execute on function public.reinitialiser_acces_client(uuid) to authenticated;
revoke all on function public.desactiver_acces_client(uuid) from public, anon, authenticated;
grant execute on function public.desactiver_acces_client(uuid) to authenticated;
revoke all on function public.client_connexion(text, text) from public, anon, authenticated;
grant execute on function public.client_connexion(text, text) to anon, authenticated;
revoke all on function public.client_changer_mot_de_passe(text, text, text) from public, anon, authenticated;
grant execute on function public.client_changer_mot_de_passe(text, text, text) to anon, authenticated;
revoke all on function public.client_deconnexion(text) from public, anon, authenticated;
grant execute on function public.client_deconnexion(text) to anon, authenticated;
revoke all on function public.client_espace(text) from public, anon, authenticated;
grant execute on function public.client_espace(text) to anon, authenticated;

commit;

-- Contrôles à lancer après la migration (ne modifient aucune donnée).
-- select to_regclass('public.client_acces') is not null as acces_existe,
--        to_regclass('public.client_sessions') is not null as sessions_existe;
-- select has_table_privilege('anon', 'public.client_acces', 'select') = false as anon_sans_acces_acces,
--        has_table_privilege('authenticated', 'public.client_acces', 'select') = false as utilisateur_sans_acces_acces,
--        has_table_privilege('anon', 'public.client_sessions', 'select') = false as anon_sans_acces_sessions,
--        has_table_privilege('authenticated', 'public.client_sessions', 'select') = false as utilisateur_sans_acces_sessions;
-- select routine.oid::regprocedure as fonction,
--        has_function_privilege('anon', routine.oid, 'execute') as anon_execute,
--        has_function_privilege('authenticated', routine.oid, 'execute') as utilisateur_execute
-- from pg_proc as routine
-- join pg_namespace as namespace on namespace.oid = routine.pronamespace
-- where namespace.nspname = 'public'
--   and routine.proname in (
--     'normaliser_tel', 'lister_acces_clients', 'importer_clients',
--     'generer_acces_clients', 'reinitialiser_acces_client', 'desactiver_acces_client',
--     'client_sessions_cleanup_internal', 'client_session_interne',
--     'client_log_activity_internal', 'client_issue_access_internal',
--     'log_conteneur_status_event', 'log_colis_conteneur_assignment',
--     'client_connexion', 'client_changer_mot_de_passe', 'client_deconnexion', 'client_espace'
--   )
-- order by routine.proname;
-- select pg_catalog.bool_and(
--          has_function_privilege('anon', routine.oid, 'execute')
--          = (routine.proname = any(array[
--            'client_connexion', 'client_changer_mot_de_passe',
--            'client_deconnexion', 'client_espace'
--          ]))
--        ) as droits_anon_conformes
-- from pg_proc as routine
-- join pg_namespace as namespace on namespace.oid = routine.pronamespace
-- where namespace.nspname = 'public'
--   and routine.proname in (
--     'normaliser_tel', 'lister_acces_clients', 'importer_clients',
--     'generer_acces_clients', 'reinitialiser_acces_client', 'desactiver_acces_client',
--     'client_sessions_cleanup_internal', 'client_session_interne',
--     'client_log_activity_internal', 'client_issue_access_internal',
--     'log_conteneur_status_event', 'log_colis_conteneur_assignment',
--     'client_connexion', 'client_changer_mot_de_passe', 'client_deconnexion', 'client_espace'
--   );
-- select schemaname, tablename, policyname, roles, cmd
-- from pg_policies
-- where schemaname = 'public' and tablename in ('client_acces', 'client_sessions', 'colis_events')
-- order by tablename, policyname;
--
-- Test transactionnel : exécuter après avoir remplacé l'UUID par un compte admin actif.
-- Les deux numéros sont générés pour limiter le risque de collision. Le ROLLBACK annule l'import,
-- les accès, les sessions et les compteurs d'échec.
-- begin;
-- select set_config('request.jwt.claim.sub', '<UUID_ADMIN_ACTIF>', true);
-- set local role authenticated;
-- do $test$
-- declare
--   suffix text := pg_catalog.lpad((pg_catalog.floor(pg_catalog.random() * 1000000000))::bigint::text, 9, '0');
--   phone_a text := '+2376' || pg_catalog.substr(suffix, 1, 8);
--   phone_b text := '+2376' || pg_catalog.substr(suffix, 2, 8);
--   client_ids uuid[];
--   generated jsonb;
--   credentials jsonb;
--   login_result jsonb;
--   index integer;
-- begin
--   perform public.importer_clients(pg_catalog.jsonb_build_array(
--     pg_catalog.jsonb_build_object('nom', 'Test espace A', 'tel', phone_a),
--     pg_catalog.jsonb_build_object('nom', 'Test espace B', 'tel', phone_b)
--   ));
--   select pg_catalog.array_agg(client.id) into client_ids
--   from public.clients as client
--   where client.tel in (public.normaliser_tel(phone_a), public.normaliser_tel(phone_b));
--   generated := public.generer_acces_clients(client_ids);
--   if pg_catalog.jsonb_array_length(generated -> 'acces') <> 2 then
--     raise exception 'La génération des deux accès de test a échoué.';
--   end if;
--   credentials := generated -> 'acces' -> 0;
--   login_result := public.client_connexion(
--     credentials ->> 'identifiant',
--     credentials ->> 'mot_de_passe'
--   );
--   if login_result ? 'erreur' or not (login_result ? 'jeton') then
--     raise exception 'Le test de connexion avec le mot de passe généré a échoué.';
--   end if;
--   perform public.client_deconnexion(login_result ->> 'jeton');
--   for index in 1..5 loop
--     login_result := public.client_connexion(credentials ->> 'identifiant', 'Mauvais123');
--   end loop;
--   login_result := public.client_connexion(
--     credentials ->> 'identifiant',
--     credentials ->> 'mot_de_passe'
--   );
--   if login_result ? 'jeton' then
--     raise exception 'Le blocage après cinq échecs n’a pas fonctionné.';
--   end if;
-- end;
-- $test$;
-- rollback;
