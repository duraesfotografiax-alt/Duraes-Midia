-- App Propósitos da Igreja (versão com grupos e convite)
-- Cole tudo no Supabase > SQL Editor > Run. Pode rodar mais de uma vez.

-- limpa a versão de teste anterior
drop table if exists prop_state, prop_hosts, prop_config cascade;
drop function if exists prop_is_host();
alter table if exists prop_groups add column if not exists custom jsonb not null default '[]';

create table if not exists prop_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  host_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  code text unique not null default substr(md5(random()::text || clock_timestamp()::text), 1, 8),
  purposes text[] not null default '{}',
  playlist text,
  custom jsonb not null default '[]',
  created_at timestamptz default now()
);
create table if not exists prop_members (
  group_id uuid references prop_groups(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade default auth.uid(),
  name text,
  data jsonb not null default '{}',
  updated_at timestamptz default now(),
  primary key (group_id, user_id)
);
alter table prop_groups  enable row level security;
alter table prop_members enable row level security;

create or replace function prop_is_group_host(g uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists(select 1 from prop_groups where id = g and host_id = auth.uid());
$$;
create or replace function prop_is_member(g uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists(select 1 from prop_members where group_id = g and user_id = auth.uid());
$$;

drop policy if exists "grupos ler" on prop_groups;
drop policy if exists "grupos editar" on prop_groups;
drop policy if exists "grupos apagar" on prop_groups;
create policy "grupos ler" on prop_groups for select to authenticated
  using (host_id = auth.uid() or prop_is_member(id));
create policy "grupos editar" on prop_groups for update to authenticated
  using (host_id = auth.uid()) with check (host_id = auth.uid());
create policy "grupos apagar" on prop_groups for delete to authenticated
  using (host_id = auth.uid());

drop policy if exists "membros ler" on prop_members;
drop policy if exists "membros salvar" on prop_members;
drop policy if exists "membros sair" on prop_members;
-- quem está no grupo vê o progresso de todos do grupo
create policy "membros ler" on prop_members for select to authenticated
  using (prop_is_member(group_id) or prop_is_group_host(group_id));
create policy "membros salvar" on prop_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "membros sair" on prop_members for delete to authenticated
  using (user_id = auth.uid() or prop_is_group_host(group_id));

-- criar grupo (quem cria vira anfitrião)
create or replace function prop_create_group(p_name text, p_purposes text[], p_member_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare gid uuid;
begin
  if auth.uid() is null then raise exception 'faça login'; end if;
  insert into prop_groups (name, host_id, purposes) values (p_name, auth.uid(), coalesce(p_purposes,'{}'))
    returning id into gid;
  insert into prop_members (group_id, user_id, name) values (gid, auth.uid(), p_member_name);
  return gid;
end $$;

-- entrar pelo link de convite (vira integrante)
create or replace function prop_join(p_code text, p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare gid uuid;
begin
  if auth.uid() is null then raise exception 'faça login'; end if;
  select id into gid from prop_groups where code = p_code;
  if gid is null then raise exception 'convite não encontrado'; end if;
  insert into prop_members (group_id, user_id, name) values (gid, auth.uid(), p_name)
    on conflict (group_id, user_id) do nothing;
  return gid;
end $$;

grant execute on function prop_create_group(text, text[], text) to authenticated;
grant execute on function prop_join(text, text) to authenticated;
