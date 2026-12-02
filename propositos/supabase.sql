-- App Propósitos da Igreja: cole no Supabase > SQL Editor > Run

create table if not exists prop_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  name text,
  data jsonb not null default '{}',
  updated_at timestamptz default now()
);
create table if not exists prop_hosts (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table if not exists prop_config (
  key text primary key,
  value text
);

alter table prop_state  enable row level security;
alter table prop_hosts  enable row level security;
alter table prop_config enable row level security;

create or replace function prop_is_host() returns boolean
language sql security definer stable set search_path = public as $$
  select exists(select 1 from prop_hosts where user_id = auth.uid());
$$;

-- cada pessoa vê e salva só o próprio progresso; o anfitrião vê todos
create policy "prop_state ler" on prop_state for select to authenticated
  using (user_id = auth.uid() or prop_is_host());
create policy "prop_state inserir" on prop_state for insert to authenticated
  with check (user_id = auth.uid());
create policy "prop_state atualizar" on prop_state for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- cada um só consegue ver se ele mesmo é anfitrião
create policy "prop_hosts ler" on prop_hosts for select to authenticated
  using (user_id = auth.uid());

-- todos leem a playlist; só anfitrião altera
create policy "prop_config ler" on prop_config for select to authenticated using (true);
create policy "prop_config inserir" on prop_config for insert to authenticated with check (prop_is_host());
create policy "prop_config atualizar" on prop_config for update to authenticated using (prop_is_host()) with check (prop_is_host());

insert into prop_config (key, value) values ('playlist', 'PLY83flRJ5rXOw_9r9tdwm-i4YaJitfF5v')
  on conflict (key) do nothing;

-- Torna anfitrião (troque pelo SEU e-mail; a conta precisa já existir):
insert into prop_hosts (user_id)
  select id from auth.users where email = 'SEU-EMAIL-AQUI'
  on conflict do nothing;
