-- Atualização de 06/12: propósitos de vídeo e grupo vendo o progresso de todos
alter table prop_groups add column if not exists custom jsonb not null default '[]';

drop policy if exists "membros ler" on prop_members;
create policy "membros ler" on prop_members for select to authenticated
  using (prop_is_member(group_id) or prop_is_group_host(group_id));
