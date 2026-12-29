-- =====================================================================
--  GUEUSOBINGO 2027 — Schéma Supabase
--  À exécuter dans Supabase > SQL Editor. Script ré-exécutable : le relancer
--  met à jour les fonctions sans toucher aux données ni au mot de passe.
--
--  Sécurité : le public (clé anon) peut seulement LIRE et PROPOSER.
--  Toute décision admin passe par des fonctions qui vérifient le mot
--  de passe stocké EN BASE (table bingo_settings), jamais dans le JS.
-- =====================================================================

-- ---------------------------------------------------------------------
--  ★ MOT DE PASSE ADMINISTRATEUR ★
--  Pour le changer à tout moment, exécutez simplement :
--    update bingo_settings set value = 'MON_NOUVEAU_MOT_DE_PASSE'
--    where key = 'admin_password';
--  (Ne commitez pas votre vrai mot de passe dans GitHub.)
-- ---------------------------------------------------------------------

-- ============================ TABLES =================================
create table if not exists bingo_cells (
  id           int primary key,
  year         int  not null default 2027,
  pos          int  not null default 0,
  label        text not null,
  difficulty   text not null check (difficulty in ('easy','medium','hard')),
  repeatable   boolean not null default false,
  bonus_label  text,                       -- null = pas de bonus conditionnel
  bonus_points int  not null default 2
);

-- Case du Bingo 2026 déjà réalisée en 2026 : affichée, mais plus proposable
alter table bingo_cells add column if not exists done_2026 boolean not null default false;

create table if not exists bingo_proposals (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('cell','bonus','extra')),
  cell_id    int references bingo_cells(id) on delete cascade,
  text       text,                          -- description (actions supplémentaires)
  status     text not null default 'pending'
             check (status in ('pending','accepted','rejected','cancelled')),
  points     int,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

-- Prénom du demandeur (ajouté après coup : vide sur les anciennes propositions)
alter table bingo_proposals add column if not exists author text;

-- Un seul dossier en attente par case et par type (anti-doublons)
create unique index if not exists bingo_one_pending_per_cell
  on bingo_proposals (cell_id, kind)
  where status = 'pending' and cell_id is not null;

create table if not exists bingo_events (
  id          uuid primary key default gen_random_uuid(),
  proposal_id uuid references bingo_proposals(id) on delete set null,
  kind        text not null check (kind in ('cell','bonus','extra')),
  cell_id     int references bingo_cells(id) on delete set null,
  category    text not null,   -- easy | medium | hard | repeat | bonus | y2026 | extra
  label       text not null,
  points      int  not null,
  created_at  timestamptz not null default now()
);

create table if not exists bingo_settings (
  key   text primary key,
  value text not null
);
insert into bingo_settings (key, value) values ('admin_password', 'CHANGE_ME')
  on conflict (key) do nothing;

-- Compteur de synchronisation : chaque changement l'incrémente, ce qui
-- déclenche le temps réel chez tous les visiteurs.
create table if not exists bingo_sync (
  id         int primary key default 1 check (id = 1),
  version    bigint not null default 0,
  updated_at timestamptz not null default now()
);
insert into bingo_sync (id) values (1) on conflict (id) do nothing;

-- ============================ SÉCURITÉ (RLS) =========================
alter table bingo_cells     enable row level security;
alter table bingo_proposals enable row level security;
alter table bingo_events    enable row level security;
alter table bingo_settings  enable row level security;   -- aucune policy = inaccessible
alter table bingo_sync      enable row level security;

drop policy if exists "bingo read cells"   on bingo_cells;
drop policy if exists "bingo read pending" on bingo_proposals;
drop policy if exists "bingo read events"  on bingo_events;
drop policy if exists "bingo read sync"    on bingo_sync;

create policy "bingo read cells"   on bingo_cells     for select to anon, authenticated using (true);
-- Le public ne voit que les propositions EN ATTENTE (les refus restent privés)
create policy "bingo read pending" on bingo_proposals for select to anon, authenticated using (status = 'pending');
create policy "bingo read events"  on bingo_events    for select to anon, authenticated using (true);
create policy "bingo read sync"    on bingo_sync      for select to anon, authenticated using (true);

-- Aucune écriture directe : tout passe par les fonctions ci-dessous.
revoke insert, update, delete on bingo_cells, bingo_proposals, bingo_events, bingo_settings, bingo_sync from anon, authenticated;
revoke all on bingo_settings from anon, authenticated;

-- Lecture publique (utile si "Automatically expose new tables" est décoché ;
-- les policies RLS ci-dessus limitent déjà ce qui est visible)
grant usage on schema public to anon, authenticated;
grant select on bingo_cells, bingo_events, bingo_sync to anon, authenticated;
-- Propositions : toutes les colonnes SAUF le prénom, réservé à l'administrateur
revoke select on bingo_proposals from anon, authenticated;
grant select (id, kind, cell_id, text, status, points, created_at, decided_at)
  on bingo_proposals to anon, authenticated;

-- ============================ OUTILS INTERNES ========================
create or replace function bingo_assert_admin(p_password text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_password is null or not exists (
    select 1 from bingo_settings where key = 'admin_password' and value = p_password
  ) then
    raise exception 'Mot de passe incorrect' using errcode = '28000';
  end if;
end $$;

create or replace function bingo_bump() returns void
language sql security definer set search_path = public as $$
  update bingo_sync set version = version + 1, updated_at = now() where id = 1;
$$;

revoke all on function bingo_assert_admin(text) from public, anon, authenticated;
revoke all on function bingo_bump()             from public, anon, authenticated;

-- ============================ PUBLIC : PROPOSER ======================
-- p_items = [{"kind":"cell|bonus|extra","cell_id":12,"text":"..."}]
-- p_author = prénom du demandeur (obligatoire)
drop function if exists bingo_submit(jsonb);   -- ancienne version, sans prénom
create or replace function bingo_submit(p_items jsonb, p_author text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  it jsonb; v_kind text; v_cell int; v_text text; c bingo_cells;
  v_id uuid; created jsonb := '[]'::jsonb; skipped int := 0;
  v_author text := btrim(coalesce(p_author, ''));
begin
  if char_length(v_author) < 2 or char_length(v_author) > 40 then
    raise exception 'Indiquez votre prénom (rechargez la page si le champ n''apparaît pas)';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 40 then
    raise exception 'Requête invalide';
  end if;

  for it in select * from jsonb_array_elements(p_items) loop
    v_kind := it->>'kind';
    v_cell := nullif(it->>'cell_id', '')::int;
    v_text := btrim(coalesce(it->>'text', ''));

    begin
      if v_kind = 'extra' then
        if char_length(v_text) < 3 or char_length(v_text) > 300
           or (select count(*) from bingo_proposals where kind = 'extra' and status = 'pending') >= 30
           or exists (select 1 from bingo_proposals where kind = 'extra' and status = 'pending' and lower(text) = lower(v_text)) then
          skipped := skipped + 1; continue;
        end if;
        insert into bingo_proposals (kind, text, author) values ('extra', v_text, v_author) returning id into v_id;

      elsif v_kind in ('cell','bonus') then
        select * into c from bingo_cells where id = v_cell;
        if not found or c.done_2026 then skipped := skipped + 1; continue; end if;

        if v_kind = 'cell' then
          if not c.repeatable and exists (select 1 from bingo_events where kind = 'cell' and cell_id = c.id) then
            skipped := skipped + 1; continue;
          end if;
        else
          if c.bonus_label is null
             or exists (select 1 from bingo_events where kind = 'bonus' and cell_id = c.id) then
            skipped := skipped + 1; continue;
          end if;
        end if;
        insert into bingo_proposals (kind, cell_id, author) values (v_kind, c.id, v_author) returning id into v_id;

      else
        skipped := skipped + 1; continue;
      end if;

      created := created || jsonb_build_object('id', v_id, 'kind', v_kind, 'cell_id', v_cell);
    exception when unique_violation then
      skipped := skipped + 1;   -- déjà une proposition en attente
    end;
  end loop;

  if jsonb_array_length(created) > 0 then perform bingo_bump(); end if;
  return jsonb_build_object('created', created, 'skipped', skipped);
end $$;

-- Statut des propositions d'un visiteur (pour afficher "refusée" chez lui seulement)
create or replace function bingo_my_status(p_ids uuid[])
returns table (id uuid, kind text, cell_id int, status text, decided_at timestamptz)
language sql security definer set search_path = public as $$
  select p.id, p.kind, p.cell_id, p.status, p.decided_at
  from bingo_proposals p
  where p.id = any(p_ids[1:200]);
$$;

-- ============================ ADMIN ==================================
create or replace function bingo_admin_check(p_password text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  perform bingo_assert_admin(p_password);
  return true;
end $$;

create or replace function bingo_admin_list(p_password text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform bingo_assert_admin(p_password);
  return jsonb_build_object(
    'proposals', coalesce((
      select jsonb_agg(to_jsonb(p) || jsonb_build_object('cell_label', c.label) order by p.created_at desc)
      from bingo_proposals p left join bingo_cells c on c.id = p.cell_id), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(to_jsonb(e) order by e.created_at desc) from bingo_events e), '[]'::jsonb)
  );
end $$;

-- Accepter / refuser. Les points sont calculés ICI (barème officiel).
create or replace function bingo_admin_decide(
  p_password text, p_id uuid, p_accept boolean, p_points int default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  p bingo_proposals; c bingo_cells;
  v_pts int; v_cat text; v_label text; v_prior int; v_used int; v_capped boolean := false;
  EXTRA_CAP constant int := 10;   -- plafond des actions supplémentaires
  REPEAT_PTS constant int := 2;   -- bonus répétable
  Y2026_PTS  constant int := 1;   -- case du Bingo 2026
begin
  perform bingo_assert_admin(p_password);
  select * into p from bingo_proposals where id = p_id for update;
  if not found then raise exception 'Proposition introuvable'; end if;
  if p.status <> 'pending' then raise exception 'Proposition déjà traitée'; end if;

  if not p_accept then
    update bingo_proposals set status = 'rejected', decided_at = now() where id = p_id;
    perform bingo_bump();
    return jsonb_build_object('status', 'rejected');
  end if;

  if p.kind = 'extra' then
    if p_points is null or p_points not in (1,2,3,5) then
      raise exception 'Choisissez 1, 2, 3 ou 5 points';
    end if;
    select coalesce(sum(points), 0) into v_used from bingo_events where kind = 'extra';
    v_pts := least(p_points, EXTRA_CAP - v_used);
    if v_pts <= 0 then raise exception 'Plafond de % points atteint pour les actions supplémentaires', EXTRA_CAP; end if;
    v_capped := v_pts < p_points;
    v_cat := 'extra'; v_label := p.text;

  else
    select * into c from bingo_cells where id = p.cell_id;
    if not found then raise exception 'Case introuvable'; end if;
    v_label := c.label;

    if p.kind = 'cell' then
      select count(*) into v_prior from bingo_events where kind = 'cell' and cell_id = c.id;
      if c.year = 2026 then
        if v_prior > 0 then raise exception 'Case déjà validée'; end if;
        v_pts := Y2026_PTS; v_cat := 'y2026';
      elsif v_prior > 0 then
        if not c.repeatable then raise exception 'Case déjà validée'; end if;
        v_pts := REPEAT_PTS; v_cat := 'repeat';
      else
        v_pts := case c.difficulty when 'easy' then 2 when 'medium' then 3 else 5 end;
        v_cat := c.difficulty;
      end if;
    else  -- bonus conditionnel
      if c.bonus_label is null then raise exception 'Cette case n''a pas de bonus'; end if;
      if exists (select 1 from bingo_events where kind = 'bonus' and cell_id = c.id) then
        raise exception 'Bonus déjà obtenu';
      end if;
      v_pts := c.bonus_points; v_cat := 'bonus';
      v_label := c.label || ' — bonus : ' || c.bonus_label;
    end if;
  end if;

  insert into bingo_events (proposal_id, kind, cell_id, category, label, points)
    values (p.id, p.kind, p.cell_id, v_cat, v_label, v_pts);
  update bingo_proposals set status = 'accepted', points = v_pts, decided_at = now() where id = p_id;
  perform bingo_bump();
  return jsonb_build_object('status', 'accepted', 'points', v_pts, 'capped', v_capped);
end $$;

-- Annuler une validation acceptée par erreur
create or replace function bingo_admin_undo(p_password text, p_event_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e bingo_events;
begin
  perform bingo_assert_admin(p_password);
  select * into e from bingo_events where id = p_event_id;
  if not found then raise exception 'Événement introuvable'; end if;
  update bingo_proposals set status = 'cancelled', decided_at = now() where id = e.proposal_id;
  delete from bingo_events where id = e.id;
  perform bingo_bump();
end $$;

-- Cases du Bingo 2026 (reportées)
create or replace function bingo_admin_add_cell_2026(p_password text, p_label text) returns void
language plpgsql security definer set search_path = public as $$
declare v_id int; v_pos int;
begin
  perform bingo_assert_admin(p_password);
  if char_length(btrim(coalesce(p_label,''))) < 3 then raise exception 'Intitulé trop court'; end if;
  select greatest(100, coalesce(max(id), 100)) + 1, coalesce(max(pos), 0) + 1
    into v_id, v_pos from bingo_cells where year = 2026;
  insert into bingo_cells (id, year, pos, label, difficulty)
    values (v_id, 2026, v_pos, btrim(p_label), 'easy');
  perform bingo_bump();
end $$;

create or replace function bingo_admin_delete_cell_2026(p_password text, p_id int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform bingo_assert_admin(p_password);
  if exists (select 1 from bingo_events where cell_id = p_id) then
    raise exception 'Impossible : cette case a déjà été validée';
  end if;
  delete from bingo_cells where id = p_id and year = 2026;
  perform bingo_bump();
end $$;

grant execute on function
  bingo_submit(jsonb, text), bingo_my_status(uuid[]),
  bingo_admin_check(text), bingo_admin_list(text), bingo_admin_decide(text, uuid, boolean, int),
  bingo_admin_undo(text, uuid), bingo_admin_add_cell_2026(text, text), bingo_admin_delete_cell_2026(text, int)
to anon, authenticated;

-- ============================ TEMPS RÉEL =============================
do $$ begin
  alter publication supabase_realtime add table bingo_sync;
exception when duplicate_object then null;
end $$;

-- ============================ GRILLE 2027 ============================
-- difficulty : easy = vert (+2) · medium = jaune (+3) · hard = rouge (+5)
insert into bingo_cells (id, year, pos, label, difficulty, repeatable, bonus_label) values
 ( 1, 2027,  1, $q$Un membre célibataire de la Gueuse en 2026 se met en couple / Ou un membre en couple se mari$q$, 'hard', false, null),
 ( 2, 2027,  2, $q$Julien reprend la Salle et à un emploi stable$q$, 'easy', false, null),
 ( 3, 2027,  3, $q$Un membre de la gueuse se converti ou reconverti officiellement à une religion / Et / Ou fait convertir quelqu'un de son entourage à une religion$q$, 'hard', false, null),
 ( 4, 2027,  4, $q$Gab fait un date (1er degré avec volonté d'aller plus loin)$q$, 'medium', false, null),
 ( 5, 2027,  5, $q$Au moins 1 membre de la Gueuse rencontre un membre de la division polonaise IRL$q$, 'medium', false, null),
 ( 6, 2027,  6, $q$Un membre de la Gueuse a une affaire rentable et fructueuse au court de l'année (Ca peut être sur un instant T)$q$, 'easy', false, null),
 ( 7, 2027,  7, $q$VDJ rejoint l'armée et/ou démarre un nouveau sport durablement (volonté de continuer)$q$, 'hard', false, null),
 ( 8, 2027,  8, $q$Caméra Noire est révélé sur la place publique vocale avec la personne concernée présente$q$, 'easy', false, 'Si c''est IRL'),
 ( 9, 2027,  9, $q$Au moins deux darons/daronnes des membres de la Gueuse se rencontrent$q$, 'hard', false, null),
 (10, 2027, 10, $q$Nathan arrête le rugby et / ou se blesse gravement au rugby$q$, 'medium', false, null),
 (11, 2027, 11, $q$Amine quitte sa meuf OU donne la couronne$q$, 'easy', false, 'Si c''est les deux'),
 (12, 2027, 12, $q$Call nouvel an 2026 OU 2027 avec au moins 8 membres de la Gueuse présente$q$, 'medium', false, null),
 (13, 2027, 13, $q$Keliora rencontre Gabriel IRL$q$, 'hard', false, null),
 (14, 2027, 14, $q$Pierre devient actif sur le discord (au moins 3 jours de connexion d'affilié)$q$, 'medium', false, null),
 (15, 2027, 15, $q$la Geuse EXPLOSE (Fin du groupe)$q$, 'hard', false, null),
 (16, 2027, 16, $q$Un membre ou un proche d'un membre fait son Coming OUT$q$, 'hard', false, 'Si c''est une personne de la Gueuse'),
 (17, 2027, 17, $q$Un membre de la Gueuse habitant chez ses parents en 2026 emménage dans son propre appartement en 2027 (+5 point par personne)$q$, 'medium', true, null),
 (18, 2027, 18, $q$Abbest viens à un call IRL (Minimum 1 personne de la Gueuse présente) ça ne compte pas on vient à Marseille$q$, 'medium', false, 'Si Sebastien présent'),
 (19, 2027, 19, $q$La ligne 15 ouvre ET au moins un membre de la Gueuse l'utilise$q$, 'hard', false, null),
 (20, 2027, 20, $q$Un call original (un call qui n'a jamais été fait) est fait (Avec au moins 3 membres de la Gueuse présent)$q$, 'easy', false, null),
 (21, 2027, 21, $q$On (au moins 2 membres) vont voir Pierre à Strasbourg$q$, 'medium', false, null),
 (22, 2027, 22, $q$Un nouveau membre dans la Gueuse active$q$, 'hard', false, 'S''il est asiatique'),
 (23, 2027, 23, $q$MLP ou Mélanchon 2027$q$, 'medium', false, null),
 (24, 2027, 24, $q$Alexis vient à 3 call de la Gueuse d'affilié (Avec au moins 2 personnes + lui) (+5 points par call d'affilié)$q$, 'easy', true, null),
 (25, 2027, 25, $q$Sebastien fait un compliment à Nathan Abbest (et le pense)$q$, 'hard', false, 'S''il demute')
on conflict (id) do nothing;

-- ============================ GRILLE 2026 ============================
-- Bingo de l'année dernière (6 lignes de 5). Chaque case vaut 1 point.
-- done_2026 = true : déjà réalisée en 2026, plus de point à gagner.
insert into bingo_cells (id, year, pos, label, difficulty, done_2026) values
 (201, 2026,  1, $q$Sebastien demute Nathan Sus$q$, 'easy', false),
 (202, 2026,  2, $q$Amine vient à un call IRL (hors de chez lui)$q$, 'easy', true),
 (203, 2026,  3, $q$Nathan vient à un call IRL (hors de chez lui)$q$, 'easy', true),
 (204, 2026,  4, $q$Nathan Sus n'insulte pas Sebastien$q$, 'easy', false),
 (205, 2026,  5, $q$Call IRL avec toute la Gueuse en dehors du barbecue de Nathan$q$, 'easy', true),
 (206, 2026,  6, $q$Gab ban quelqu'un$q$, 'easy', true),
 (207, 2026,  7, $q$Amine donne la couronne$q$, 'easy', false),
 (208, 2026,  8, $q$Alexis arrête de sha3el définitivement$q$, 'easy', false),
 (209, 2026,  9, $q$Keliora trouve une meuf$q$, 'easy', false),
 (210, 2026, 10, $q$Lucas Machot se fait attraper par une meuf IRL$q$, 'easy', false),
 (211, 2026, 11, $q$Nathan arrête définitivement la monster$q$, 'easy', false),
 (212, 2026, 12, $q$Gagner / Participer à un clash sans prise de tête$q$, 'easy', true),
 (213, 2026, 13, $q$VDJ mute quelqu'un$q$, 'easy', true),
 (214, 2026, 14, $q$Zla redevient actif$q$, 'easy', false),
 (215, 2026, 15, $q$Amine démissionne de la mairie$q$, 'easy', false),
 (216, 2026, 16, $q$Call camping proposé ET réalisé$q$, 'easy', false),
 (217, 2026, 17, $q$Gab abandonne le marathon marvel (films et séries)$q$, 'easy', true),
 (218, 2026, 18, $q$Retour call HOI OU Nathan rejoint HOI$q$, 'easy', true),
 (219, 2026, 19, $q$Julien arrête la salle$q$, 'easy', true),
 (220, 2026, 20, $q$VDJ VA A L'ARMÉE$q$, 'easy', false),
 (221, 2026, 21, $q$Sebastien reconnait être nul à un jeu vidéo$q$, 'easy', true),
 (222, 2026, 22, $q$Un membre de la Gueuse insulte Imu Sama ou la mif de Imu Sama$q$, 'easy', true),
 (223, 2026, 23, $q$VDJ reconnait avoir tort sur un sujet peu importe lequel$q$, 'easy', true),
 (224, 2026, 24, $q$Amine quitte le foyer familial$q$, 'easy', false),
 (225, 2026, 25, $q$Un membre quitte définitivement la Gueuse$q$, 'easy', false),
 (226, 2026, 26, $q$La Gueuse active joue TOUS à un jeu ENSEMBLE$q$, 'easy', false),
 (227, 2026, 27, $q$Une meuf sha3el la Gueuse$q$, 'easy', false),
 (228, 2026, 28, $q$Alexis va en GAV$q$, 'easy', false),
 (229, 2026, 29, $q$Keliora vient à un call IRL$q$, 'easy', false),
 (230, 2026, 30, $q$On est invité à une soirée pour le nouvel an 2026$q$, 'easy', false)
on conflict (id) do nothing;
