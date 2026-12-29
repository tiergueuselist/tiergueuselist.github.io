-- =====================================================================
--  CODENAMES — Schéma Supabase + import des mots
--  À exécuter dans Supabase > SQL Editor. Script ré-exécutable : le relancer
--  met à jour les fonctions, ne crée pas de doublons et ne coupe pas les
--  parties en cours. Il ne touche à AUCUNE table du Bingo, d'Undercover ou
--  du keep alive : tout ce qu'il crée commence par « codenames_ ».
--
--  ★ SÉCURITÉ DES COULEURS SECRÈTES ★
--  Le public (clé anon) ne peut lire directement que les thèmes, les mots et
--  le compteur de synchronisation. Salles, joueurs, cartes, indices et
--  sélections n'ont AUCUN accès direct : tout passe par les fonctions, qui
--  identifient le joueur par son jeton. codenames_view() est l'unique endroit
--  qui envoie des couleurs : à un agent, elle ne donne que les cartes révélées.
--
--  Ajouter un mot plus tard :
--    insert into codenames_words (theme_id, word)
--    select id, 'Nouveau mot' from codenames_themes where slug = 'base';
--  Retirer un mot ou un thème : passer is_active à false. (Un mot SUPPRIMÉ
--  reviendrait si ce script était relancé.)
-- =====================================================================

begin;

-- ============================ OUTIL DE COMPARAISON ===================
-- Deux mots sont « le même mot » sans tenir compte des majuscules, des espaces
-- et du e-dans-l'o (« Bœuf », « Boeuf » et « Bɶuf », avec le mauvais caractère).
create or replace function codenames_fold(t text) returns text
language sql immutable set search_path = public, pg_temp as $$
  select replace(replace(replace(lower(btrim(regexp_replace(translate(coalesce(t, ''), chr(160), ' '), '\s+', ' ', 'g'))),
                 'ɶ', 'oe'), 'œ', 'oe'), '’', '''');
$$;

-- ============================ THÈMES ET MOTS =========================
create table if not exists codenames_themes (
  id          bigint generated always as identity primary key,
  slug        text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name        text not null check (btrim(name) <> ''),
  file        text not null,                 -- fichier d'origine (codenames-mots/)
  emoji       text not null default '🎲',
  description text not null default '',
  warning     text not null default '',      -- vide = pas d'avertissement (Base)
  pos         int  not null default 100,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists codenames_words (
  id         bigint generated always as identity primary key,
  theme_id   bigint not null references codenames_themes(id) on delete cascade,
  word       text not null check (btrim(word) <> ''),
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);
-- Pas deux fois le même mot dans un thème (sert aussi aux recherches par thème)
create unique index if not exists codenames_words_unique on codenames_words (theme_id, codenames_fold(word));

-- ============================ SALLES ET JOUEURS ======================
-- La ligne d'une salle n'est jamais supprimée : son code ne peut donc pas resservir.
create table if not exists codenames_rooms (
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique,
  status       text not null default 'lobby' check (status in ('lobby','playing','finished','closed')),
  host_id      uuid,
  themes       text[] not null default '{base}',
  custom_words text[] not null default '{}',
  game_id      bigint,
  created_at   timestamptz not null default now(),
  closed_at    timestamptz
);

create table if not exists codenames_players (
  id         uuid primary key default gen_random_uuid(),
  room_id    uuid not null references codenames_rooms(id) on delete cascade,
  token_hash text not null unique,           -- empreinte SHA-256 ; le jeton lui-même n'est jamais stocké
  name       text not null,
  team       text check (team in ('red','blue')),
  role       text check (role in ('spymaster','agent')),
  saw_game   bigint,                          -- partie dont ce joueur a déjà vu les couleurs
  joined_at  timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  left_at    timestamptz,                     -- départ volontaire (ou retrait par l'hôte)
  check ((team is null) = (role is null))
);
create index if not exists codenames_players_room on codenames_players (room_id);
-- Un seul maître-espion par équipe, garanti par la base elle-même
create unique index if not exists codenames_one_spymaster on codenames_players (room_id, team)
  where role = 'spymaster' and left_at is null;
create unique index if not exists codenames_unique_name on codenames_players (room_id, codenames_fold(name))
  where left_at is null;

-- ============================ PARTIES ================================
create table if not exists codenames_games (
  id         bigint generated always as identity primary key,
  room_id    uuid not null references codenames_rooms(id) on delete cascade,
  status     text not null default 'playing' check (status in ('playing','over','aborted')),
  start_team text not null check (start_team in ('red','blue')),
  team       text not null check (team in ('red','blue')),          -- équipe dont c'est le tour
  phase      text not null default 'clue' check (phase in ('clue','guess')),
  turn       int  not null default 1,
  made       int  not null default 0,                                -- cartes validées pendant ce tour
  apero      boolean not null default false,
  winner     text check (winner in ('red','blue')),
  reason     text check (reason in ('words','assassin')),
  created_at timestamptz not null default now(),
  ended_at   timestamptz
);
create index if not exists codenames_games_room on codenames_games (room_id);

create table if not exists codenames_cards (
  game_id     bigint not null references codenames_games(id) on delete cascade,
  pos         int  not null check (pos between 0 and 24),
  word        text not null,
  color       text not null check (color in ('red','blue','neutral','assassin')),   -- ★ SECRET ★
  revealed_no int,                            -- ordre de révélation ; null = carte cachée
  turn        int,
  by_name     text,
  primary key (game_id, pos)
);

-- Un tour = un indice (null tant que le maître-espion ne l'a pas donné)
create table if not exists codenames_turns (
  game_id    bigint not null references codenames_games(id) on delete cascade,
  turn       int  not null,
  team       text not null,
  clue_word  text,
  clue_count int check (clue_count between 1 and 9),                -- null = illimité
  clue_by    text,
  ended      text check (ended in ('pass','neutral','opponent','limit','assassin','win')),
  primary key (game_id, turn)
);

-- Cartes pointées par les agents, pas encore validées
create table if not exists codenames_picks (
  game_id   bigint not null references codenames_games(id) on delete cascade,
  pos       int  not null,
  player_id uuid not null references codenames_players(id) on delete cascade,
  primary key (game_id, pos, player_id)
);

-- Compteur par salle : chaque changement l'incrémente, ce qui prévient les
-- appareils en temps réel. Il ne contient volontairement rien d'autre.
create table if not exists codenames_sync (
  room_id uuid primary key references codenames_rooms(id) on delete cascade,
  version bigint not null default 1
);

-- ============================ SÉCURITÉ (RLS) =========================
alter table codenames_themes  enable row level security;
alter table codenames_words   enable row level security;
alter table codenames_sync    enable row level security;
alter table codenames_rooms   enable row level security;   -- aucune policy = inaccessible
alter table codenames_players enable row level security;   -- idem
alter table codenames_games   enable row level security;   -- idem
alter table codenames_cards   enable row level security;   -- idem
alter table codenames_turns   enable row level security;   -- idem
alter table codenames_picks   enable row level security;   -- idem

drop policy if exists "codenames read themes" on codenames_themes;
drop policy if exists "codenames read words"  on codenames_words;
drop policy if exists "codenames read sync"   on codenames_sync;
create policy "codenames read themes" on codenames_themes for select to anon, authenticated using (is_active);
create policy "codenames read words"  on codenames_words  for select to anon, authenticated
  using (is_active and exists (select 1 from codenames_themes t where t.id = theme_id and t.is_active));
create policy "codenames read sync"   on codenames_sync   for select to anon, authenticated using (true);

revoke all on codenames_themes, codenames_words, codenames_rooms, codenames_players, codenames_games,
              codenames_cards, codenames_turns, codenames_picks, codenames_sync from anon, authenticated;
grant usage on schema public to anon, authenticated;
grant select on codenames_themes, codenames_words, codenames_sync to anon, authenticated;

-- ============================ FONCTIONS INTERNES =====================
-- Délais : 30 s sans nouvelles = déconnecté ; 5 min = l'hôte est remplacé ;
--          24 h sans personne = salle expirée ; 7 jours plus tard = données effacées.

create or replace function codenames_online(p_seen timestamptz) returns boolean
language sql stable set search_path = public, pg_temp as $$ select p_seen > now() - interval '30 seconds' $$;

create or replace function codenames_bump(p_room uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  update codenames_sync set version = version + 1 where room_id = p_room;
$$;

create or replace function codenames_clean_name(p_name text) returns text
language plpgsql immutable set search_path = public, pg_temp as $$
declare v text := btrim(regexp_replace(translate(coalesce(p_name, ''), chr(160), ' '), '[\s[:cntrl:]]+', ' ', 'g'));
begin
  if char_length(v) < 1 or char_length(v) > 20 then raise exception 'Choisissez un pseudo de 1 à 20 caractères.'; end if;
  return v;
end $$;

-- Rôles indispensables absents ou déconnectés, ex. {red_spymaster}. Vide = la partie peut continuer.
create or replace function codenames_missing(p_room uuid) returns text[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(t || '_' || r order by t desc, r desc), '{}')
  from unnest(array['red','blue']) t, unnest(array['spymaster','agent']) r
  where not exists (select 1 from codenames_players p
                    where p.room_id = p_room and p.left_at is null and p.team = t and p.role = r
                      and codenames_online(p.last_seen));
$$;

create or replace function codenames_new_host(p_room uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  select p.id into v_id from codenames_players p, codenames_rooms r
   where r.id = p_room and p.room_id = r.id and p.left_at is null and p.id is distinct from r.host_id
   order by codenames_online(p.last_seen) desc, p.joined_at limit 1;
  if v_id is not null then update codenames_rooms set host_id = v_id where id = p_room; end if;
end $$;

create or replace function codenames_close(p_room uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update codenames_rooms set status = 'closed', closed_at = now() where id = p_room and status <> 'closed';
  perform codenames_bump(p_room);
end $$;

-- Appelée à chaque création de salle (pas besoin de tâche planifiée)
create or replace function codenames_cleanup() returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update codenames_rooms r set status = 'closed', closed_at = now()
   where r.status <> 'closed' and r.created_at < now() - interval '1 hour'
     and not exists (select 1 from codenames_players p where p.room_id = r.id and p.last_seen > now() - interval '24 hours');
  delete from codenames_games   g using codenames_rooms r where r.id = g.room_id and r.status = 'closed' and r.closed_at < now() - interval '7 days';
  delete from codenames_players p using codenames_rooms r where r.id = p.room_id and r.status = 'closed' and r.closed_at < now() - interval '7 days';
  update codenames_rooms set custom_words = '{}', host_id = null, game_id = null
   where status = 'closed' and closed_at < now() - interval '7 days' and host_id is not null;
end $$;

-- Retrouve le joueur par son jeton. p_lock = true verrouille la salle : deux
-- actions simultanées passent alors l'une après l'autre.
create or replace function codenames_auth(p_token text, p_lock boolean default true) returns codenames_players
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_hash text := encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  me codenames_players; r codenames_rooms;
begin
  select * into me from codenames_players where token_hash = v_hash;
  if not found then raise exception 'Votre place dans cette salle n''existe plus.' using errcode = 'CN401'; end if;
  if p_lock then select * into r from codenames_rooms where id = me.room_id for update;
  else           select * into r from codenames_rooms where id = me.room_id; end if;
  if r.status = 'closed' then raise exception 'Cette salle a été fermée.' using errcode = 'CN410'; end if;
  if p_lock then select * into me from codenames_players where token_hash = v_hash; end if;
  if me.left_at is not null then raise exception 'Vous ne faites plus partie de cette salle.' using errcode = 'CN401'; end if;
  -- Retour d'un joueur absent : on prévient les autres (la partie peut reprendre)
  if not codenames_online(me.last_seen) then perform codenames_bump(me.room_id); end if;
  update codenames_players set last_seen = now() where id = me.id returning * into me;
  return me;
end $$;

create or replace function codenames_auth_host(p_token text) returns codenames_players
language plpgsql security definer set search_path = public, pg_temp as $$
declare me codenames_players := codenames_auth(p_token);
begin
  if not exists (select 1 from codenames_rooms where id = me.room_id and host_id = me.id) then
    raise exception 'Seul l''hôte peut faire cela.' using errcode = 'CN403';
  end if;
  return me;
end $$;

-- ★ LE SEUL ENDROIT QUI ENVOIE DES COULEURS ★
-- « color » n'est rempli que si la carte est révélée, si la partie est finie,
-- ou si le destinataire est maître-espion dans cette partie.
create or replace function codenames_view(p_player uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me codenames_players; r codenames_rooms; g codenames_games; t codenames_turns; v_all boolean; v_game jsonb;
begin
  select * into me from codenames_players where id = p_player;
  select * into r from codenames_rooms where id = me.room_id;
  if r.status in ('playing','finished') then
    select * into g from codenames_games where id = r.game_id;
    select * into t from codenames_turns where game_id = g.id and turn = g.turn;
    v_all := coalesce(g.status = 'over' or me.role = 'spymaster', false);
    v_game := jsonb_build_object(
      'id', g.id, 'status', g.status, 'start_team', g.start_team, 'team', g.team, 'phase', g.phase, 'turn', g.turn,
      'made', g.made, 'max', case when g.phase = 'guess' then t.clue_count + 1 end,
      'apero', g.apero, 'winner', g.winner, 'reason', g.reason,
      'left', (select jsonb_build_object('red', count(*) filter (where color = 'red'), 'blue', count(*) filter (where color = 'blue'))
               from codenames_cards where game_id = g.id and revealed_no is null),
      'cards', (select jsonb_agg(jsonb_build_object(
                  'word', c.word, 'revealed', c.revealed_no, 'turn', c.turn, 'by', c.by_name,
                  'color', case when v_all or c.revealed_no is not null then c.color end,
                  'picks', coalesce((select jsonb_agg(k.player_id) from codenames_picks k where k.game_id = g.id and k.pos = c.pos), '[]'::jsonb)
                ) order by c.pos) from codenames_cards c where c.game_id = g.id),
      'turns', (select jsonb_agg(jsonb_build_object('turn', x.turn, 'team', x.team, 'word', x.clue_word, 'count', x.clue_count,
                  'by', x.clue_by, 'ended', x.ended) order by x.turn) from codenames_turns x where x.game_id = g.id)
    );
  end if;
  return jsonb_build_object(
    'version', (select version from codenames_sync where room_id = r.id),
    'me', me.id,
    'room', jsonb_build_object('id', r.id, 'code', r.code, 'status', r.status, 'host', r.host_id, 'themes', r.themes, 'custom', r.custom_words),
    'players', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'team', p.team, 'role', p.role, 'online', codenames_online(p.last_seen),
                  'locked', r.status = 'playing' and p.saw_game is not distinct from r.game_id) order by p.joined_at, p.id)
                from codenames_players p where p.room_id = r.id and p.left_at is null),
    'missing', case when r.status = 'playing' then to_jsonb(codenames_missing(r.id)) else '[]'::jsonb end,
    'game', v_game
  );
end $$;

create or replace function codenames_done(me codenames_players) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin perform codenames_bump(me.room_id); return codenames_view(me.id); end $$;

create or replace function codenames_enter(p_room uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_id uuid;   -- 244 bits aléatoires
begin
  insert into codenames_players (room_id, token_hash, name)
  values (p_room, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), codenames_clean_name(p_name)) returning id into v_id;
  update codenames_rooms set host_id = v_id where id = p_room and host_id is null;
  perform codenames_bump(p_room);
  return jsonb_build_object('token', v_token, 'state', codenames_view(v_id));   -- le jeton n'est envoyé qu'ici
exception when unique_violation then
  raise exception 'Ce pseudo est déjà pris dans la salle, choisissez-en un autre.';
end $$;

-- Installe un joueur à une place (null, null = spectateur)
create or replace function codenames_seat(p_player uuid, p_team text, p_role text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare p codenames_players; r codenames_rooms;
begin
  select * into p from codenames_players where id = p_player;
  select * into r from codenames_rooms where id = p.room_id;
  if (p_team is null) <> (p_role is null) or p_team not in ('red','blue') or p_role not in ('spymaster','agent') then
    raise exception 'Place inconnue.';
  end if;
  if p.team is not distinct from p_team and p.role is not distinct from p_role then return; end if;
  if p_role = 'agent' then
    if r.status = 'playing' and p.saw_game = r.game_id then
      raise exception '% a déjà vu les couleurs secrètes et ne peut plus être agent dans cette partie.', p.name;
    end if;
    if (select count(*) from codenames_players where room_id = r.id and left_at is null and team = p_team and role = 'agent' and id <> p.id) >= 6 then
      raise exception 'Cette équipe est complète.';
    end if;
  elsif p_role = 'spymaster' and exists (select 1 from codenames_players where room_id = r.id and left_at is null and team = p_team and role = 'spymaster') then
    raise exception 'Cette place est déjà prise.';
  end if;
  update codenames_players set team = p_team, role = p_role,
    saw_game = case when p_role = 'spymaster' and r.status = 'playing' then r.game_id else saw_game end
  where id = p.id;
  delete from codenames_picks where player_id = p.id;
end $$;

create or replace function codenames_remove(p_player uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_room uuid;
begin
  update codenames_players set left_at = now(), team = null, role = null where id = p_player returning room_id into v_room;
  delete from codenames_picks where player_id = p_player;
  if exists (select 1 from codenames_rooms where id = v_room and host_id = p_player) then perform codenames_new_host(v_room); end if;
  if not exists (select 1 from codenames_players where room_id = v_room and left_at is null) then perform codenames_close(v_room); end if;
end $$;

-- Vérifie qu'un joueur peut agir maintenant, et renvoie la partie
create or replace function codenames_my_turn(me codenames_players, p_role text, p_phase text, p_turn int default null) returns codenames_games
language plpgsql security definer set search_path = public, pg_temp as $$
declare g codenames_games;
begin
  select g2.* into g from codenames_rooms r join codenames_games g2 on g2.id = r.game_id where r.id = me.room_id and r.status = 'playing';
  if not found then raise exception 'Aucune partie en cours.'; end if;
  if codenames_missing(me.room_id) <> '{}' then raise exception 'La partie est en pause.'; end if;
  if me.team is distinct from g.team then raise exception 'Ce n''est pas le tour de votre équipe.'; end if;
  if me.role is distinct from p_role then
    raise exception '%', case p_role when 'agent' then 'Seuls les agents peuvent faire cela.' else 'Seul le maître-espion peut donner un indice.' end;
  end if;
  if g.phase <> p_phase then
    raise exception '%', case p_phase when 'guess' then 'Attendez l''indice de votre maître-espion.' else 'L''indice est déjà donné.' end;
  end if;
  if p_turn is not null and p_turn <> g.turn then raise exception 'Ce tour est déjà terminé.'; end if;
  return g;
end $$;

create or replace function codenames_next_turn(g codenames_games, p_ended text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_team text := case g.team when 'red' then 'blue' else 'red' end;
begin
  update codenames_turns set ended = p_ended where game_id = g.id and turn = g.turn;
  delete from codenames_picks where game_id = g.id;
  update codenames_games set team = v_team, turn = g.turn + 1, phase = 'clue', made = 0 where id = g.id;
  insert into codenames_turns (game_id, turn, team) values (g.id, g.turn + 1, v_team);
end $$;

-- ============================ PUBLIC : SALLE =========================
create or replace function codenames_create(p_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  ALPHA constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   -- sans I, L, O, 0, 1
  v_code text; v_id uuid; v_bytes bytea;
begin
  perform codenames_clean_name(p_name);
  if (select count(*) from codenames_rooms where created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'Trop de salles créées en ce moment. Réessayez dans quelques minutes.';
  end if;
  perform codenames_cleanup();
  loop
    v_bytes := sha256(convert_to(gen_random_uuid()::text, 'UTF8'));
    select string_agg(substr(ALPHA, 1 + get_byte(v_bytes, i) % 31, 1), '') into v_code from generate_series(0, 5) i;
    insert into codenames_rooms (code) values (v_code) on conflict (code) do nothing returning id into v_id;
    exit when v_id is not null;
  end loop;
  insert into codenames_sync (room_id) values (v_id);
  return codenames_enter(v_id, p_name);
end $$;

create or replace function codenames_join(p_code text, p_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r codenames_rooms;
begin
  select * into r from codenames_rooms where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) for update;
  if not found then raise exception 'Aucune salle ne porte ce code.' using errcode = 'CN404'; end if;
  if r.status = 'closed' or not exists (select 1 from codenames_players where room_id = r.id and last_seen > now() - interval '24 hours') then
    raise exception 'Cette salle est fermée. Demandez un nouveau code.' using errcode = 'CN410';
  end if;
  if (select count(*) from codenames_players where room_id = r.id and left_at is null) >= 20 then raise exception 'Cette salle est pleine (20 personnes).'; end if;
  return codenames_enter(r.id, p_name);
end $$;

-- Battement de cœur + état complet (selon le rôle de celui qui demande)
create or replace function codenames_state(p_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me codenames_players; r codenames_rooms;
  v_stale constant interval := interval '5 minutes';
begin
  select r2.* into r from codenames_players p join codenames_rooms r2 on r2.id = p.room_id
   where p.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  if r.status <> 'closed' and exists (select 1 from codenames_players where id = r.host_id and last_seen < now() - v_stale) then
    me := codenames_auth(p_token, true);     -- hôte absent depuis longtemps : on le remplace (sauf si c'est lui qui revient)
    if exists (select 1 from codenames_rooms r2 join codenames_players h on h.id = r2.host_id where r2.id = me.room_id and h.last_seen < now() - v_stale) then
      perform codenames_new_host(me.room_id);
      perform codenames_bump(me.room_id);
    end if;
  else
    me := codenames_auth(p_token, false);
  end if;
  return codenames_view(me.id);
end $$;

-- Page fermée ou actualisée : le délai de grâce passe à 10 s (une actualisation revient bien avant)
create or replace function codenames_away(p_token text) returns void
language sql security definer set search_path = public, pg_temp as $$
  update codenames_players set last_seen = least(last_seen, now() - interval '20 seconds')
   where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') and left_at is null;
$$;

create or replace function codenames_leave(p_token text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare me codenames_players := codenames_auth(p_token);
begin perform codenames_remove(me.id); perform codenames_bump(me.room_id); end $$;

create or replace function codenames_sit(p_token text, p_team text, p_role text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me codenames_players := codenames_auth(p_token);
begin
  if me.role is not null and exists (select 1 from codenames_rooms where id = me.room_id and status = 'playing') then
    raise exception 'Pendant la partie, seul l''hôte peut changer les places.';
  end if;
  perform codenames_seat(me.id, p_team, p_role);
  return codenames_done(me);
end $$;

-- ============================ RÉSERVÉ À L'HÔTE =======================
create or replace function codenames_host_move(p_token text, p_player uuid, p_team text, p_role text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me codenames_players := codenames_auth_host(p_token);
begin
  if not exists (select 1 from codenames_players where id = p_player and room_id = me.room_id and left_at is null) then raise exception 'Joueur introuvable.'; end if;
  perform codenames_seat(p_player, p_team, p_role);
  return codenames_done(me);
end $$;

create or replace function codenames_host_kick(p_token text, p_player uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me codenames_players := codenames_auth_host(p_token);
begin
  if p_player = me.id or not exists (select 1 from codenames_players where id = p_player and room_id = me.room_id and left_at is null) then raise exception 'Joueur introuvable.'; end if;
  perform codenames_remove(p_player);
  return codenames_done(me);
end $$;

create or replace function codenames_host_shuffle(p_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me codenames_players := codenames_auth_host(p_token); v_flip int := (random() < 0.5)::int;
begin
  if exists (select 1 from codenames_rooms where id = me.room_id and status = 'playing') then raise exception 'Impossible pendant une partie.'; end if;
  update codenames_players set team = null, role = null where room_id = me.room_id and left_at is null;
  -- Les deux premiers tirés sont maîtres-espions : on évite d'y mettre un joueur déconnecté
  update codenames_players p
     set team = case when (x.n + v_flip) % 2 = 0 then 'red' else 'blue' end,
         role = case when x.n <= 2 then 'spymaster' else 'agent' end
    from (select id, row_number() over (order by (spy and online) desc, k) n
            from (select id, codenames_online(last_seen) online, k,
                         row_number() over (order by codenames_online(last_seen) desc, k) <= 2 spy
                    from (select id, last_seen, gen_random_uuid() k from codenames_players where room_id = me.room_id and left_at is null) a) b) x
   where p.id = x.id and x.n <= 14;
  return codenames_done(me);
end $$;

create or replace function codenames_host_config(p_token text, p_themes text[], p_custom text[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me codenames_players := codenames_auth_host(p_token);
begin
  if exists (select 1 from codenames_rooms where id = me.room_id and status = 'playing') then raise exception 'Impossible pendant une partie.'; end if;
  if cardinality(p_custom) > 500 then raise exception '500 mots personnalisés maximum.'; end if;
  update codenames_rooms set
    themes = coalesce((select array_agg(slug order by pos, id) from codenames_themes where is_active and slug = any(p_themes)), '{}'),
    custom_words = coalesce((select array_agg(w order by n) from (
      select distinct on (codenames_fold(w)) btrim(regexp_replace(w, '[\s[:cntrl:]]+', ' ', 'g')) w, n
        from unnest(p_custom) with ordinality u(w, n) where char_length(btrim(w)) between 1 and 40 order by codenames_fold(w), n) x where w <> ''), '{}')
  where id = me.room_id;
  return codenames_done(me);
end $$;

-- Nouvelle grille : 25 mots distincts, 9 / 8 / 7 / 1, équipe de départ au hasard
create or replace function codenames_host_start(p_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me codenames_players := codenames_auth_host(p_token);
  r codenames_rooms; v_words text[]; v_first text; v_game bigint;
begin
  select * into r from codenames_rooms where id = me.room_id;
  if r.status = 'playing' then raise exception 'Une partie est déjà en cours.'; end if;
  if (select count(distinct team || role) from codenames_players where room_id = r.id and left_at is null and role is not null) < 4 then
    raise exception 'Chaque équipe doit avoir un maître-espion et au moins un agent.';
  end if;

  select array_agg(w) into v_words from (
    select w from (
      select distinct on (codenames_fold(w)) w from (
        select cw.word w from codenames_words cw join codenames_themes t on t.id = cw.theme_id
         where t.slug = any(r.themes) and t.is_active and cw.is_active
        union all select unnest(r.custom_words)) a
      order by codenames_fold(w), w) bank
    -- D'abord les mots pas encore sortis dans cette salle
    order by exists (select 1 from codenames_cards c join codenames_games g on g.id = c.game_id
                      where g.room_id = r.id and codenames_fold(c.word) = codenames_fold(bank.w)), gen_random_uuid()
    limit 25) pick;
  if coalesce(cardinality(v_words), 0) < 25 then
    raise exception 'Il faut au moins 25 mots différents (% pour le moment).', coalesce(cardinality(v_words), 0);
  end if;

  v_first := case when random() < 0.5 then 'red' else 'blue' end;
  insert into codenames_games (room_id, start_team, team, apero) values (r.id, v_first, v_first, 'apero' = any(r.themes)) returning id into v_game;
  insert into codenames_turns (game_id, turn, team) values (v_game, 1, v_first);
  -- Deux tirages indépendants : la place du mot, puis sa couleur. Les nombres au hasard sont
  -- calculés AVANT les deux row_number() : écrits dedans, Postgres les fusionnerait en un seul
  -- tirage et les cartes sortiraient rangées par couleur.
  insert into codenames_cards (game_id, pos, word, color)
  select v_game, p - 1, w, case when c <= 9 then v_first when c <= 17 then case v_first when 'red' then 'blue' else 'red' end when c <= 24 then 'neutral' else 'assassin' end
    from (select w, row_number() over (order by a) p, row_number() over (order by b) c
            from (select w, gen_random_uuid() a, gen_random_uuid() b from unnest(v_words) w) y) x;

  update codenames_rooms set status = 'playing', game_id = v_game where id = r.id;
  update codenames_players set saw_game = v_game where room_id = r.id and left_at is null and role = 'spymaster';
  return codenames_done(me);
end $$;

create or replace function codenames_host_lobby(p_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare me codenames_players := codenames_auth_host(p_token);
begin
  update codenames_games g set status = 'aborted', ended_at = now() from codenames_rooms r where r.id = me.room_id and g.id = r.game_id and g.status = 'playing';
  update codenames_rooms set status = 'lobby' where id = me.room_id;
  return codenames_done(me);
end $$;

create or replace function codenames_host_close(p_token text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare me codenames_players := codenames_auth_host(p_token);
begin perform codenames_close(me.room_id); end $$;

-- ============================ PUBLIC : JEU ===========================
create or replace function codenames_clue(p_token text, p_word text, p_count int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me codenames_players := codenames_auth(p_token);
  g codenames_games := codenames_my_turn(me, 'spymaster', 'clue');
  v_word text := btrim(translate(coalesce(p_word, ''), chr(160), ' '));
begin
  if v_word = '' or char_length(v_word) > 30 then raise exception 'Entrez un indice de 30 caractères maximum.'; end if;
  if v_word ~ '[\s[:cntrl:]]' then raise exception 'L''indice doit être un seul mot.'; end if;
  if p_count is not null and p_count not between 1 and 9 then raise exception 'Le nombre doit être compris entre 1 et 9.'; end if;
  if exists (select 1 from codenames_cards where game_id = g.id and revealed_no is null and codenames_fold(word) = codenames_fold(v_word)) then
    raise exception 'Ce mot est sur la grille : trouvez un autre indice.';
  end if;
  update codenames_turns set clue_word = v_word, clue_count = p_count, clue_by = me.name where game_id = g.id and turn = g.turn;
  update codenames_games set phase = 'guess' where id = g.id;
  return codenames_done(me);
end $$;

create or replace function codenames_pick(p_token text, p_pos int, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me codenames_players := codenames_auth(p_token);
  g codenames_games := codenames_my_turn(me, 'agent', 'guess');
begin
  if not p_on then delete from codenames_picks where game_id = g.id and pos = p_pos and player_id = me.id;
  else
    if not exists (select 1 from codenames_cards where game_id = g.id and pos = p_pos and revealed_no is null) then raise exception 'Cette carte est déjà révélée.'; end if;
    insert into codenames_picks (game_id, pos, player_id) values (g.id, p_pos, me.id) on conflict do nothing;
  end if;
  return codenames_done(me);
end $$;

create or replace function codenames_reveal(p_token text, p_pos int, p_turn int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me codenames_players := codenames_auth(p_token);
  g codenames_games := codenames_my_turn(me, 'agent', 'guess', p_turn);
  c codenames_cards; v_count int; v_other text; v_winner text; v_reason text;
begin
  select * into c from codenames_cards where game_id = g.id and pos = p_pos;
  if not found then raise exception 'Carte inconnue.'; end if;
  if c.revealed_no is not null then raise exception 'Cette carte est déjà révélée.'; end if;
  if not exists (select 1 from codenames_picks where game_id = g.id and pos = p_pos and player_id = me.id) then
    raise exception 'Sélectionnez la carte avant de la valider.';
  end if;

  update codenames_cards set turn = g.turn, by_name = me.name,
    revealed_no = (select count(*) + 1 from codenames_cards where game_id = g.id and revealed_no is not null)
  where game_id = g.id and pos = p_pos;
  delete from codenames_picks where game_id = g.id and pos = p_pos;
  update codenames_games set made = made + 1 where id = g.id returning * into g;

  v_other := case g.team when 'red' then 'blue' else 'red' end;
  if c.color = 'assassin' then v_winner := v_other; v_reason := 'assassin';
  elsif c.color <> 'neutral' and not exists (select 1 from codenames_cards where game_id = g.id and color = c.color and revealed_no is null) then
    v_winner := c.color; v_reason := 'words';   -- y compris si l'adversaire révèle la dernière carte
  end if;

  if v_winner is not null then
    update codenames_turns set ended = case v_reason when 'assassin' then 'assassin' else 'win' end where game_id = g.id and turn = g.turn;
    delete from codenames_picks where game_id = g.id;
    update codenames_games set status = 'over', winner = v_winner, reason = v_reason, ended_at = now() where id = g.id;
    update codenames_rooms set status = 'finished' where id = me.room_id;
  elsif c.color <> g.team then
    perform codenames_next_turn(g, case c.color when 'neutral' then 'neutral' else 'opponent' end);
  else
    select clue_count into v_count from codenames_turns where game_id = g.id and turn = g.turn;
    if g.made >= v_count + 1 then perform codenames_next_turn(g, 'limit'); end if;   -- null (illimité) = jamais
  end if;
  return codenames_done(me);
end $$;

create or replace function codenames_pass(p_token text, p_turn int) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me codenames_players := codenames_auth(p_token);
  g codenames_games := codenames_my_turn(me, 'agent', 'guess', p_turn);
begin
  if g.made < 1 then raise exception 'Validez au moins une carte avant de passer.'; end if;
  perform codenames_next_turn(g, 'pass');
  return codenames_done(me);
end $$;

-- ============================ DROITS =================================
-- Par défaut une fonction est appelable par tous : on ferme tout, puis on
-- n'ouvre que celles que le site utilise.
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'codenames\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

grant execute on function
  codenames_create(text), codenames_join(text, text), codenames_state(text), codenames_away(text), codenames_leave(text),
  codenames_sit(text, text, text), codenames_host_move(text, uuid, text, text), codenames_host_kick(text, uuid),
  codenames_host_shuffle(text), codenames_host_config(text, text[], text[]), codenames_host_start(text),
  codenames_host_lobby(text), codenames_host_close(text),
  codenames_clue(text, text, int), codenames_pick(text, int, boolean), codenames_reveal(text, int, int), codenames_pass(text, int)
to anon, authenticated;

-- ============================ TEMPS RÉEL =============================
do $$ begin
  alter publication supabase_realtime add table codenames_sync;
exception when duplicate_object then null;
end $$;

-- ============================ THÈMES =================================
insert into codenames_themes (slug, name, file, emoji, description, warning, pos) values
  ('base', 'Base', 'base.txt', '🎲', 'Les grands classiques, pour tout le monde', '', 1),
  ('mythes', 'Mythes et Légendes', 'mythes.txt', '🐉', 'Dieux, monstres et héros d''autrefois', 'Ce thème contient des références mythologiques, des divinités, des créatures et des légendes issues de différentes civilisations. Certaines références peuvent être assez pointues !', 2),
  ('medieval', 'Médiéval', 'medieval.txt', '🏰', 'Châteaux, chevaliers et cachots', 'Préparez-vous à retrouver du vocabulaire, des personnages, des objets et des références liés à l''époque médiévale.', 3),
  ('science', 'Science-Fiction', 'science.txt', '🚀', 'Galaxies, robots et futurs étranges', 'Ce thème contient des références à la science-fiction, aux univers futuristes et à certaines notions parfois très spécifiques.', 4),
  ('cinema', 'Cinéma', 'cinema.txt', '🎬', 'Silence, moteur, action !', 'Films, plateaux de tournage, métiers et références cinématographiques sont au programme. Il faudra parfois avoir une bonne culture cinéma !', 5),
  ('gastronomie', 'Gastronomie et Cuisine', 'gastronomie.txt', '🍳', 'De l''entrée au dessert', 'Ce thème rassemble des plats, des ingrédients, des ustensiles et des techniques culinaires.', 6),
  ('enquete', 'Enquête', 'enquete.txt', '🔎', 'Indices, suspects et alibis', 'Ce thème regroupe des termes, objets, situations et références liés aux enquêtes, aux mystères et aux investigations.', 7),
  ('voyage', 'Voyage', 'voyage.txt', '🧳', 'Valises, cartes et horizons', 'Transports, paysages, bagages et géographie : ce thème risque de faire appel à vos souvenirs de voyage !', 8),
  ('apero', 'Apéro', 'apero.txt', '🍻', 'Verres, soirées et dérapages', 'Un thème festif rempli de références liées aux soirées, aux boissons et aux moments entre amis ! Certains mots sont réservés aux adultes.', 9),
  ('gueuse', 'Gueuse', 'gueuse.txt', '🐐', 'Nos potes, nos lieux et nos délires', 'Attention, ce thème contient des références et private jokes propres à notre groupe. Si vous n''avez pas les références, vous risquez de souffrir !', 10)
on conflict (slug) do nothing;

-- ============================ MOTS ===================================
-- Copie exacte des fichiers de codenames-mots/ : un mot par ligne. Lignes
-- vides, espaces en trop et doublons sont ignorés à l'import.
create or replace function pg_temp.codenames_import(p_slug text, p_text text) returns void
language sql as $$
  insert into public.codenames_words (theme_id, word)
  select t.id, btrim(translate(l.line, chr(160) || chr(13), ' '))
    from public.codenames_themes t, regexp_split_to_table(p_text, '\n') with ordinality l(line, n)
   where t.slug = p_slug and btrim(translate(l.line, chr(160) || chr(13), ' ')) <> ''
   order by l.n
  on conflict do nothing;
$$;

-- Fautes des premiers fichiers, corrigées aussi dans une base déjà remplie
update codenames_words w set word = x.bon
  from (values ('base', 'Bɶuf', 'Bœuf'), ('base', 'Cɶur', 'Cœur'), ('base', 'Nɶud', 'Nœud'),
               ('base', 'Millionaire', 'Millionnaire'), ('medieval', 'Trobadour', 'Troubadour'),
               ('apero', 'Sauciisson', 'Saucisson')) x(theme, faute, bon)
  join codenames_themes t on t.slug = x.theme
 where w.theme_id = t.id and w.word = x.faute
   and not exists (select 1 from codenames_words d where d.theme_id = t.id and d.id <> w.id and codenames_fold(d.word) = codenames_fold(x.bon));

-- ---------- Base (base.txt) ----------
select pg_temp.codenames_import('base', $mots$
Afrique
Aiguille
Aile
Air
Alien
Allemagne
Alpes
Amour
Ampoule
Amérique
Ange
Angleterre
Anneau
Appareil
Araignée
Arc
Argent
Asile
Astérix
Atlantique
Atout
Australie
Avion
Avocat
Baguette
Baie
Balance
Baleine
Balle
Ballon
Banane
Banc
Bande
Banque
Bar
Barbe
Base
Bateau
Berlin
Bière
Blé
Bombe
Bon
Botte
Bouche
Bouchon
Bougie
Boulet
Bourse
Bouteille
Bouton
Boîte
Branche
Bretelle
Brique
Bureau
But
Bâton
Bête
Bûche
Bœuf
Cabinet
Cadre
Cafard
Café
Camembert
Campagne
Canada
Canard
Canne
Canon
Carreau
Carrière
Carte
Carton
Cartouche
Casino
Ceinture
Cellule
Centre
Cercle
Champ
Champagne
Chance
Chapeau
Charge
Charme
Chasse
Chat
Chausson
Chaîne
Chef
Chemise
Cheval
Chevalier
Chien
Chine
Chocolat
Chou
Château
Cinéma
Cirque
Citrouille
Classe
Club
Clé
Cochon
Code
Col
Colle
Commerce
Coq
Corde
Corne
Coton
Coupe
Courant
Couronne
Course
Court
Couteau
Couverture
Critique
Crochet
Cuisine
Cycle
Cœur
Danse
Dinosaure
Docteur
Don
Dragon
Droit
Droite
Eau
Enceinte
Ensemble
Entrée
Espace
Espagne
Espion
Esprit
Essence
Europe
Facteur
Fantôme
Farce
Fer
Ferme
Feu
Feuille
Figure
Filet
Fin
Flûte
Formule
Fort
Forêt
Fou
Foyer
Fraise
Français
Front
Fuite
Garde
Gauche
Gel
Glace
Gorge
Grain
Grenade
Grue
Grèce
Guerre
Guide
Géant
Génie
Herbe
Himalaya
Histoire
Hiver
Hollywood
Héros
Hôpital
Hôtel
Indien
Iris
Jet
Jeu
Jour
Journal
Jumelles
Jungle
Kangourou
Kiwi
Lait
Langue
Laser
Lentille
Lettre
Licorne
Lien
Ligne
Lion
Liquide
Lit
Livre
Londres
Louche
Lumière
Lune
Lunettes
Luxe
Machine
Magie
Main
Majeur
Maladie
Manche
Manège
Marche
Marin
Marque
Marron
Mars
Maîtresse
Membre
Menu
Meuble
Microscope
Miel
Millionnaire
Mine
Mineur
Mode
Molière
Mort
Mouche
Moule
Mousse
Moustache
Mémoire
Nain
Napoléon
Neige
New-York
Ninja
Noir
Note
Noël
Nuit
Numéro
Nœud
Oiseau
Opéra
Opération
Or
Orange
Ordre
Page
Paille
Palais
Palme
Papier
Parachute
Paris
Partie
Passe
Patron
Pendule
Pensée
Perle
Peste
Phare
Physique
Piano
Pied
Pigeon
Pile
Pilote
Pingouin
Pirate
Pièce
Place
Plage
Plan
Planche
Plante
Plat
Plateau
Plume
Point
Poire
Poison
Poisson
Police
Pomme
Pompe
Portable
Poste
Pouce
Poêle
Princesse
Prise
Prêt
Pyramide
Pétrole
Pêche
Pôle
Quartier
Queue
Radio
Raie
Rame
Rat
Rayon
Recette
Reine
Religieuse
Remise
Requin
Restaurant
Robe
Robot
Roi
Rome
Ronde
Rose
Rouge
Rouleau
Roulette
Russie
Règle
Résistance
Révolution
Sardine
Satellite
Schtroumpf
Science
Scène
Sens
Sept
Serpent
Sirène
Siège
Sol
Soldat
Soleil
Solution
Somme
Sorcière
Sortie
Souris
Table
Tableau
Talon
Tambour
Temple
Temps
Tennis
Terre
Timbre
Titre
Toile
Tokyo
Tour
Trait
Trou
Trésor
Tube
Tuile
Tête
Uniforme
Vague
Vaisseau
Vampire
Vase
Vent
Verre
Vert
Vie
Vin
Visage
Vision
Voile
Voiture
Vol
Voleur
Volume
Zéro
Échelle
Éclair
École
Égalité
Égypte
Éponge
Étoile
Étude
Œil
Œuf
$mots$);

-- ---------- Mythes et Légendes (mythes.txt) ----------
select pg_temp.codenames_import('mythes', $mots$
Dieu
Déesse
Zeus
Hercule
Olympe
Foudre
Trident
Poséidon
Hadès
Enfer
Paradis
Dragon
Licorne
Phénix
Sirène
Centaure
Minotaure
Labyrinthe
Méduse
Serpent
Pierre
Miroir
Cyclope
Œil
Géant
Titan
Atlantide
Océan
Déluge
Arche
Vampire
Loup-garou
Lune
Fantôme
Esprit
Sorcière
Chaudron
Balai
Malédiction
Prophétie
Oracle
Destin
Héros
Légende
Mythe
Conte
Fée
Lutin
Farfadet
Arc-en-ciel
Or
Trésor
Gardien
Monstre
Bête
Hydre
Chimère
Sphinx
Énigme
Pyramide
Momie
Pharaon
Maléfice
Amulette
Talisman
Totem
Chaman
Rituel
Sacrifice
Temple
Autel
Statue
Idole
Relique
Graal
Excalibur
Épée
Rocher
Arthur
Merlin
Table
Chevalier
Quête
Épreuve
Immortalité
Nectar
Ambroisie
Pomme
Discorde
Guerre
Troie
Cheval
Bois
Talon
Achille
Flèche
Arc
Cupidon
Amour
Vénus
Mars
Thor
Marteau
Odin
Corbeau
Viking
Valhalla
Loki
Ruse
Fenrir
Loup
Kraken
Tentacule
Abysse
Léviathan
Yéti
Neige
Bigfoot
Forêt
Nymphe
Satyre
Flûte
Muse
Poème
Chant
Pégase
Aile
Soleil
Icare
Cire
Plume
Mer
Chute
Mémoire
Oubli
Styx
Barque
Passeur
Pièce
Cerbère
Chien
Porte
Enfers
Démons
Ange
Auréole
Eden
Pommier
Création
Chaos
Univers
Étoile
Constellation
$mots$);

-- ---------- Médiéval (medieval.txt) ----------
select pg_temp.codenames_import('medieval', $mots$
Château
Fort
Donjon
Tour
Rempart
Douve
Pont-levis
Herse
Grille
Porte
Muraille
Créneau
Meurtrière
Cour
Trône
Roi
Reine
Prince
Princesse
Couronne
Sceptre
Royaume
Duché
Seigneur
Vassal
Serf
Paysan
Village
Taverne
Auberge
Chope
Bière
Hydromel
Banquet
Festin
Sanglier
Rôti
Pain
Miche
Épée
Bouclier
Armure
Heaume
Casque
Cotte
Maille
Lance
Hallebarde
Hache
Masse
Arc
Flèche
Carquois
Arbalète
Catapulte
Trébuchet
Bélier
Siège
Bataille
Guerre
Tournoi
Joute
Cheval
Destrier
Écurie
Selle
Éperon
Fer
Forge
Forgeron
Enclume
Marteau
Feu
Acier
Chevalier
Écuyer
Page
Blason
Bannière
Étendard
Écu
Croix
Croisade
Templier
Moine
Abbaye
Monastère
Cloche
Cathédrale
Église
Vitrail
Parchemin
Plume
Encre
Sceau
Cire
Livre
Enluminure
Barde
Luth
Troubadour
Jongleur
Bouffon
Fou
Grelot
Pilori
Cachot
Geôle
Chaîne
Bourreau
Hache
Gibet
Potence
Peste
Rat
Sorcière
Bûcher
Alchimiste
Potion
Élixir
Or
Bourse
Écu
Pièce
Impôt
Dîme
Moulin
Blé
Farine
Puits
Seau
Chariot
Roue
Boue
Route
Forêt
Braconnier
Robin
Capuche
Tunique
Cape
Botte
Ceinture
Dague
Fourreau
Garde
Sentinelle
Patrouille
Guet
Trompette
Cor
Tambour
Serment
$mots$);

-- ---------- Science-Fiction (science.txt) ----------
select pg_temp.codenames_import('science', $mots$
Espace
Galaxie
Univers
Étoile
Planète
Lune
Soleil
Orbite
Astéroïde
Comète
Météore
Trou noir
Nébuleuse
Cosmos
Voie lactée
Fusée
Navette
Vaisseau
Soucoupe
Ovni
Capsule
Station
Base
Colonie
Dôme
Scaphandre
Combinaison
Casque
Oxygène
Gravité
Apesanteur
Équipage
Capitaine
Pilote
Commandant
Radar
Écran
Bouton
Levier
Tableau
Panneau
Alerte
Sirène
Sas
Hublot
Hyperespace
Vitesse
Lumière
Laser
Rayon
Bouclier
Énergie
Réacteur
Carburant
Plasma
Atome
Nucléaire
Radiation
Mutation
Mutant
Alien
Extraterrestre
Martien
Monstre
Tentacule
Invasion
Attaque
Guerre
Flotte
Bataille
Robot
Androïde
Cyborg
Droïde
Machine
Automate
Intelligence
Cerveau
Puce
Circuit
Câble
Métal
Titane
Clone
Clonage
Génétique
ADN
Laboratoire
Expérience
Virus
Antidote
Quarantaine
Hibernation
Sommeil
Cryogénie
Futur
Passé
Temps
Voyage
Machine
Paradoxe
Portail
Dimension
Univers
Téléportation
Hologramme
Projection
Virtuel
Réalité
Matrice
Simulation
Code
Piratage
Virus
Réseau
Signal
Transmission
Fréquence
Antenne
Satellite
Sonde
Rover
Exploration
Découverte
Monde
Désert
Glace
Jungle
Cratère
Poussière
Roche
Cristal
Minerai
Empire
République
Rebelle
Résistance
Dictature
Surveillance
Caméra
Drone
Exosquelette
Armure
Blaster
Sabre
Plasma
$mots$);

-- ---------- Cinéma (cinema.txt) ----------
select pg_temp.codenames_import('cinema', $mots$
Film
Caméra
Objectif
Écran
Toile
Salle
Fauteuil
Pop-corn
Ticket
Billet
Séance
Affiche
Bande-annonce
Générique
Début
Scène
Séquence
Plan
Prise
Clap
Action
Coupez
Réalisateur
Metteur
Acteur
Actrice
Star
Vedette
Figurant
Doublure
Cascade
Cascadeur
Casting
Rôle
Personnage
Héros
Méchant
Monstre
Scénario
Script
Dialogue
Réplique
Texte
Improvisation
Costume
Maquillage
Perruque
Masque
Décor
Studio
Plateau
Projecteur
Lumière
Ombre
Son
Micro
Perche
Musique
Bande-son
Bruitage
Montage
Coupure
Effets
Spéciaux
Fond vert
Animation
Dessin
3D
Noir et blanc
Couleur
Muets
Sous-titre
Doublage
Voix
Oscar
César
Palme
Festival
Tapis rouge
Photographe
Flash
Critique
Note
Navet
Chef-d'œuvre
Succès
Box-office
Blockbuster
Saga
Suite
Remake
Culte
Classique
Comédie
Drame
Action
Aventure
Horreur
Peur
Thriller
Suspense
Policier
Polar
Western
Cowboy
Duel
Science-fiction
Fantastique
Romance
Amour
Baiser
Comédie musicale
Danse
Chant
Documentaire
Biopic
Court-métrage
Bobine
Pellicule
Vidéo
DVD
Streaming
Télévision
Série
Épisode
Saison
Suspense
Twist
Chute
Caméo
Producteur
Budget
Tournage
Extérieur
Intérieur
Cliché
Suspense
$mots$);

-- ---------- Gastronomie et Cuisine (gastronomie.txt) ----------
select pg_temp.codenames_import('gastronomie', $mots$
Cuisine
Recette
Chef
Cuisinier
Marmiton
Tablier
Toque
Fourneau
Plaque
Four
Micro-ondes
Frigo
Congélateur
Évier
Planche
Couteau
Fourchette
Cuillère
Louche
Fouet
Spatule
Rouleau
Poêle
Casserole
Marmite
Cocotte
Plat
Moule
Saladier
Bol
Assiette
Verre
Tasse
Carafe
Nappe
Serviette
Menu
Carte
Entrée
Plat
Dessert
Fromage
Apéritif
Digestif
Addition
Pourboire
Restaurant
Bistrot
Brasserie
Boulangerie
Pâtisserie
Boucherie
Marché
Épicerie
Pain
Baguette
Croissant
Brioche
Farine
Levure
Pâte
Beurre
Huile
Vinaigre
Sel
Poivre
Épice
Herbe
Ail
Oignon
Échalote
Persil
Basilic
Thym
Piment
Moutarde
Mayonnaise
Ketchup
Sauce
Bouillon
Crème
Lait
Œuf
Omelette
Viande
Bœuf
Poulet
Porc
Agneau
Steak
Rôti
Saucisse
Jambon
Bacon
Poisson
Saumon
Thon
Crevette
Huître
Moule
Légume
Carotte
Pomme de terre
Tomate
Salade
Courgette
Aubergine
Champignon
Truffe
Haricot
Riz
Pâtes
Semoule
Fruit
Pomme
Poire
Banane
Fraise
Cerise
Citron
Orange
Pêche
Abricot
Raisin
Avocat
Sucre
Miel
Confiture
Chocolat
Vanille
Caramel
Gâteau
Tarte
Crêpe
Gaufre
Glace
Sorbet
Mousse
Biscuit
Bonbon
Café
Thé
Jus
Vin
Bière
Champagne
Eau
$mots$);

-- ---------- Enquête (enquete.txt) ----------
select pg_temp.codenames_import('enquete', $mots$
Enquête
Détective
Inspecteur
Commissaire
Police
Flic
Agent
Espion
Taupe
Double
Secret
Mission
Dossier
Archive
Code
Chiffre
Message
Cryptage
Micro
Écoute
Caméra
Surveillance
Filature
Jumelles
Loupe
Indice
Preuve
Trace
Empreinte
ADN
Sang
Cheveu
Poussière
Témoin
Déposition
Interrogatoire
Aveu
Mensonge
Alibi
Suspect
Coupable
Innocent
Complice
Victime
Cadavre
Corps
Autopsie
Légiste
Morgue
Meurtre
Assassinat
Crime
Délit
Vol
Cambriolage
Braquage
Casse
Rançon
Enlèvement
Otage
Chantage
Menace
Sabotage
Poison
Cyanure
Venin
Seringue
Couteau
Poignard
Arme
Pistolet
Revolver
Fusil
Silencieux
Balle
Douille
Gâchette
Tir
Explosion
Bombe
Détonateur
Minuterie
Coffre
Serrure
Clé
Passe-partout
Crochet
Alarme
Laser
Camouflage
Déguisement
Perruque
Lunettes
Masque
Fausse identité
Passeport
Valise
Mallette
Argent
Billet
Diamant
Bijou
Tableau
Trésor
Contrebande
Trafic
Mafia
Gang
Parrain
Cartel
Corrompu
Tribunal
Juge
Avocat
Procès
Jury
Verdict
Prison
Cellule
Barreau
Menottes
Évasion
Cavale
Fuite
Planque
Repaire
QG
Radar
Satellite
Piratage
Hacker
Mot de passe
Piège
Guet-apens
Danger
Mystère
Énigme
Mobile
Vengeance
Jalousie
Héritage
Assurance
$mots$);

-- ---------- Voyage (voyage.txt) ----------
select pg_temp.codenames_import('voyage', $mots$
Voyage
Vacances
Départ
Arrivée
Retour
Valise
Bagage
Sac à dos
Passeport
Visa
Billet
Réservation
Douane
Frontière
Contrôle
Aéroport
Avion
Hublot
Aile
Pilote
Hôtesse
Décollage
Atterrissage
Escale
Retard
Gare
Train
Wagon
Quai
Rail
Métro
Bus
Car
Voiture
Route
Autoroute
Péage
Carte
GPS
Boussole
Direction
Nord
Sud
Est
Ouest
Bateau
Navire
Ferry
Croisière
Port
Phare
Ancre
Voile
Hôtel
Chambre
Réception
Clé
Auberge
Camping
Tente
Duvet
Caravane
Location
Plage
Sable
Mer
Océan
Vague
Coquillage
Parasol
Serviette
Maillot
Crème
Lunettes
Soleil
Chaleur
Bronzage
Montagne
Sommet
Neige
Ski
Randonnée
Sentier
Forêt
Jungle
Désert
Dune
Oasis
Île
Archipel
Volcan
Cascade
Rivière
Fleuve
Lac
Pont
Ville
Capitale
Village
Rue
Place
Monument
Musée
Temple
Pyramide
Château
Ruine
Tour
Marché
Souvenir
Carte postale
Timbre
Appareil
Photo
Selfie
Guide
Touriste
Langue
Dictionnaire
Traduction
Monnaie
Change
Euro
Dollar
Budget
Dépense
Décalage
Horaire
Climat
Météo
Pluie
Vent
Orage
Exotique
Aventure
Découverte
Exploration
Safari
Savane
Excursion
Visite
Détente
Repos
Évasion
Horizon
Monde
Globe
Terre
$mots$);

-- ---------- Apéro (apero.txt) ----------
select pg_temp.codenames_import('apero', $mots$
Apéro
Verre
Trinquer
Santé
Soirée
Fête
Musique
Danse
Piste
DJ
Bar
Comptoir
Tabouret
Cocktail
Shaker
Glaçon
Paille
Citron
Menthe
Mojito
Spritz
Vin
Rouge
Blanc
Rosé
Bouchon
Tire-bouchon
Bouteille
Champagne
Bulles
Coupe
Bière
Pinte
Pression
Mousse
Shot
Cul-sec
Tequila
Sel
Rhum
Vodka
Gin
Whisky
Gueule de bois
Ivresse
Bourré
Pompette
Chips
Cacahuète
Olive
Saucisson
Fromage
Tapas
Toast
Brochette
Tartinade
Ambiance
Lumière
Tamisée
Bougie
Nuit
Minuit
Aube
Rencontre
Regard
Sourire
Clin d'œil
Séduction
Drague
Flirt
Compliment
Numéro
Message
Rendez-vous
Baiser
Bisou
Langue
Lèvres
Cou
Nuque
Frisson
Caresses
Mains
Peau
Douceur
Chaleur
Transpiration
Souffle
Murmure
Secret
Désir
Envie
Tentation
Plaisir
Passion
Amour
Amant
Maîtresse
Couple
Lit
Drap
Oreiller
Matelas
Chambre
Porte
Verrou
Nu
Déshabiller
Chemise
Bouton
Fermeture
Sous-vêtement
Dentelle
Soie
Bas
Jarretelle
Talon
Rouge à lèvres
Parfum
Odeur
Massage
Huile
Crème
Fouet
Menottes
Bandeau
Jeu
Gage
Action
Vérité
Cap
Oser
Tabou
Fantasme
Rêve
Secret
Interdit
Coquin
Sexy
Chaud
Brûlant
Extase
Orgasme
Cœur
Battement
Rythme
Étreinte
Corps
Fusion
Bite
Chatte
Seins
Salope
Sperme
Vagin
Gode
$mots$);

-- ---------- Gueuse (gueuse.txt) ----------
select pg_temp.codenames_import('gueuse', $mots$
El tigre
Nathan
Amine
Gab
Sebastien
Julien
Alexis
Nathan sus
Chevrex
Harill Extenz
Baldrich Drache der Toten
Mifune
Burning Boy
Ice Tea
Mockley
Captain Zyklon B
Docteur Bourbier
Superette Man
Noisy Boy
Rachid
Le Berger
Filou
Mamie Kalash
Satan
Honore
Mason
Hoarau
Zla
Holy Gab
Poussin
CP9
Monsieur X
Cheb man
Molag Bal
VDJ
Denis
Foxy (Gay)
Hood Boys
BeatBox
momo du quartier skin barber
Le Fantôme du Discord
Zortax
Lenselo
Greyka
ZobdeChval
l'Homme Stock
Metre Man
dresseur de Singe
Geoffrey
Bwipex
Targafly
Elaboody
Fernando Fernandez
Kuma
Dolan
Davos
Matthieu 
Karl
Shiro
Pierre
Le général des toilettes
Grengis Khan
Armée de Negrons
Bufferry
Xaro
Farah
Blackshot
Djibril le grand
Asahi Sama
Gaethan
Pingouin
Keliora
Le mec qui a tué pour moins que ça
Xmen
Imu Sama
RC Chatillon
Etendard
Ezil
Artzik
Tokyo
Doffy
Simba
Kitlher
Le match de box
Gueuse TV
L'américain du porno
L'Australien
Manon (La pute)
l'Equipe de sport 
Alexia forme chimio
Le domaine des sorcières
la Flex
Le domaine des VC
SALE PAKAT
lanceur de cacahuète
Abou Jaoud incident
Kops (enfant)
Kops (ado)
Alexandre
Nico
Daron d'Ilarak
Les chinois de Swtor
Lucas Machot
La riche conne
Groupe de triangulation Lucas Machot
Sandevistan
Galley La Compagnie
Criss la Crass
Foukoulangae
Freezer (Fifa)
le Daron
K3rlox
Zelvar
le PD du Clash
Gatino Air line
Urbex
centre de chatillon
Saint pont de Sevre
Jean Jaures
388
Valheim
Meuda
Coco Bongo
Velizy 2
Au bureau
Financier
Le village
Ishiraku Ramen
Shinsekai
Picard
Menu bateau
Zla
Air BNB
Kazin
Heineken Experience
Sparex
Aqua 
Cinéma
Breaking Bad Cuisine
Air Soft
Swtor
Wano Kuni
Durres
Chicha
Puff
Iqos
Cheb Man
Special Gueuse
JEEP à 1e
Gueusomobile
Cabane à bouteille de Zla
Zizi Check
Quazar
Tot musica
Tasty Crousty
Gueusonomikron
Enceinte Volée
Skyfoule
Micro de Gab
$mots$);

commit;

-- Contrôle : nombre de mots par thème
select t.name as theme, t.file as fichier, count(w.id) as mots
  from codenames_themes t left join codenames_words w on w.theme_id = t.id
 group by t.id order by t.pos;
