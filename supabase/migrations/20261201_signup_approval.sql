-- À exécuter après 20261201_remote_operations.sql.
begin;

alter table public.profiles add column if not exists status text not null default 'active';
alter table public.profiles add column if not exists reviewed_by uuid references public.profiles(id);
alter table public.profiles add column if not exists reviewed_at timestamptz;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin', 'secretaire', 'caissier', 'agent'));
alter table public.profiles drop constraint if exists profiles_status_check;
alter table public.profiles add constraint profiles_status_check
  check (status in ('pending', 'active', 'rejected'));

create or replace function public.my_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select role from public.profiles
  where id = auth.uid() and status = 'active'
$$;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, nom, email, role, status)
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'nom'), ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Nouvel utilisateur'
    ),
    new.email,
    'agent',
    'pending'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
drop trigger if exists create_profile_after_signup on auth.users;
create trigger create_profile_after_signup
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

drop policy if exists p_read on public.profiles;
create policy p_read on public.profiles for select to authenticated
  using (id = auth.uid() or my_role() in ('admin', 'secretaire'));

drop policy if exists profiles_approve on public.profiles;
create policy profiles_approve on public.profiles for update to authenticated
  using (status = 'pending' and my_role() in ('admin', 'secretaire'))
  with check (
    status in ('active', 'rejected')
    and reviewed_by = auth.uid()
    and (
      my_role() = 'admin'
      or (my_role() = 'secretaire' and role in ('agent', 'caissier'))
    )
  );

drop policy if exists d_insert on public.docs;
create policy d_insert on public.docs for insert to authenticated
  with check (
    my_role() in ('admin', 'secretaire', 'caissier')
    or (type = 'devis' and my_role() = 'agent')
  );

drop policy if exists activity_read on public.activity;
create policy activity_read on public.activity for select to authenticated
  using (my_role() in ('admin', 'secretaire'));

drop policy if exists closures_read on public.closures;
create policy closures_read on public.closures for select to authenticated
  using (my_role() in ('admin', 'secretaire') or caissier_id = auth.uid());

drop policy if exists closures_insert on public.closures;
create policy closures_insert on public.closures for insert to authenticated
  with check (my_role() in ('admin', 'secretaire') or caissier_id = auth.uid());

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
    if coalesce(public.my_role(), '') not in ('admin', 'secretaire', 'caissier', 'agent') then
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
