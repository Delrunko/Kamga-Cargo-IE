-- À exécuter après 20261201_signup_approval.sql.
begin;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin', 'secretaire', 'caissier', 'agent', 'agent_maritime', 'agent_aerien', 'magasinier'));

alter table public.colis add column if not exists transport text;
alter table public.colis drop constraint if exists colis_transport_check;
alter table public.colis add constraint colis_transport_check
  check (transport is null or transport in ('maritime', 'aerien'));

drop policy if exists c_read on public.clients;
create policy c_read on public.clients for select to authenticated
  using (
    public.my_role() is not null
    and (
      public.my_role() not in ('agent_maritime', 'agent_aerien')
      or exists (
        select 1 from public.colis k
        where k.client_id = clients.id
          and (
            k.transport is null
            or (public.my_role() = 'agent_maritime' and k.transport = 'maritime')
            or (public.my_role() = 'agent_aerien' and k.transport = 'aerien')
          )
      )
    )
  );

drop policy if exists c_insert on public.clients;
create policy c_insert on public.clients for insert to authenticated
  with check (public.my_role() in ('admin', 'secretaire', 'caissier', 'agent', 'agent_maritime', 'agent_aerien'));

drop policy if exists c_update on public.clients;
create policy c_update on public.clients for update to authenticated
  using (public.my_role() in ('admin', 'secretaire', 'caissier', 'agent', 'agent_maritime', 'agent_aerien'))
  with check (public.my_role() in ('admin', 'secretaire', 'caissier', 'agent', 'agent_maritime', 'agent_aerien'));

drop policy if exists k_read on public.colis;
create policy k_read on public.colis for select to authenticated
  using (
    public.my_role() is not null
    and (
      public.my_role() not in ('agent_maritime', 'agent_aerien')
      or transport is null
      or (public.my_role() = 'agent_maritime' and transport = 'maritime')
      or (public.my_role() = 'agent_aerien' and transport = 'aerien')
    )
  );

drop policy if exists k_insert on public.colis;
create policy k_insert on public.colis for insert to authenticated
  with check (
    public.my_role() in ('admin', 'secretaire', 'caissier', 'agent')
    or (public.my_role() = 'agent_maritime' and transport = 'maritime')
    or (public.my_role() = 'agent_aerien' and transport = 'aerien')
  );

drop policy if exists k_update on public.colis;
create policy k_update on public.colis for update to authenticated
  using (
    public.my_role() in ('admin', 'secretaire', 'caissier', 'agent', 'magasinier')
    or (public.my_role() = 'agent_maritime' and transport = 'maritime')
    or (public.my_role() = 'agent_aerien' and transport = 'aerien')
  )
  with check (
    public.my_role() in ('admin', 'secretaire', 'caissier', 'agent', 'magasinier')
    or (public.my_role() = 'agent_maritime' and transport = 'maritime')
    or (public.my_role() = 'agent_aerien' and transport = 'aerien')
  );

create or replace function public.prevent_magasinier_parcel_edits()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if public.my_role() = 'magasinier'
    and (to_jsonb(new) - array['statut', 'date_arrivee', 'date_retrait'])
      <> (to_jsonb(old) - array['statut', 'date_arrivee', 'date_retrait']) then
    raise exception 'Le magasinier ne peut modifier que le statut et les dates de traitement';
  end if;
  return new;
end;
$$;
drop trigger if exists magasinier_parcel_edit_guard on public.colis;
create trigger magasinier_parcel_edit_guard before update on public.colis
  for each row execute function public.prevent_magasinier_parcel_edits();

drop policy if exists d_read on public.docs;
create policy d_read on public.docs for select to authenticated
  using (
    public.my_role() in ('admin', 'secretaire', 'caissier')
    or (
      type = 'devis'
      and public.my_role() in ('agent', 'agent_maritime', 'agent_aerien')
      and (
        public.my_role() = 'agent'
        or exists (
          select 1 from public.colis k
          where k.id = docs.colis_id
            and (
              k.transport is null
              or (public.my_role() = 'agent_maritime' and k.transport = 'maritime')
              or (public.my_role() = 'agent_aerien' and k.transport = 'aerien')
            )
        )
      )
    )
  );

drop policy if exists d_insert on public.docs;
create policy d_insert on public.docs for insert to authenticated
  with check (
    public.my_role() in ('admin', 'secretaire', 'caissier')
    or (type = 'devis' and public.my_role() = 'agent')
    or (
      type = 'devis'
      and public.my_role() = 'agent_maritime'
      and exists (select 1 from public.colis k where k.id = docs.colis_id and k.transport = 'maritime')
    )
    or (
      type = 'devis'
      and public.my_role() = 'agent_aerien'
      and exists (select 1 from public.colis k where k.id = docs.colis_id and k.transport = 'aerien')
    )
  );

drop policy if exists profiles_approve on public.profiles;
create policy profiles_approve on public.profiles for update to authenticated
  using (status = 'pending' and public.my_role() in ('admin', 'secretaire'))
  with check (
    status in ('active', 'rejected')
    and reviewed_by = auth.uid()
    and (
      public.my_role() = 'admin'
      or (public.my_role() = 'secretaire' and role in ('agent', 'agent_maritime', 'agent_aerien', 'caissier', 'magasinier'))
    )
  );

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
    if coalesce(public.my_role(), '') not in ('admin', 'secretaire', 'caissier') then
      raise exception 'Permission refusée pour créer un reçu';
    end if;
    loop
      candidate := lpad(nextval('public.recu_seq')::text, 7, '0');
      exit when not exists (select 1 from public.docs where numero = candidate);
    end loop;
  elsif t = 'devis' then
    if coalesce(public.my_role(), '') not in ('admin', 'secretaire', 'caissier', 'agent', 'agent_maritime', 'agent_aerien') then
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

commit;
