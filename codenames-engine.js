/* =========================================================
   CODENAMES — moteur du mode local (règles pures, aucun affichage)
   Les indices se donnent à voix haute : ils ne sont ni saisis ni comptés
   ici. Le reste suit les règles de supabase-codenames.sql, qui font foi
   pour le mode en ligne. Une « game » a la même forme dans les deux modes,
   l'affichage est donc commun ; « local: true » marque celles d'ici.
   ========================================================= */
(function () {
    'use strict';

    const MIN_WORDS = 25;
    const other = (team) => (team === 'red' ? 'blue' : 'red');
    const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
    // Même mot sans tenir compte des majuscules ni du e-dans-l'o (« Bœuf », « Boeuf » ou « Bɶuf »)
    const fold = (s) => clean(s).toLocaleLowerCase('fr').replace(/[œɶ]/g, 'oe').replace(/’/g, "'");

    // Entier aléatoire uniforme dans [0, n[
    function rnd(n) {
        const max = Math.floor(0x100000000 / n) * n, buf = new Uint32Array(1);
        do crypto.getRandomValues(buf); while (buf[0] >= max);
        return buf[0] % n;
    }
    function shuffle(list) {
        const a = [...list];
        for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
        return a;
    }

    // Un mot par ligne ; lignes vides et doublons ignorés
    const parseWords = (text) => mergeWords([String(text).replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)]);
    // Réunit plusieurs listes sans jamais garder deux fois le même mot
    function mergeWords(lists) {
        const m = new Map();
        for (const list of lists) for (const w of list) { const k = fold(w); if (k && !m.has(k)) m.set(k, clean(w)); }
        return [...m.values()];
    }

    const randomTeam = () => (rnd(2) ? 'red' : 'blue');

    // Équipes équilibrées, un maître-espion chacune
    function splitTeams(players) {
        const first = randomTeam();
        return shuffle(players).map((p, i) => ({ ...p, team: i % 2 ? other(first) : first, role: i < 2 ? 'spymaster' : 'agent' }));
    }

    // used : mots déjà sortis (Set de clés fold), évités tant que c'est possible
    function newGame(words, { first = randomTeam(), apero = false, used = new Set() } = {}) {
        const bank = mergeWords([words]);
        if (bank.length < MIN_WORDS) throw new Error(`Il faut au moins ${MIN_WORDS} mots différents.`);
        const fresh = shuffle(bank.filter((w) => !used.has(fold(w)))), seen = shuffle(bank.filter((w) => used.has(fold(w))));
        const picked = shuffle([...fresh, ...seen].slice(0, MIN_WORDS));
        const colors = shuffle([...Array(9).fill(first), ...Array(8).fill(other(first)), ...Array(7).fill('neutral'), 'assassin']);
        return {
            local: true, status: 'playing', start_team: first, team: first, phase: 'guess', turn: 1, made: 0, max: null, apero, winner: null, reason: null,
            left: { [first]: 9, [other(first)]: 8 },
            cards: picked.map((word, i) => ({ word, color: colors[i], revealed: null, turn: null, picks: [] })),
            turns: [{ turn: 1, team: first, word: null, count: null, ended: null }]
        };
    }

    const now = (g) => g.turns[g.turns.length - 1];

    function endTurn(g, ended) {
        now(g).ended = ended;
        g.cards.forEach((c) => { c.picks = []; });
        Object.assign(g, { team: other(g.team), turn: g.turn + 1, made: 0 });
        g.turns.push({ turn: g.turn, team: g.team, word: null, count: null, ended: null });
    }

    function reveal(g, pos) {
        const c = g.cards[pos];
        if (g.status !== 'playing') throw new Error('La partie est terminée.');
        if (!c || c.revealed) throw new Error('Cette carte est déjà révélée.');
        if (!c.picks.length) throw new Error('Sélectionnez la carte avant de la valider.');
        c.revealed = g.cards.filter((x) => x.revealed).length + 1;
        c.turn = g.turn;
        c.picks = [];
        g.made++;
        if (c.color in g.left) g.left[c.color]--;
        const over = (winner, reason) => {
            now(g).ended = reason === 'assassin' ? 'assassin' : 'win';
            g.cards.forEach((x) => { x.picks = []; });
            Object.assign(g, { status: 'over', winner, reason });
        };
        if (c.color === 'assassin') over(other(g.team), 'assassin');
        else if (g.left[c.color] === 0) over(c.color, 'words');     // y compris si l'adversaire révèle la dernière carte
        else if (c.color !== g.team) endTurn(g, c.color === 'neutral' ? 'neutral' : 'opponent');
        return c.color;
    }

    const canPass = (g) => g.status === 'playing' && g.made >= 1;
    function pass(g) {
        if (!canPass(g)) throw new Error('Validez au moins une carte avant de passer.');
        endTurn(g, 'pass');
    }

    window.CodenamesEngine = { MIN_WORDS, other, clean, fold, rnd, shuffle, parseWords, mergeWords, randomTeam, splitTeams, newGame, reveal, canPass, pass };
})();
