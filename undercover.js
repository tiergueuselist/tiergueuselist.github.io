/* =========================================================
   UNDERCOVER — jeu local sur un seul appareil
   Les thèmes et les mots viennent de Supabase (supabase-undercover.sql).
   Le déroulé d'une partie ne quitte jamais l'appareil.
   ========================================================= */
(function () {
    'use strict';

    // ---------- Constantes ----------
    const CFG = window.BINGO_CONFIG || {};     // adresse + clé publique du projet, partagées avec le Bingo
    const MIN_PLAYERS = 3, MAX_PLAYERS = 20, MW_MIN = 5;
    const LS_SETUP = 'undercover_setup';       // prénoms, thèmes choisis, option Mister White
    const SS_GAME = 'undercover_game';         // partie en cours (effacée à la fin ou à la fermeture de l'onglet)
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

    // Habillage par catégorie. Un thème ajouté dans Supabase prend celui de sa catégorie.
    const CATS = {
        normal: { ico: '🎲', rgb: '99, 102, 241', amb: ['#6366f1', '#38bdf8'], burst: ['🎲', '✨', '💡'] },
        popculture: {
            ico: '🎬', rgb: '236, 72, 153', amb: ['#ec4899', '#06b6d4'], burst: ['🍿', '⭐', '🎮', '🎤'], discIco: '🎬',
            disc: 'Attention : certaines références peuvent être assez précises. Assurez-vous que les joueurs possèdent quelques connaissances en popculture !'
        },
        anime: {
            ico: '⚡', rgb: '139, 92, 246', amb: ['#8b5cf6', '#f97316'], burst: ['🌸', '⚡', '💥', '🍥'], discIco: '🌸',
            disc: 'Attention : certaines références sont assez spécifiques. Il vaut mieux avoir quelques connaissances en anime et manga pour profiter pleinement de la partie !'
        },
        apero: {
            ico: '🔥', rgb: '239, 68, 68', amb: ['#ef4444', '#f97316'], burst: ['🔥', '🔥', '🔥', '🍻'], discIco: '🍻',
            disc: 'Attention : le ou les perdants devront boire un verre ! Jouez de manière responsable et prévoyez une alternative sans alcool.'
        },
        gueuse: {
            ico: '🐐', rgb: '168, 85, 247', amb: ['#a855f7', '#facc15'], burst: ['🐐', '👑', '🐐', '💜'], discIco: '🐐',
            disc: 'Attention : ce thème contient des références spécifiques à notre groupe de potes. Assurez-vous que les participants connaissent suffisamment les personnes, événements et délires concernés pour éviter les parties déséquilibrées !'
        }
    };
    const catOf = (t) => CATS[t.category] || CATS.normal;
    const ROLES = {
        civil: { ico: '🙂', name: 'Civil', tip: 'Démasquez les imposteurs sans trahir votre mot.' },
        under: { ico: '🕵️', name: 'Undercover', tip: 'Votre mot est différent. Fondez-vous dans la masse !' },
        white: { ico: '🎩', name: 'Mister White', tip: 'Écoutez, bluffez et devinez le mot des civils.' }
    };

    // ---------- Utilitaires ----------
    const $ = (s, r = document) => r.querySelector(s);
    const $$ = (s, r = document) => [...r.querySelectorAll(s)];
    const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
    const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
    const fold = (s) => clean(s).toLocaleLowerCase('fr');
    const read = (store, k) => { try { return JSON.parse(store.getItem(k)); } catch { return null; } };
    const write = (store, k, v) => { try { v == null ? store.removeItem(k) : store.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } };
    const wait = (ms) => new Promise((r) => setTimeout(r, calm.matches ? Math.min(ms, 30) : ms));

    // Crée un élément ; le texte passe toujours par textContent (aucune injection HTML possible)
    function h(tag, props = {}, ...kids) {
        const el = document.createElement(tag);
        for (const [k, v] of Object.entries(props)) {
            if (v == null || v === false) continue;
            if (k === 'class') el.className = v;
            else if (k === 'style') el.style.cssText = v;
            else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
            else el.setAttribute(k, v === true ? '' : v);
        }
        el.append(...kids.filter((x) => x != null && x !== false));
        return el;
    }
    const avatar = (p, extra = '') => h('span', { class: 'uc-ava', style: `--h:${p.hue};${extra}`, 'aria-hidden': 'true' }, [...p.name][0].toLocaleUpperCase('fr'));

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

    function toast(message, type = 'info') {
        const border = { info: 'border-indigo-500/50', success: 'border-emerald-500/60', warn: 'border-amber-500/60' }[type];
        const el = h('div', { class: `toast-in bg-darkcard border ${border} rounded-xl px-4 py-3 text-sm text-gray-100 shadow-2xl` }, message);
        $('#toasts').append(el);
        setTimeout(() => el.remove(), 4000);
    }

    // Ouvre une fenêtre et renvoie true si elle est validée
    function openDialog(dlg) {
        if (dlg.abandon) dlg.abandon();
        return new Promise((resolve) => {
            const done = (ok) => { dlg.removeEventListener('close', onClose); dlg.abandon = null; resolve(ok); };
            // « close » arrive en différé : on ignore celui d'une ouverture précédente
            const onClose = () => { if (!dlg.open) done(dlg.returnValue === 'yes'); };
            dlg.abandon = () => done(false);
            dlg.addEventListener('close', onClose);
            dlg.returnValue = 'no';
            dlg.showModal();
        });
    }
    function ask(title, text, ok, danger) {
        $('#dlg-title').textContent = title;
        $('#dlg-text').textContent = text;
        $('#dlg-ok').textContent = ok;
        $('#dlg-ok').className = `uc-btn ${danger ? 'danger' : 'main'}`;
        return openDialog($('#dlg-confirm'));
    }

    // ---------- Règles pures (sans affichage) ----------
    // Environ un tiers d'imposteurs, Mister White compris : les civils restent toujours majoritaires.
    function splitRoles(n, withWhite) {
        const white = withWhite && n >= MW_MIN ? 1 : 0;
        const impostors = Math.max(1 + white, Math.floor(n / 3));
        return { civil: n - impostors, under: impostors - white, white };
    }

    const pairKey = (a, b) => [fold(a), fold(b)].sort().join('|');

    // Deux lignes consécutives = une paire
    function parsePairs(text) {
        const words = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).map(clean).filter(Boolean);
        const pairs = [], identical = [], duplicates = [], seen = new Set();
        for (let i = 0; i + 1 < words.length; i += 2) {
            const [a, b] = [words[i], words[i + 1]], key = pairKey(a, b);
            if (fold(a) === fold(b)) identical.push(a);
            else if (seen.has(key)) duplicates.push(`${a} / ${b}`);
            else { seen.add(key); pairs.push({ a, b }); }
        }
        return { words: words.length, pairs, identical, duplicates, orphan: words.length % 2 ? words[words.length - 1] : null };
    }

    function dealRoles(players, withWhite, pair) {
        const n = splitRoles(players.length, withWhite);
        const bag = shuffle([...Array(n.civil).fill('civil'), ...Array(n.under).fill('under'), ...Array(n.white).fill('white')]);
        const word = { civil: pair.a, under: pair.b, white: null };
        const cards = players.map((p, i) => ({ name: p.name, hue: p.hue, role: bag[i], word: word[bag[i]] }));
        // Premier à parler : au hasard, mais jamais Mister White
        const starters = cards.map((_, i) => i).filter((i) => cards[i].role !== 'white');
        return { cards, first: starters[rnd(starters.length)], mix: n };
    }

    // ---------- Effets (particules) ----------
    const fx = (() => {
        const cv = $('#uc-fx'), ctx = cv.getContext('2d');
        let parts = [], running = false, last = 0;
        function size() {
            const d = Math.min(window.devicePixelRatio || 1, 2);
            cv.width = innerWidth * d; cv.height = innerHeight * d; ctx.setTransform(d, 0, 0, d, 0, 0);
        }
        function frame(now) {
            const dt = Math.min((now - last) / 1000, 0.05); last = now;
            ctx.clearRect(0, 0, innerWidth, innerHeight);
            parts = parts.filter((p) => (p.life -= dt) > 0 && p.y < innerHeight + 60);
            for (const p of parts) {
                if (p.delay > 0) { p.delay -= dt; p.life += dt; continue; }
                p.vy += p.g * dt; p.vx *= 1 - 0.9 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.a += p.spin * dt;
                ctx.save();
                ctx.globalAlpha = Math.min(1, p.life * 2);
                ctx.translate(p.x, p.y); ctx.rotate(p.a);
                if (p.emoji) { ctx.font = `${p.s}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p.emoji, 0, 0); }
                else { ctx.fillStyle = p.color; ctx.scale(1, Math.cos(p.a * 2.5)); ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); }
                ctx.restore();
            }
            if (parts.length) requestAnimationFrame(frame);
            else { running = false; ctx.clearRect(0, 0, innerWidth, innerHeight); }
        }
        function add(list) {
            if (calm.matches) return;
            parts = parts.concat(list).slice(-260);
            if (!running) { running = true; size(); last = performance.now(); requestAnimationFrame(frame); }
        }
        const R = Math.random, pick = (a) => a[Math.floor(R() * a.length)];
        addEventListener('resize', () => { if (running) size(); });
        return {
            clear() { parts = []; },
            // Gerbe depuis un élément
            burst(el, { emojis, colors, n = 16, power = 420 }) {
                const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
                add(Array.from({ length: n }, () => {
                    const a = R() * Math.PI * 2, v = power * (0.4 + R() * 0.8);
                    return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 180, g: 820, a: R() * 6, spin: (R() - 0.5) * 9, life: 1.1 + R() * 0.5, s: emojis ? 18 + R() * 16 : 8 + R() * 8, emoji: emojis && pick(emojis), color: colors && pick(colors) };
                }));
            },
            // Pluie sur tout l'écran
            rain({ emojis, colors, n = 130, spread = 1.6 }) {
                add(Array.from({ length: n }, () => ({
                    x: R() * innerWidth, y: -30, vx: (R() - 0.5) * 160, vy: 80 + R() * 200, g: 210, a: R() * 6, spin: (R() - 0.5) * 8, life: 4.5, delay: R() * spread,
                    s: emojis ? 24 + R() * 16 : 9 + R() * 8, emoji: emojis && pick(emojis), color: colors && pick(colors)
                })));
            }
        };
    })();
    const CONFETTI = ['#6366f1', '#a855f7', '#ec4899', '#34d399', '#facc15', '#38bdf8'];

    // ---------- État ----------
    let seq = 0;
    const setup = { players: [], selected: new Set(), mw: false, custom: [] };
    let themes = [], themesState = 'loading';
    let game = null;                       // { cards, first, mix, pair, idx, phase, suspects, stage, mwWin, apero }
    const usedPairs = new Set();           // évite de retomber sur le même mot dans la soirée
    let lastPair = null;

    const saveSetup = () => write(localStorage, LS_SETUP, {
        players: setup.players.map((p) => p.name), mw: setup.mw,
        // Tant que les thèmes ne sont pas chargés, on garde le choix précédent
        themes: themesState === 'ok' ? themes.filter((t) => setup.selected.has(t.id)).map((t) => t.slug) : (read(localStorage, LS_SETUP) || {}).themes
    });
    const saveGame = () => write(sessionStorage, SS_GAME, game && { game, custom: setup.custom, used: [...usedPairs], last: lastPair });

    // ---------- Navigation entre les écrans ----------
    const STEP = { setup: 0, deal: 1, ready: 1, play: 2, vote: 3, results: 3 };
    function show(phase) {
        for (const s of $$('main > section')) s.hidden = s.id !== `s-${phase}`;
        document.body.classList.toggle('uc-ingame', phase !== 'setup');
        $$('#uc-steps li').forEach((li, i) => {
            li.className = i < STEP[phase] ? 'done' : i === STEP[phase] ? 'now' : '';
            i === STEP[phase] ? li.setAttribute('aria-current', 'step') : li.removeAttribute('aria-current');
        });
        fx.clear();
        scrollTo(0, 0);
        const title = $(`#s-${phase} h1`);
        if (phase !== 'setup' && title) title.focus({ preventScroll: true });
        if (game) { game.phase = phase; saveGame(); }
    }
    function ambience(colors) {
        document.body.style.setProperty('--amb1', colors[0]);
        document.body.style.setProperty('--amb2', colors[1]);
    }
    function themeAmbience() {
        const cats = themes.filter((t) => setup.selected.has(t.id)).map(catOf);
        if (!cats.length) ambience(['#6366f1', '#ec4899']);
        else ambience([cats[cats.length - 1].amb[0], cats.length > 1 ? cats[0].amb[0] : cats[0].amb[1]]);
    }

    // =====================================================
    //  1. PRÉPARATION
    // =====================================================
    // ---------- Joueurs ----------
    function nameError(name, exceptId) {
        if (!name) return 'Entrez un prénom.';
        if (setup.players.some((p) => p.id !== exceptId && fold(p.name) === fold(name))) return `« ${name} » est déjà dans la partie.`;
        return '';
    }
    function shake(el) { el.classList.remove('uc-shake'); void el.offsetWidth; el.classList.add('uc-shake'); }

    function addPlayer(raw) {
        const name = clean(raw).slice(0, 20);
        const err = setup.players.length >= MAX_PLAYERS ? `${MAX_PLAYERS} joueurs maximum.` : nameError(name);
        if (err) return err;
        const p = { id: ++seq, name, hue: (setup.players.length * 47 + 235) % 360 };
        // Évite deux couleurs identiques après une suppression
        while (setup.players.some((o) => o.hue === p.hue)) p.hue = (p.hue + 47) % 360;
        setup.players.push(p);
        $('#player-list').append(playerPill(p));
        return '';
    }

    function playerPill(p) {
        const pill = h('div', { class: 'uc-player' });
        const draw = () => pill.replaceChildren(
            avatar(p),
            h('button', { type: 'button', class: 'name', title: 'Modifier le prénom', 'aria-label': `Modifier ${p.name}`, onclick: edit }, p.name),
            h('button', { type: 'button', class: 'uc-x', 'aria-label': `Retirer ${p.name}`, onclick: remove }, '✕')
        );
        function edit() {
            const input = h('input', { type: 'text', maxlength: 20, value: p.name, 'aria-label': `Nouveau prénom de ${p.name}`, enterkeyhint: 'done' });
            let closed = false;
            const finish = (keep) => {
                if (closed) return;
                const name = clean(input.value), err = keep ? nameError(name, p.id) : '';
                $('#player-err').textContent = err;
                if (err) {
                    shake(pill);
                    // Prénom refusé : on laisse corriger, sauf si la personne est partie ailleurs
                    if (document.activeElement === input) return;
                }
                closed = true;
                if (keep && !err) p.name = name;
                draw(); refreshSetup();
            };
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') { e.preventDefault(); finish(true); }
                if (e.key === 'Escape') finish(false);
            });
            input.addEventListener('blur', () => finish(true));
            pill.replaceChildren(avatar(p), input);
            input.focus(); input.select();
        }
        function remove() {
            setup.players = setup.players.filter((o) => o !== p);
            pill.classList.add('out');
            wait(200).then(() => pill.remove());
            $('#player-err').textContent = '';
            refreshSetup();
        }
        draw();
        return pill;
    }

    // ---------- Thèmes ----------
    async function fetchThemes() {
        if (!window.supabase || !CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY) throw new Error('Supabase indisponible');
        const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
        const t = await sb.from('themes').select('id,name,slug,description,category').order('id');
        if (t.error) throw t.error;
        // Supabase limite le nombre de lignes par réponse : on lit page par page
        const rows = [];
        for (let total = 1; rows.length < total;) {
            const r = await sb.from('word_pairs').select('id,theme_id,word_1,word_2', { count: 'exact' }).order('id').range(rows.length, rows.length + 999);
            if (r.error) throw r.error;
            if (!r.data.length) break;
            rows.push(...r.data); total = r.count ?? 0;
        }
        const byId = new Map(t.data.map((x) => [x.id, { ...x, pairs: [] }]));
        for (const r of rows) byId.get(r.theme_id)?.pairs.push({ a: r.word_1, b: r.word_2 });
        const order = Object.keys(CATS), rank = (x) => (order.indexOf(x.category) + order.length + 1) % (order.length + 1);
        return [...byId.values()].sort((x, y) => rank(x) - rank(y) || x.id - y.id);
    }

    async function loadThemes() {
        themesState = 'loading';
        $('#theme-error').hidden = true;
        $('#theme-list').replaceChildren(...Array.from({ length: 4 }, () => h('div', { class: 'uc-skel' })));
        refreshSetup();
        try {
            const list = await fetchThemes();
            if (!list.length) throw new Error('Aucun thème actif');
            const saved = (read(localStorage, LS_SETUP) || {}).themes;
            themes = list; themesState = 'ok';
            const wanted = Array.isArray(saved) ? saved : ['normal'];
            setup.selected = new Set(list.filter((t) => wanted.includes(t.slug) && t.pairs.length).map((t) => t.id));
            $('#theme-list').replaceChildren(...list.map(themeCard));
        } catch (e) {
            console.error('Undercover : chargement des thèmes impossible', e);
            themes = []; themesState = 'error'; setup.selected.clear();
            $('#theme-list').replaceChildren();
            $('#theme-error').hidden = false;
        }
        refreshDisclaimers(); refreshSetup();
        if (!game) themeAmbience();
    }

    function themeCard(t, i) {
        const cat = catOf(t), key = CATS[t.category] ? t.category : 'normal';
        const flames = key === 'apero' && h('span', { class: 'uc-flames uc-gone-if-calm', 'aria-hidden': 'true' },
            ...[[0, 12], [30, 0], [68, 0], [100, 22], [100, 70], [0, 62], [50, 100]].map(([x, y], k) => h('i', { style: `--x:${x}%;--y:${y}%;--w:${k * -0.23}s` }, '🔥')));
        const el = h('button', {
            type: 'button', class: `uc-theme cat-${key}`, style: `--delay:${i * 70}ms`, 'aria-pressed': String(setup.selected.has(t.id)), disabled: !t.pairs.length, 'data-slug': t.slug,
            onclick() {
                const on = !setup.selected.has(t.id);
                on ? setup.selected.add(t.id) : setup.selected.delete(t.id);
                el.setAttribute('aria-pressed', String(on));
                if (on) fx.burst(el, { emojis: cat.burst, n: key === 'apero' || key === 'gueuse' ? 26 : 14 });
                refreshDisclaimers(); refreshSetup(); themeAmbience();
            }
        },
        h('span', { class: 'bg' }), flames,
        h('span', { class: 'ico', 'aria-hidden': 'true' }, cat.ico),
        h('span', { class: 'ok', 'aria-hidden': 'true' }, '✓'),
        h('span', { class: 't' }, t.name),
        t.description && h('span', { class: 'd' }, t.description),
        h('span', { class: 'n' }, t.pairs.length ? plural(t.pairs.length, 'paire') : 'Bientôt disponible'));
        return el;
    }

    // Un avertissement par catégorie sélectionnée ; seuls les changements sont animés
    function refreshDisclaimers() {
        const box = $('#disclaimers');
        const wanted = new Set(themes.filter((t) => setup.selected.has(t.id) && catOf(t).disc).map((t) => t.category));
        for (const el of [...box.children]) {
            if (el.classList.contains('out')) continue;
            if (wanted.has(el.dataset.cat)) wanted.delete(el.dataset.cat);
            else { el.classList.add('out'); wait(260).then(() => el.remove()); }
        }
        for (const key of wanted) {
            const c = CATS[key];
            box.append(h('div', { class: 'uc-disc', 'data-cat': key, style: `--c1:${c.rgb}` }, h('div', {}, h('p', {}, h('span', { 'aria-hidden': 'true' }, c.discIco), h('span', {}, c.disc)))));
        }
    }

    // ---------- Mots personnalisés ----------
    function addCustom(pairs) {
        const have = new Set(setup.custom.map((p) => pairKey(p.a, p.b)));
        const fresh = pairs.filter((p) => !have.has(pairKey(p.a, p.b)));
        setup.custom.push(...fresh.map((p) => ({ a: p.a, b: p.b })));
        renderCustom(); refreshSetup();
        return fresh.length;
    }
    const pairText = (p) => h('span', { class: 'min-w-0' }, h('b', {}, p.a), ' / ', h('em', {}, p.b));
    function renderCustom() {
        $('#custom-box').hidden = !setup.custom.length;
        $('#custom-count').textContent = plural(setup.custom.length, 'paire') + ' à vous';
        $('#custom-list').replaceChildren(...setup.custom.map((p) => h('div', { class: 'uc-pair' }, pairText(p),
            h('button', { type: 'button', class: 'uc-x', 'aria-label': `Retirer ${p.a} / ${p.b}`, onclick() { setup.custom = setup.custom.filter((o) => o !== p); renderCustom(); refreshSetup(); } }, '✕'))));
    }

    // UTF-8, ou à défaut l'encodage des anciens Bloc-notes Windows
    function decode(buffer) {
        const b = new Uint8Array(buffer);
        if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b);
        try { return new TextDecoder('utf-8', { fatal: true }).decode(b); }
        catch { return new TextDecoder('windows-1252').decode(b); }
    }

    async function importFile(file) {
        if (file.size > 500000) { toast('Ce fichier est trop lourd (500 Ko maximum).', 'warn'); return; }
        let r;
        try { r = parsePairs(decode(await file.arrayBuffer())); }
        catch { toast('Impossible de lire ce fichier.', 'warn'); return; }
        const warn = [];
        if (r.orphan != null) warn.push(`Nombre de mots impair (${r.words}) : « ${r.orphan} » n'a pas de partenaire et sera ignoré. S'il manque une ligne au milieu du fichier, les paires suivantes sont décalées : vérifiez la liste.`);
        if (r.identical.length) warn.push(`${plural(r.identical.length, 'paire')} avec deux fois le même mot, ignorée${r.identical.length > 1 ? 's' : ''} : ${r.identical.slice(0, 5).join(', ')}.`);
        if (r.duplicates.length) warn.push(`${plural(r.duplicates.length, 'doublon')} ignoré${r.duplicates.length > 1 ? 's' : ''} : ${r.duplicates.slice(0, 5).join(', ')}.`);
        if (!r.pairs.length) warn.push('Aucune paire utilisable. Il faut un mot par ligne, deux lignes par paire.');
        $('#imp-title').textContent = r.pairs.length ? `${plural(r.pairs.length, 'paire')} trouvée${r.pairs.length > 1 ? 's' : ''}` : 'Rien à importer';
        $('#imp-warn').replaceChildren(...warn.map((w) => h('p', { class: 'text-sm text-amber-200 bg-amber-500/10 border border-amber-500/40 rounded-xl px-3 py-2' }, '⚠️ ' + w)));
        $('#imp-list').replaceChildren(...r.pairs.map((p, i) => h('div', { class: 'uc-pair', style: 'padding-right:12px;animation:none' }, pairText(p), h('span', { class: 'text-xs text-gray-500' }, String(i + 1)))));
        $('#imp-ok').hidden = !r.pairs.length;
        $('#imp-ok').textContent = `Ajouter ${plural(r.pairs.length, 'paire')}`;
        if (await openDialog($('#dlg-import')) && r.pairs.length) {
            const n = addCustom(r.pairs);
            toast(n ? `${plural(n, 'paire')} ajoutée${n > 1 ? 's' : ''} !` : 'Ces paires étaient déjà dans votre liste.', n ? 'success' : 'info');
        }
    }

    // ---------- Réserve de mots & récapitulatif ----------
    // Réunit thèmes et mots perso ; une paire présente dans deux thèmes ne compte qu'une fois
    function pool() {
        const m = new Map();
        const lists = themes.filter((t) => setup.selected.has(t.id)).map((t) => t.pairs).concat([setup.custom]);
        for (const list of lists) for (const p of list) { const k = pairKey(p.a, p.b); if (!m.has(k)) m.set(k, p); }
        return m;
    }
    const mwActive = () => setup.mw && setup.players.length >= MW_MIN;
    const mixText = (m) => [plural(m.civil, 'civil'), `${m.under} undercover`, m.white && '1 Mister White'].filter(Boolean).join(' · ');

    function blocker(words) {
        const missing = MIN_PLAYERS - setup.players.length;
        if (missing > 0) return `Ajoutez encore ${plural(missing, 'joueur')} pour pouvoir lancer.`;
        if (!words) return themesState === 'loading' ? 'Chargement des mots…' : 'Choisissez au moins un thème ou ajoutez vos propres mots.';
        return '';
    }

    function refreshSetup() {
        const n = setup.players.length, words = pool().size, ok = n >= MW_MIN;
        $('#player-count').textContent = n ? plural(n, 'joueur') : '';
        $('#player-help').textContent = n < MIN_PLAYERS ? `Il faut au moins ${MIN_PLAYERS} joueurs.` : 'Touchez un prénom pour le modifier.';

        const mw = $('#mw-toggle');
        mw.disabled = !ok;
        mw.setAttribute('aria-checked', String(mwActive()));
        $('#mw-text').textContent = ok
            ? (setup.mw ? "Il est dans la partie : un joueur n'aura aucun mot." : "Un joueur sans aucun mot, qui devra tout deviner. Touchez pour l'inviter.")
            : `Disponible à partir de ${MW_MIN} joueurs, pour garder une partie équilibrée${n ? ` (encore ${MW_MIN - n})` : ''}.`;

        const chosen = themes.filter((t) => setup.selected.has(t.id));
        const row = (label, value, wide) => h('div', { class: wide ? 'col-span-2' : '' }, h('dt', { class: 'text-xs text-gray-500' }, label), h('dd', { class: 'font-bold text-gray-100 break-words' }, value));
        $('#recap').replaceChildren(
            row('Joueurs', String(n)),
            row('Mister White', mwActive() ? 'Oui 🎩' : 'Non'),
            row('Paires de mots disponibles', String(words)),
            row('Dont paires personnalisées', String(setup.custom.length)),
            row('Participants', setup.players.map((p) => p.name).join(', ') || 'Personne pour le moment', true),
            row('Thèmes', chosen.map((t) => `${catOf(t).ico} ${t.name}`).join('  ') || (setup.custom.length ? 'Vos mots uniquement' : 'Aucun'), true),
            n >= MIN_PLAYERS && row('Répartition', mixText(splitRoles(n, mwActive())), true) || ''
        );
        const why = blocker(words), go = $('#btn-launch');
        $('#launch-why').textContent = why;
        go.disabled = !!why;
        go.classList.toggle('btn-ready', !why);
        saveSetup();
    }

    // =====================================================
    //  2. DISTRIBUTION
    // =====================================================
    // Une seule paire, tirée parmi toutes celles des thèmes choisis
    function drawPair() {
        const all = pool();
        let keys = [...all.keys()].filter((k) => !usedPairs.has(k));
        if (!keys.length) {
            // Tout a été joué : on repart de zéro, sans reprendre le dernier mot
            for (const k of all.keys()) usedPairs.delete(k);
            keys = [...all.keys()].filter((k) => all.size === 1 || k !== lastPair);
        }
        lastPair = keys[rnd(keys.length)];
        usedPairs.add(lastPair);
        return all.get(lastPair);
    }

    let launching = false;
    async function launch(ev) {
        const why = blocker(pool().size);
        if (launching || why) { if (why) toast(why, 'warn'); return; }
        launching = true;
        const pair = drawPair();
        game = {
            ...dealRoles(setup.players, mwActive(), pair), pair: { a: pair.a, b: pair.b },
            idx: 0, phase: 'deal', suspects: [], stage: 'flip', mwWin: false,
            apero: themes.some((t) => setup.selected.has(t.id) && t.category === 'apero')
        };
        const wipe = $('#uc-wipe'), r = ev.currentTarget.getBoundingClientRect();
        wipe.style.setProperty('--ox', `${r.left + r.width / 2}px`);
        wipe.style.setProperty('--oy', `${r.top + r.height / 2}px`);
        wipe.className = ''; wipe.hidden = false;
        void wipe.offsetWidth;
        wipe.classList.add('in');
        await wait(700);
        resFlow++; clearResults();
        startDeal(true);
        await wait(700);
        wipe.classList.add('bye');
        nextCard();
        await wait(350);
        wipe.hidden = true; launching = false;
    }

    const card = $('#deal-card'), rear = $('#deal-rear'), action = $('#deal-action');
    let dealState = 'busy';      // busy | closed | open
    let flow = 0;                // invalide les animations en attente si on quitte l'étape

    function setAction(state, text) { dealState = state; action.disabled = state === 'busy'; if (text) action.textContent = text; }

    // Efface toute trace du mot, immédiatement
    function wipeCard() { rear.replaceChildren(); rear.className = 'uc-face rear'; }

    function startDeal(silent) {
        ambience(['#6366f1', '#a855f7']);
        wipeCard(); card.className = 'uc-card';
        card.style.visibility = 'hidden';
        $('#deal-name').textContent = '';
        setAction('busy', 'Découvrir ma carte');
        show('deal');
        if (!silent) nextCard();
    }

    // Présente la carte FERMÉE du joueur courant
    async function nextCard() {
        const my = ++flow, p = game.cards[game.idx], n = game.cards.length;
        wipeCard();
        setAction('busy', 'Découvrir ma carte');
        const name = $('#deal-name');
        name.textContent = p.name;
        name.classList.remove('pop'); void name.offsetWidth; name.classList.add('pop');
        $('#deal-kicker').textContent = game.idx ? 'Passez le téléphone à' : 'On commence par';
        $('#deal-progress').textContent = `${game.idx + 1}/${n} joueurs`;
        $('#deal-dots').replaceChildren(...game.cards.map((_, i) => h('i', { class: i < game.idx ? 'seen' : i === game.idx ? 'now' : '' })));
        $('#deal-deck').replaceChildren(...Array.from({ length: Math.min(3, n - game.idx - 1) }, (_, i) => h('i', { class: 'uc-back-art', style: `--i:${i + 1}` })));
        $('#deal-prev').disabled = game.idx === 0;
        card.style.visibility = '';
        card.className = 'uc-card deal-in';
        saveGame();
        // Petit délai : un double appui du joueur précédent ne doit pas ouvrir cette carte
        await wait(750);
        if (my !== flow) return;
        card.className = 'uc-card idle';
        setAction('closed');
    }

    async function openCard() {
        if (dealState !== 'closed') return;
        const my = ++flow, p = game.cards[game.idx], role = ROLES[p.role];
        setAction('busy');
        rear.className = `uc-face rear role-${p.role}`;
        rear.replaceChildren(
            h('span', { class: 'ico', 'aria-hidden': 'true' }, role.ico),
            h('span', { class: 'role' }, role.name),
            h('span', { class: `word${(p.word || '').length > 22 ? ' long' : ''}` }, p.word || 'Aucun mot'),
            h('span', { class: 'tip' }, role.tip)
        );
        card.className = 'uc-card is-open';
        await wait(800);
        if (my !== flow) return;
        setAction('open', "J'ai vu ma carte");
    }

    async function seenCard() {
        if (dealState !== 'open') return;
        const my = ++flow;
        setAction('busy');
        card.className = 'uc-card';            // la carte se referme…
        await wait(330);
        wipeCard();                             // …le mot est détruit dès qu'elle est de dos
        await wait(330);
        if (my !== flow) return;
        card.classList.add('deal-out');
        await wait(360);
        if (my !== flow) return;
        card.style.visibility = 'hidden';
        if (++game.idx < game.cards.length) nextCard();
        else { game.idx = game.cards.length - 1; showReady(); }
    }

    // Écran verrouillé ou changement d'application : la carte ouverte se referme
    function coverIfOpen() {
        if (!game || game.phase !== 'deal' || !rear.childElementCount) return;
        flow++;
        wipeCard();
        card.className = 'uc-card idle';
        setAction('closed', 'Découvrir ma carte');
    }

    async function previousCard() {
        if (!game.idx || dealState === 'busy') return;
        coverIfOpen();
        const prev = game.cards[game.idx - 1].name;
        if (await ask(`Revenir à ${prev} ?`, `${prev} pourra revoir sa carte. Rendez-lui le téléphone avant de continuer : personne d'autre ne doit regarder.`, `Revenir à ${prev}`)) {
            game.idx--;
            nextCard();
        }
    }

    async function quit() {
        coverIfOpen();
        if (await ask('Abandonner la partie ?', 'Les rôles distribués seront perdus. Vos joueurs et vos réglages sont conservés.', 'Abandonner', true)) backToSetup();
    }
    function backToSetup() {
        flow++; resFlow++;
        game = null; saveGame(); wipeCard(); clearResults();
        show('setup'); refreshSetup(); themeAmbience();
    }

    function showReady() {
        const n = game.cards.length;
        $('#ready-ring').replaceChildren(h('span', { class: 'mid' }, '🤫'), ...game.cards.map((p, i) => {
            const a = (i / n) * Math.PI * 2 - Math.PI / 2;
            return avatar(p, `--cx:${Math.cos(a).toFixed(3)};--cy:${Math.sin(a).toFixed(3)};--delay:${i * 70}ms`);
        }));
        show('ready');
        fx.burst($('#ready-ring'), { colors: CONFETTI, n: 40, power: 560 });
    }

    function showPlay() {
        const c = game.cards, order = c.map((_, i) => c[(game.first + i) % c.length]);
        $('#play-first').textContent = order[0].name;
        $('#play-mix').textContent = mixText(game.mix);
        $('#play-order').replaceChildren(...order.map((p, i) => h('li', { style: `--delay:${i * 50}ms` }, avatar(p), h('span', { class: 'truncate' }, p.name))));
        show('play');
    }

    // =====================================================
    //  3. RÉVÉLATION
    // =====================================================
    function showVote() {
        ambience(['#f43f5e', '#6366f1']);
        const total = game.mix.under + game.mix.white;
        const update = () => {
            const n = game.suspects.length, b = $('#btn-reveal');
            b.disabled = !n;
            b.textContent = n ? `Révéler les rôles (${plural(n, 'suspect')})` : 'Touchez au moins un suspect';
        };
        $('#vote-hint').textContent = `${total > 1 ? `Il y a ${total} imposteurs` : 'Il y a 1 imposteur'} à trouver (${game.mix.under} undercover${game.mix.white ? ' et 1 Mister White' : ''}). Pour gagner, les civils doivent tous les désigner sans accuser d'innocent.`;
        $('#vote-grid').replaceChildren(...game.cards.map((p, i) => {
            const el = h('button', {
                type: 'button', class: 'uc-suspect', style: `--delay:${i * 45}ms`, 'aria-pressed': String(game.suspects.includes(i)),
                onclick() {
                    const on = !game.suspects.includes(i);
                    game.suspects = on ? [...game.suspects, i] : game.suspects.filter((x) => x !== i);
                    el.setAttribute('aria-pressed', String(on));
                    saveGame(); update();
                }
            }, avatar(p), h('span', { class: 'nm' }, p.name), h('span', { class: 'stamp', 'aria-hidden': 'true' }, 'SUSPECT'));
            return el;
        }));
        update();
        show('vote');
    }

    let resFlow = 0;
    function clearResults() { for (const id of ['#res-top', '#res-grid', '#res-summary']) $(id).replaceChildren(); }

    function outcome(g) {
        const all = g.cards.map((p, i) => ({ ...p, imp: p.role !== 'civil', sus: g.suspects.includes(i) }));
        const pick = (imp, sus) => all.filter((p) => p.imp === imp && p.sus === sus);
        const found = pick(true, true), missed = pick(true, false), wrong = pick(false, true), calmOnes = pick(false, false);
        const winner = g.mwWin ? 'white' : (!missed.length && !wrong.length) ? 'civil' : 'imp';
        const wins = (p) => winner === 'white' ? p.role === 'white' : winner === 'civil' ? !p.imp : p.imp;
        return { found, missed, wrong, calmOnes, winner, winners: all.filter(wins), losers: all.filter((p) => !wins(p)) };
    }

    const wordsShown = () => !game.mix.white || game.stage === 'check' || game.stage === 'done';

    function resultCard(p, i, open) {
        const imp = p.role !== 'civil', sus = game.suspects.includes(i);
        const [cls, text] = imp ? (sus ? ['good', '✓ Démasqué'] : ['miss', '✕ Passé inaperçu']) : (sus ? ['wrong', '⚠ Accusé à tort'] : ['calm', 'Innocent']);
        // Le dos reste vide jusqu'au retournement
        const back = h('div', { class: 'b' });
        const el = h('div', { class: 'uc-res' }, h('div', {}, h('div', { class: 'f uc-back-art' }, h('span', { style: 'font-size:34px', 'aria-hidden': 'true' }, sus ? '🎯' : '❔'), p.name), back));
        el.reveal = () => {
            back.className = `b role-${p.role}`;
            back.replaceChildren(
                h('span', { class: 'ico', style: 'font-size:34px;line-height:1.1', 'aria-hidden': 'true' }, ROLES[p.role].ico),
                h('span', { class: 'nm' }, p.name), h('span', { class: 'role' }, ROLES[p.role].name),
                h('span', { class: 'word' }, p.role === 'white' ? 'Aucun mot' : wordsShown() ? p.word : '•••••'),
                h('span', { class: `uc-tag ${cls}` }, text)
            );
            el.classList.add('is-open');
        };
        if (open) el.reveal();
        return el;
    }

    async function showResults(restored) {
        const my = ++resFlow;
        ambience(['#a855f7', '#6366f1']);
        clearResults();
        $('#res-summary').hidden = $('#res-actions').hidden = true;
        const skip = restored && game.stage !== 'flip';
        const els = game.cards.map((p, i) => resultCard(p, i, skip));
        $('#res-grid').replaceChildren(...els);
        show('results');
        if (!skip) {
            await wait(600);
            // Les innocents d'abord, les imposteurs pour la fin
            const order = game.cards.map((p, i) => [p.role === 'civil' ? 0 : p.role === 'under' ? 1 : 2, i]).sort((a, b) => a[0] - b[0]);
            for (const [rank, i] of order) {
                if (my !== resFlow) return;
                els[i].reveal();
                if (rank) fx.burst(els[i], { emojis: [ROLES[game.cards[i].role].ico], n: 8, power: 300 });
                await wait(rank ? 750 : 330);
            }
            if (my !== resFlow) return;
            game.stage = game.mix.white ? 'guess' : 'done';
            saveGame();
        }
        renderStage(!restored);
    }

    function renderStage(animate) {
        const top = $('#res-top'), white = game.cards.find((p) => p.role === 'white');
        const go = (stage, mwWin) => () => {
            game.stage = stage; if (mwWin != null) game.mwWin = mwWin;
            saveGame();
            $('#res-grid').replaceChildren(...game.cards.map((p, i) => resultCard(p, i, true)));
            renderStage(true);
        };
        if (game.stage === 'guess') {
            top.replaceChildren(h('div', { class: 'uc-verdict white' }, h('span', { class: 'e', 'aria-hidden': 'true' }, '🎩'),
                h('h2', { class: 'text-2xl font-extrabold text-white mt-2' }, `Dernière chance, ${white.name} !`),
                h('p', { class: 'text-sm text-gray-300 mt-2' }, 'Quel était le mot des civils ? Annoncez-le à voix haute avant de toucher le bouton.'),
                h('button', { type: 'button', class: 'uc-btn main big mt-5', onclick: go('check') }, 'Révéler le mot des civils')));
        } else if (game.stage === 'check') {
            top.replaceChildren(h('div', { class: 'uc-verdict white' },
                h('p', { class: 'text-sm text-gray-300' }, 'Le mot des civils était'),
                h('p', { class: 'text-3xl font-extrabold text-white mt-1 break-words' }, game.pair.a),
                h('p', { class: 'font-bold text-gray-100 mt-4' }, `${white.name} l'avait-il deviné ?`),
                h('div', { class: 'flex justify-center gap-3 mt-3' },
                    h('button', { type: 'button', class: 'uc-btn main', onclick: go('done', true) }, 'Oui, bien joué'),
                    h('button', { type: 'button', class: 'uc-btn', onclick: go('done', false) }, 'Non, raté'))));
        } else renderVerdict(animate);
        if (animate) top.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
    }

    function renderVerdict(animate) {
        const o = outcome(game), names = (l) => new Intl.ListFormat('fr').format(l.map((p) => p.name));
        const v = {
            civil: ['🎉', 'Victoire des civils !', 'Tous les imposteurs sont démasqués, sans une seule erreur.'],
            imp: ['🕵️', 'Victoire des imposteurs !', o.missed.length ? `${names(o.missed)} ${o.missed.length > 1 ? 'ont' : 'a'} berné tout le monde.` : `Tous démasqués, mais ${names(o.wrong)} ${o.wrong.length > 1 ? 'ont été accusés' : 'a été accusé'} à tort.`],
            white: ['🎩', 'Mister White rafle la mise !', 'Sans aucun mot, et il a deviné celui des civils.']
        }[o.winner];
        $('#res-top').replaceChildren(h('div', { class: `uc-verdict ${o.winner}` }, h('span', { class: 'e', 'aria-hidden': 'true' }, v[0]),
            h('h2', { class: 'text-3xl font-extrabold text-white mt-2' }, v[1]),
            h('p', { class: 'text-sm text-gray-200 mt-2' }, v[2]),
            h('p', { class: 'text-sm font-bold text-white mt-4' }, `🏆 ${names(o.winners)}`),
            h('p', { class: 'text-sm text-gray-400 mt-1' }, `Perdu : ${names(o.losers)}`),
            game.apero && h('p', { class: 'text-sm font-bold text-orange-200 bg-red-600/25 border border-orange-500/50 rounded-xl px-3 py-2 mt-4' }, `🍻 Un verre pour ${names(o.losers)}, avec ou sans alcool !`)));

        const line = (cls, title, list, none) => h('div', { class: 'flex flex-wrap items-center gap-2 py-2 border-b border-darkborder last:border-0' }, h('span', { class: `uc-tag ${cls}`, style: 'margin:0' }, title), h('span', { class: 'text-sm text-gray-200' }, names(list) || none));
        $('#res-summary').replaceChildren(
            h('p', { class: 'text-center mb-3 text-gray-300 text-sm' }, 'Civils : ', h('b', { class: 'text-blue-300 text-base' }, game.pair.a), '  ·  Undercover : ', h('b', { class: 'text-rose-300 text-base' }, game.pair.b)),
            line('good', 'Bien identifiés', o.found, 'Personne'), line('miss', 'Non identifiés', o.missed, 'Personne, bravo !'), line('wrong', 'Accusés à tort', o.wrong, 'Personne'));
        $('#res-summary').hidden = $('#res-actions').hidden = false;
        if (!animate) return;
        if (o.winner === 'civil') { ambience(['#34d399', '#6366f1']); fx.rain({ colors: CONFETTI }); fx.rain({ emojis: ['🎉', '🥳'], n: 14 }); }
        else if (o.winner === 'white') { ambience(['#e2e8f0', '#6366f1']); fx.rain({ emojis: ['🎩', '❔', '🤍'], n: 40 }); }
        else { ambience(['#f43f5e', '#7f1d1d']); fx.rain({ emojis: ['🕵️', '🃏', '😈'], n: 36 }); shakeScreen(); }
    }
    function shakeScreen() { const g = $('#res-grid'); g.classList.add('uc-quake'); setTimeout(() => g.classList.remove('uc-quake'), 1100); }

    // ---------- Reprise après un rechargement (onglet déchargé pendant le débat, par ex.) ----------
    function restore() {
        const s = read(sessionStorage, SS_GAME);
        if (!s || !s.game || !Array.isArray(s.game.cards) || !(s.game.phase in STEP) || s.game.phase === 'setup') return false;
        game = s.game;
        setup.custom = Array.isArray(s.custom) ? s.custom : [];
        if (Array.isArray(s.used)) s.used.forEach((k) => usedPairs.add(k));
        lastPair = s.last || null;
        renderCustom();
        ({ deal: () => startDeal(), ready: showReady, play: showPlay, vote: showVote, results: () => showResults(true) })[game.phase]();
        toast('Partie en cours reprise.');
        return true;
    }

    // ---------- Événements ----------
    $('#player-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = $('#player-input'), err = addPlayer(input.value);
        $('#player-err').textContent = err;
        if (err) shake(input);
        else { input.value = ''; refreshSetup(); }
        input.focus();
    });
    $('#player-input').addEventListener('input', () => { $('#player-err').textContent = ''; });
    $('#theme-retry').addEventListener('click', loadThemes);
    $('#pair-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const a = $('#pair-a'), b = $('#pair-b'), p = { a: clean(a.value), b: clean(b.value) };
        const err = !p.a || !p.b ? 'Il faut deux mots pour faire une paire.' : fold(p.a) === fold(p.b) ? 'Les deux mots doivent être différents.' : addCustom([p]) ? '' : 'Cette paire est déjà dans votre liste.';
        $('#pair-err').textContent = err;
        if (err) { shake(e.currentTarget); return; }
        a.value = b.value = ''; a.focus();
    });
    $('#btn-import').addEventListener('click', () => $('#file-input').click());
    $('#file-input').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) importFile(f).finally(() => { e.target.value = ''; }); });
    $('#custom-clear').addEventListener('click', () => { setup.custom = []; renderCustom(); refreshSetup(); });
    $('#mw-toggle').addEventListener('click', (e) => {
        setup.mw = !setup.mw; refreshSetup();
        if (setup.mw) fx.burst(e.currentTarget.querySelector('.uc-switch'), { emojis: ['🎩', '🤍', '❔'], n: 12, power: 300 });
    });
    $('#btn-launch').addEventListener('click', launch);
    $('#btn-replay').addEventListener('click', launch);

    action.addEventListener('click', () => (dealState === 'open' ? seenCard() : openCard()));
    card.addEventListener('click', openCard);
    $('#deal-prev').addEventListener('click', previousCard);
    $$('[data-quit]').forEach((b) => b.addEventListener('click', quit));
    $$('[data-rules]').forEach((b) => b.addEventListener('click', () => $('#dlg-rules').showModal()));
    document.addEventListener('visibilitychange', () => { if (document.hidden) coverIfOpen(); });
    addEventListener('pagehide', coverIfOpen);

    $('#btn-start').addEventListener('click', showPlay);
    $('#btn-vote').addEventListener('click', showVote);
    $('#vote-back').addEventListener('click', showPlay);
    $('#btn-reveal').addEventListener('click', () => { game.stage = 'flip'; showResults(); });
    $('#btn-new').addEventListener('click', backToSetup);
    $('#btn-home').addEventListener('click', () => { game = null; saveGame(); });

    // ---------- Démarrage ----------
    const saved = read(localStorage, LS_SETUP);
    if (saved) {
        setup.mw = !!saved.mw;
        if (Array.isArray(saved.players)) saved.players.forEach((n) => addPlayer(n));
    }
    if (!restore()) show('setup');
    loadThemes();

    // Règles pures exposées pour les tests (aucun accès à la partie en cours)
    window.Undercover = { splitRoles, parsePairs, dealRoles };
})();
