-- =====================================================================
--  KEEP ALIVE — Table factice pour empêcher la mise en pause de Supabase
--  À exécuter une fois dans Supabase > SQL Editor. Script ré-exécutable.
--
--  Lue chaque jour par .github/workflows/keep-alive.yml.
--  Sécurité : une seule ligne sans intérêt, en LECTURE SEULE pour le public.
--  Aucun lien avec les tables du Bingo et d'Undercover, qui ne sont pas
--  modifiées par ce script.
-- =====================================================================

begin;

create table if not exists keep_alive (
  id int primary key default 1 check (id = 1)   -- une seule ligne possible
);
insert into keep_alive (id) values (1) on conflict (id) do nothing;

alter table keep_alive enable row level security;

drop policy if exists "keep alive read" on keep_alive;
create policy "keep alive read" on keep_alive for select to anon using (true);

revoke all on keep_alive from anon, authenticated;
grant usage on schema public to anon;
grant select on keep_alive to anon;

commit;
