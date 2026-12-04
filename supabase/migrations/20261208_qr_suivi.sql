-- À exécuter après le schéma principal et les migrations ajoutant public.colis.date_arrivee.
begin;

-- Données minimales destinées au suivi public; aucun nom, téléphone ou montant n'est exposé.
create or replace function public.suivi_colis_public(p_reference text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'ref', parcel.ref,
    'statut', parcel.statut,
    'date_arrivee', parcel.date_arrivee
  )
  from public.colis as parcel
  where parcel.ref = pg_catalog.btrim(coalesce(p_reference, ''))
  limit 1
$$;

revoke all on function public.suivi_colis_public(text) from public, anon, authenticated;
grant execute on function public.suivi_colis_public(text) to anon;

commit;
