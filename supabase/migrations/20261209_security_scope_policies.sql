-- À exécuter après 20261204_postes_permissions.sql et 20261208_qr_suivi.sql.
begin;

drop policy if exists colis_events_read on public.colis_events;
create policy colis_events_read on public.colis_events for select to authenticated
  using (
    public.has_perm('colis.lire')
    and exists (
      select 1
      from public.colis as parcel
      where parcel.id = colis_events.colis_id
        and (
          public.my_scope() not in ('maritime', 'aerien')
          or public.normalize_transport(parcel.transport) is null
          or public.normalize_transport(parcel.transport) = public.my_scope()
        )
    )
  );

drop policy if exists d_read on public.docs;
create policy d_read on public.docs for select to authenticated
  using (
    (type = 'devis' and public.has_perm('devis.voir')
      or type = 'recu' and public.has_perm('recu.voir'))
    and (
      public.my_scope() not in ('maritime', 'aerien')
      or exists (
        select 1
        from public.colis as parcel
        where parcel.id = docs.colis_id
          and public.normalize_transport(parcel.transport) = public.my_scope()
      )
    )
  );

drop policy if exists d_update on public.docs;
create policy d_update on public.docs for update to authenticated
  using (
    not annule
    and (
      type = 'recu' and public.has_perm('document.annuler')
      or type = 'devis' and public.has_perm('devis.annuler')
    )
    and (
      public.my_scope() not in ('maritime', 'aerien')
      or exists (
        select 1
        from public.colis as parcel
        where parcel.id = docs.colis_id
          and public.normalize_transport(parcel.transport) = public.my_scope()
      )
    )
  )
  with check (
    annule and annule_par = auth.uid()
    and (
      type = 'recu' and public.has_perm('document.annuler')
      or type = 'devis' and public.has_perm('devis.annuler')
    )
    and (
      public.my_scope() not in ('maritime', 'aerien')
      or exists (
        select 1
        from public.colis as parcel
        where parcel.id = docs.colis_id
          and public.normalize_transport(parcel.transport) = public.my_scope()
      )
    )
  );

commit;
