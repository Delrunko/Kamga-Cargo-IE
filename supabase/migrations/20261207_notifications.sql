-- À exécuter une seule fois, après 20261206_espace_client.sql.
-- client_espace suppose public.notifications avec client_id, statut, traite_le, type, colis_ids et conteneur_id.
begin;

-- Différence avec 20261206 : mémorise la connexion précédente.
alter table public.client_acces
  add column if not exists precedente_connexion timestamptz;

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
      -- Différence avec 20261206 : conserve l'ancienne date avant de la remplacer.
      precedente_connexion = derniere_connexion,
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
    -- Différence avec 20261206 : ajoute la connexion précédente et les notifications envoyées de ce client.
    'depuis', (
      select access.precedente_connexion
      from public.client_acces as access
      where access.client_id = current_session.client_id
    ),
    'notifications', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'type', notification.type,
          'date', notification.traite_le,
          'refs', coalesce((
            select pg_catalog.jsonb_agg(parcel.ref order by parcel_order.ordinality)
            from pg_catalog.unnest(notification.colis_ids) with ordinality
              as parcel_order(colis_id, ordinality)
            join public.colis as parcel on parcel.id = parcel_order.colis_id
            where parcel.client_id = current_session.client_id
          ), '[]'::jsonb),
          'conteneur', container.numero
        ) order by notification.traite_le desc
      )
      from public.notifications as notification
      left join public.conteneurs as container on container.id = notification.conteneur_id
      where notification.client_id = current_session.client_id
        and notification.statut = 'envoye'
        and notification.traite_le >= pg_catalog.now() - interval '30 days'
        and notification.traite_le <= pg_catalog.now()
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

-- Conserve exactement les droits de 20261206 pour ces fonctions : anon et authenticated seulement.
revoke all on function public.client_connexion(text, text) from public, anon, authenticated;
grant execute on function public.client_connexion(text, text) to anon, authenticated;
revoke all on function public.client_espace(text) from public, anon, authenticated;
grant execute on function public.client_espace(text) to anon, authenticated;

commit;

-- Contrôle des droits anon après la migration (ne modifie aucune donnée).
-- has_function_privilege('anon', ...) doit être vrai uniquement pour ces quatre fonctions.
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
