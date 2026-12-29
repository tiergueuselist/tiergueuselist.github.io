/* =========================================================
   CODENAMES — mode en ligne (salles, lobby, synchronisation)
   Toutes les règles et tous les droits sont vérifiés par les fonctions de
   supabase-codenames.sql. Ce script n'affiche que ce que le serveur envoie :
   un agent ne reçoit jamais la couleur d'une carte cachée.
   ========================================================= */
(function () {
    'use strict';

    const C = window.Codenames, { $, $$, h, E, TEAM, toast, ask, show, wait, config } = C;
    const LS_ROOM = 'codenames_room';          // { token, code } : la clé personnelle de ma place
    const LS_NAME = 'codenames_name';
    const BEAT_LIVE = 8000, BEAT_POLL = 2500;  // battement de cœur : avec temps réel / sans temps réel

    let session = null, state = null, live = false, channel = null, offline = false;
    let finishing = false;                      // l'animation de fin est en cours : l'écran de résultat attend
    const pending = new Map();                  // sélections envoyées mais pas encore confirmées : pos → oui/non
    let sending = 0, configTimer = null, configDirty = false;

    const me = () => state.players.find((p) => p.id === state.me);
    const isHost = () => state.room.host === state.me;

    // ---------- Appels au serveur ----------
    async function rpc(fn, args) {
        if (!C.sb) throw new Error('Connexion impossible : rechargez la page.');
        const { data, error } = await C.sb.rpc(`codenames_${fn}`, args);
        if (!error) { setOffline(false); return data; }
        if (error.code === 'PGRST202' || error.code === '42883') throw new Error("Le mode en ligne n'est pas encore installé : exécutez supabase-codenames.sql dans Supabase.");
        const e = new Error(error.code ? error.message : 'Connexion perdue. Nouvel essai en cours…');
        e.code = error.code || 'NETWORK';
        throw e;
    }
    // Action d'un joueur : le serveur répond avec le nouvel état
    async function act(fn, args = {}) {
        const mine = session;
        try {
            const next = await rpc(fn, { p_token: mine.token, ...args });
            if (session === mine && next) apply(next);
            return '';
        } catch (e) { if (session === mine) fail(e); return e.message; }
    }
    function fail(e, quiet) {
        if (e.code === 'CN401' || e.code === 'CN410') { leaveScreen(); toast(e.message, 'warn'); return; }
        if (e.code === 'NETWORK') setOffline(true);
        if (!quiet) toast(e.message, 'warn');
    }
    function setOffline(on) {
        if (offline === on) return;
        offline = on;
        document.body.classList.toggle('cn-offline', on);
    }

    // ---------- Synchronisation ----------
    let pulling = false, again = false;
    async function pull() {
        if (!session) return;
        if (pulling) { again = true; return; }
        pulling = true;
        const mine = session;
        lastBeat = Date.now();
        try { const next = await rpc('state', { p_token: mine.token }); if (session === mine) apply(next); }
        catch (e) { if (session === mine) fail(e, true); }
        pulling = false;
        if (again) { again = false; pull(); }
    }
    let lastBeat = 0;
    const beat = () => { if (session && Date.now() - lastBeat >= (live ? BEAT_LIVE : BEAT_POLL)) pull(); };
    // Minuterie dans un Worker : les navigateurs ralentissent celles des onglets en arrière-plan,
    // ce qui ferait passer le joueur pour déconnecté
    try {
        const w = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 1000)'], { type: 'text/javascript' })));
        w.onmessage = beat;
        w.onerror = () => setInterval(beat, 1000);
    } catch { setInterval(beat, 1000); }

    function connect(roomId) {
        if (channel) return;
        channel = C.sb.channel(`codenames-${roomId}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'codenames_sync', filter: `room_id=eq.${roomId}` }, (p) => { if (!state || (p.new?.version ?? Infinity) > state.version) pull(); })
            .subscribe((status) => { const was = live; live = status === 'SUBSCRIBED'; if (live && !was) pull(); });
    }
    function disconnect() {
        if (channel) C.sb.removeChannel(channel);
        channel = null; live = false;
    }

    function begin(token, first) {
        session = { token, code: first?.room.code };
        state = null; pending.clear();
        if (first) apply(first);
    }

    // ---------- Application d'un état reçu ----------
    async function apply(next) {
        const prev = state;
        if (prev && next.version < prev.version) return;       // réponse arrivée en retard
        state = next;
        if (!prev) {
            C.write(localStorage, LS_ROOM, { token: session.token, code: next.room.code });
            session.code = next.room.code;
            history.replaceState(null, '', `?salle=${next.room.code}`);
            connect(next.room.id);
        }
        const g = next.game, before = prev && prev.game, same = g && before && g.id === before.id;
        if (next.room.status === 'lobby') { finishing = false; C.stopEffects(); return renderLobby(); }
        if (same && before.status === 'playing' && g.status === 'over') {
            finishing = true;
            renderPlay();
            const played = await C.effects(before, next);
            if (!played || state.game?.id !== g.id) return;
            finishing = false;
            return renderEnd();
        }
        if (finishing && same) return;
        finishing = false;
        if (g.status === 'over') return renderEnd();
        if (!same) {
            pending.clear();
            C.stopEffects();
            if (prev && !launching) return C.curtain($('#cn-steps'), () => state?.game?.status === 'playing' && renderPlay()).then(opening);
            return renderPlay();
        }
        renderPlay();
        if (prev.missing.length && !next.missing.length) toast('Tout le monde est là : la partie reprend !', 'success');
        C.effects(before, next);
    }
    const opening = () => { const g = state?.game; if (g && g.status === 'playing' && g.turn === 1 && g.phase === 'clue') C.banner(g.team, `Les ${TEAM[g.team].name} commencent`, 'Le maître-espion cherche son premier indice'); };

    // ---------- Lobby ----------
    function flags() {
        const host = isHost();
        $$('[data-host]').forEach((el) => { el.hidden = !host; });
        $$('[data-guest]').forEach((el) => { el.hidden = host; });
    }
    function seatOptions() {
        const playing = state.room.status === 'playing', my = me();
        return {
            me: state.me, host: state.room.host, solo: true,
            // S'asseoir : librement avant la partie ; pendant, seulement si on n'a pas de place
            onSit: (team, role) => (!playing || !my.role) && !(playing && my.locked && role === 'agent') && (() => act('sit', { p_team: team, p_role: role })),
            canManage: (p) => isHost() || (p.id === state.me && !playing && p.team),
            onPlayer: (p) => {
                const host = isHost(), move = (team, role) => act(host ? 'host_move' : 'sit', { ...(host && { p_player: p.id }), p_team: team, p_role: role });
                C.managePlayer(p, {
                    seat: move, stand: true,
                    blocked: (team, role) => (role === 'spymaster' ? state.players.some((o) => o.id !== p.id && o.team === team && o.role === role)
                        : p.locked || state.players.filter((o) => o.id !== p.id && o.team === team && o.role === role).length >= 6),
                    remove: host && p.id !== state.me && (async () => { if (await ask(`Retirer ${p.name} ?`, 'Sa place sera libérée. Cette personne pourra revenir avec le code de la salle.', 'Retirer', true)) act('host_kick', { p_player: p.id }); })
                });
            }
        };
    }
    const seatsSig = () => [state.players, state.room.host, state.room.status];

    function renderLobby() {
        const host = isHost(), r = state.room;
        // On n'écrase pas les réglages que l'hôte est en train de modifier
        config.editable = host;
        config.onChange = configChanged;
        if (!configDirty) { config.selected = new Set(r.themes); config.custom = [...r.custom]; }
        show('lobby');
        C.refreshConfig();
        flags();
        if ($('#lobby-code').textContent !== r.code) $('#lobby-code').replaceChildren(...[...r.code].map((c, i) => h('i', { style: `--i:${i}` }, c)));
        $('#lobby-count').textContent = C.plural(state.players.length, 'joueur');
        drawSeats($('#lobby-seats'));
        $('#lobby-help').textContent = host ? 'Touchez une place libre pour la prendre, ou un joueur pour le déplacer.' : 'Touchez une place libre pour la prendre.';
    }
    function drawSeats(box) {
        const s = JSON.stringify(seatsSig());
        if (box.dataset.sig === s) return;
        box.dataset.sig = s;
        C.renderSeats(box, state.players, seatOptions());
    }
    function lobbyRecap() {
        C.recap($('#lobby-recap'), state.players, h('span', { class: 'font-normal text-gray-300' }, '🎲 Tirée au sort au lancement'));
        const why = C.teamsBlocker(state.players) || C.wordBlocker(), go = $('#btn-start');
        $('#lobby-why').textContent = why;
        go.disabled = !!why;
        go.classList.toggle('btn-ready', !why);
    }
    // L'hôte change un réglage : envoi groupé, pour ne pas appeler le serveur à chaque clic
    function configChanged(user) {
        if (C.phase !== 'lobby' || !state) return;
        lobbyRecap();
        if (!user || !isHost()) return;
        configDirty = true;
        clearTimeout(configTimer);
        configTimer = setTimeout(sendConfig, 350);
    }
    async function sendConfig() {
        clearTimeout(configTimer);
        if (!configDirty || !state) return '';
        configDirty = false;
        return act('host_config', { p_themes: [...config.selected], p_custom: config.custom });
    }

    let launching = false;
    async function launch(ev) {
        if (launching) return;
        launching = true;
        const from = ev.currentTarget;
        try {
            // Le serveur lit les réglages enregistrés : les derniers changements partent d'abord
            if (await sendConfig()) return;
            let next = null;
            try { next = await rpc('host_start', { p_token: session.token }); } catch (e) { fail(e); return; }
            await C.curtain(from, () => { $('#game-seats').dataset.sig = ''; apply(next); });
            opening();
        } finally { launching = false; }
    }

    // ---------- Partie ----------
    function renderPlay() {
        const g = state.game, my = me(), paused = state.missing.length > 0, mine = g.status === 'playing' && !paused && my.team === g.team;
        for (const [pos, on] of pending) {
            const c = g.cards[pos];
            if (c.revealed) continue;
            c.picks = c.picks.filter((id) => id !== state.me).concat(on ? [state.me] : []);
        }
        show('play');
        C.drawPlay(state, {
            me: state.me, players: state.players, key: my.role === 'spymaster' && g.status === 'playing',
            clue: mine && my.role === 'spymaster' && ((word, count) => act('clue', { p_word: word, p_count: count })),
            pick: mine && my.role === 'agent' && g.phase === 'guess' && pick,
            ok: validate
        });
        drawPause();
        const canPass = mine && my.role === 'agent' && g.phase === 'guess' && g.made > 0;
        C.redraw($('#play-actions'), ['online', my.team, my.role, canPass, state.room.code, isHost(), g.status], () => [
            my.role === 'agent' && h('button', { type: 'button', class: 'uc-btn main', disabled: !canPass, onclick: () => act('pass', { p_turn: state.game.turn }) }, 'Passer au tour suivant'),
            h('span', { class: `cn-pill ${my.team || ''}` }, !my.role ? '👀 Spectateur' : my.role === 'spymaster' ? `🕵️ Maître-espion ${TEAM[my.team].one.replace('bleue', 'bleu')}` : `🎯 Agent ${TEAM[my.team].one.replace('bleue', 'bleu')}`),
            h('button', { type: 'button', class: 'uc-btn', onclick: openTeams }, `👥 Salle ${state.room.code}`),
            h('button', { type: 'button', class: 'uc-btn', onclick: () => $('#dlg-rules').showModal() }, '📖 Règles')]);
        if ($('#dlg-teams').open) { flags(); drawSeats($('#game-seats')); }
    }
    function openTeams() {
        flags();
        drawSeats($('#game-seats'));
        if (!$('#dlg-teams').open) $('#dlg-teams').showModal();
    }

    function drawPause() {
        const old = $('#cn-pause');
        if (!state.missing.length) { old?.remove(); return; }
        const list = state.missing.map((m) => { const [t, r] = m.split('_'), who = state.players.find((p) => p.team === t && p.role === r); return `${r === 'spymaster' ? 'le maître-espion' : 'un agent'} des ${TEAM[t].name}${who ? ` (${who.name})` : ''}`; });
        const free = !me().role, sig = JSON.stringify([list, free, isHost()]);
        if (old?.dataset.sig === sig) return;
        old?.remove();
        $('#board').after(h('div', { id: 'cn-pause', 'data-sig': sig, role: 'status' }, h('div', {},
            h('span', { class: 'e', 'aria-hidden': 'true' }, '⏸️'), h('h2', {}, 'Partie en pause'), h('p', {}, `En attente : ${new Intl.ListFormat('fr').format(list)}.`),
            h('p', { class: 'sm' }, 'La grille et le tour sont conservés. La partie reprendra toute seule.'),
            (free || isHost()) && h('button', { type: 'button', class: 'uc-btn main', onclick: openTeams }, free ? 'Prendre une place' : 'Réorganiser les équipes'))));
    }

    // Sélections et validations partent une par une, dans l'ordre : sur un réseau lent, une
    // validation ne doit pas arriver au serveur avant la sélection de sa carte
    let queue = Promise.resolve();
    const inOrder = (fn, args) => (queue = queue.then(() => (session ? act(fn, args) : '')));

    async function pick(pos, on) {
        pending.set(pos, on);
        renderPlay();                              // retour immédiat, confirmé ensuite par le serveur
        const err = await inOrder('pick', { p_pos: pos, p_on: on });
        if (pending.get(pos) === on) pending.delete(pos);
        if (err) pull();
    }
    async function validate(pos) {
        if (sending) return;
        sending++;
        C.playBoard.card(pos).classList.add('is-sent');
        const err = await inOrder('reveal', { p_pos: pos, p_turn: state.game.turn });
        sending--;
        pending.delete(pos);
        if (C.phase === 'play') $(`#board [data-pos="${pos}"]`)?.classList.remove('is-sent');
        if (err) pull();
    }

    // ---------- Fin ----------
    function renderEnd() {
        if (C.phase !== 'end') { C.stopEffects(); show('end'); }
        const host = isHost(), sig = JSON.stringify([state.game.id, host]);
        if ($('#s-end').dataset.sig === sig && $('#end-actions').childElementCount) return;
        $('#s-end').dataset.sig = sig;
        C.drawEnd(state, [
            host ? h('button', { type: 'button', class: 'uc-btn main hero big btn-sheen', onclick: launch }, '🔄 Rejouer') : h('p', { class: 'cn-waiting self-center text-center' }, "L'hôte peut relancer une partie"),
            host && h('button', { type: 'button', class: 'uc-btn big', onclick: () => act('host_lobby') }, 'Retourner au lobby'),
            h('button', { type: 'button', class: 'uc-btn big', onclick: leave }, 'Quitter la salle')].filter(Boolean));
    }

    // ---------- Entrer, sortir ----------
    let entering = false;
    async function enter(fn, args) {
        const name = E.clean($('#join-name').value), err = $('#join-err');
        if (entering) return;
        if (!name) { err.textContent = 'Choisissez un pseudo.'; C.shake($('#join-name')); $('#join-name').focus(); return; }
        entering = true; err.textContent = '';
        document.body.classList.add('cn-busy');
        try {
            const r = await rpc(fn, { ...args, p_name: name });
            C.write(localStorage, LS_NAME, name);
            // Une seule salle par navigateur : on libère proprement l'ancienne place
            const old = C.read(localStorage, LS_ROOM);
            if (old?.token) rpc('leave', { p_token: old.token }).catch(() => {});
            begin(r.token, r.state);
        } catch (e) { err.textContent = e.message; C.shake($('#s-join')); }
        document.body.classList.remove('cn-busy');
        entering = false;
    }
    function leaveScreen() {
        disconnect();
        session = state = null; pending.clear(); finishing = false; configDirty = false; clearTimeout(configTimer);
        C.write(localStorage, LS_ROOM, null);
        history.replaceState(null, '', location.pathname);
        setOffline(false);
        C.stopEffects(); C.playBoard.reset(); C.endBoard.reset();
        $('#cn-pause')?.remove();
        $('#s-end').dataset.sig = ''; $('#end-actions').replaceChildren();
        config.selected = new Set(['base']); config.custom = []; config.editable = true; config.onChange = () => {};
        show('home'); C.refreshConfig();
    }
    async function leave() {
        const solo = state.players.length === 1;
        if (!await ask('Quitter la salle ?', solo ? 'Vous êtes seul : la salle sera fermée.' : `Votre place sera libérée.${isHost() ? " Un autre joueur deviendra l'hôte." : ''}`, 'Quitter', true) || !session) return;
        const token = session.token;
        leaveScreen();
        rpc('leave', { p_token: token }).catch(() => {});
    }
    async function closeRoom() {
        if (!await ask('Fermer la salle ?', 'Tous les joueurs seront renvoyés à l\'accueil et le code ne fonctionnera plus.', 'Fermer la salle', true) || !session) return;
        try { await rpc('host_close', { p_token: session.token }); leaveScreen(); toast('Salle fermée.'); } catch (e) { fail(e); }
    }
    async function share(what) {
        const link = `${location.origin}${location.pathname}?salle=${state.room.code}`;
        if (what === 'link' && navigator.share && matchMedia('(pointer: coarse)').matches) {
            try { await navigator.share({ title: 'Codenames', text: `Rejoins ma salle Codenames : ${state.room.code}`, url: link }); return; } catch (e) { if (e.name === 'AbortError') return; }
        }
        try { await navigator.clipboard.writeText(what === 'link' ? link : state.room.code); toast(what === 'link' ? "Lien d'invitation copié !" : 'Code copié !', 'success'); }
        catch { toast(what === 'link' ? link : `Code : ${state.room.code}`); }
    }
    function openJoin(code) {
        show('join'); C.refreshConfig();
        $('#join-name').value = $('#join-name').value || C.read(localStorage, LS_NAME) || '';
        if (code) $('#join-code').value = code;
        $('#join-err').textContent = '';
        ($('#join-name').value ? $('#join-code') : $('#join-name')).focus({ preventScroll: true });
    }

    // ---------- Événements ----------
    $('#go-online').addEventListener('click', () => openJoin());
    $('#join-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const code = $('#join-code').value.replace(/[^a-z0-9]/gi, '').toUpperCase();
        if (code.length !== 6) { $('#join-err').textContent = 'Le code comporte 6 caractères.'; C.shake($('#join-code')); return; }
        enter('join', { p_code: code });
    });
    $('#btn-create').addEventListener('click', () => enter('create', {}));
    $('#btn-shuffle').addEventListener('click', () => act('host_shuffle'));
    $('#btn-start').addEventListener('click', launch);
    $$('[data-copy]').forEach((b) => b.addEventListener('click', () => share(b.dataset.copy)));
    $$('[data-leave]').forEach((b) => b.addEventListener('click', leave));
    $('[data-close]').addEventListener('click', closeRoom);
    $('#tm-lobby').addEventListener('click', async () => { if (await ask('Arrêter la partie ?', 'Tout le monde revient au lobby et la grille est perdue.', 'Arrêter la partie', true)) act('host_lobby'); });

    // Fermeture ou actualisation : on prévient le serveur, qui accorde un court délai de grâce
    addEventListener('pagehide', () => {
        if (!session) return;
        const cfg = window.BINGO_CONFIG;
        fetch(`${cfg.SUPABASE_URL}/rest/v1/rpc/codenames_away`, { method: 'POST', keepalive: true, headers: { apikey: cfg.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_token: session.token }) }).catch(() => {});
    });
    addEventListener('pageshow', (e) => { if (e.persisted) pull(); });
    addEventListener('online', pull);
    addEventListener('offline', () => { if (session) setOffline(true); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) pull(); });

    // ---------- Démarrage ----------
    const code = (new URLSearchParams(location.search).get('salle') || '').replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 6);
    const saved = C.read(localStorage, LS_ROOM);
    async function resume() {
        // La place est retrouvée grâce au jeton ; sans réseau, on insiste
        begin(saved.token);
        document.body.classList.add('cn-busy');
        for (let i = 0; session && !state; i++) { await pull(); if (!state && session) await wait(Math.min(1500 + i * 500, 5000)); }
        document.body.classList.remove('cn-busy');
        if (state) toast('Vous avez retrouvé votre place.', 'success');
    }
    const useSaved = saved?.token && (!code || code === saved.code);
    if (!code && C.restoreLocal()) { /* partie locale reprise dans cet onglet */ }
    else if (useSaved) { show('home'); resume(); }
    else if (code) openJoin(code);
    else show('home');
    C.loadThemes();
})();
