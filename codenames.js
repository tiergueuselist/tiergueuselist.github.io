/* =========================================================
   CODENAMES — interface commune + mode local
   Règles : codenames-engine.js · Mode en ligne : codenames-online.js
   Thèmes et mots : Supabase (supabase-codenames.sql), avec repli sur les
   fichiers codenames-mots/*.txt si la base ne répond pas (mode local seul).
   ========================================================= */
(function () {
    'use strict';

    // ---------- Constantes ----------
    const E = window.CodenamesEngine;
    const CFG = window.BINGO_CONFIG || {};     // adresse + clé publique du projet, partagées avec les autres jeux
    const LS_SETUP = 'codenames_setup';        // joueurs et thèmes du mode local
    const SS_GAME = 'codenames_game';          // partie locale en cours (cet onglet seulement)
    const MAX_CUSTOM = 500, MAX_PLAYERS = 20, ME_LOCAL = 'local';
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

    const TEAM = {
        red: { name: 'Rouges', one: 'rouge', rgb: '239, 68, 68', colors: ['#ef4444', '#f87171', '#fecaca', '#f97316'], amb: ['#ef4444', '#7f1d1d'] },
        blue: { name: 'Bleus', one: 'bleue', rgb: '59, 130, 246', colors: ['#3b82f6', '#60a5fa', '#bfdbfe', '#22d3ee'], amb: ['#1e3a8a', '#3b82f6'] }
    };
    const ICON = { red: '◆', blue: '●', neutral: '▬', assassin: '☠' };
    const COLOR_NAME = { red: 'rouge', blue: 'bleue', neutral: 'neutre', assassin: 'assassin' };
    const ENDED = { pass: 'Tour passé', neutral: 'Carte neutre', opponent: 'Carte adverse', limit: 'Toutes les propositions utilisées', assassin: 'Assassin', win: 'Victoire' };

    // Un thème = un fichier de codenames-mots/ portant le même identifiant (slug).
    // Nom, description et avertissement de Supabase sont prioritaires ; ceux-ci servent au repli.
    const THEMES = {
        base: { name: 'Base', emoji: '🎲', rgb: '99, 102, 241', amb: ['#6366f1', '#38bdf8'], burst: ['🎲', '✨', '💡'], description: 'Les grands classiques, pour tout le monde', warning: '' },
        mythes: { name: 'Mythes et Légendes', emoji: '🐉', rgb: '20, 184, 166', amb: ['#14b8a6', '#eab308'], burst: ['⚡', '🐉', '🏛️', '🔱'], description: "Dieux, monstres et héros d'autrefois", warning: 'Ce thème contient des références mythologiques, des divinités, des créatures et des légendes issues de différentes civilisations. Certaines références peuvent être assez pointues !' },
        medieval: { name: 'Médiéval', emoji: '🏰', rgb: '180, 130, 70', amb: ['#a16207', '#64748b'], burst: ['⚔️', '🛡️', '👑', '🏰'], description: 'Châteaux, chevaliers et cachots', warning: "Préparez-vous à retrouver du vocabulaire, des personnages, des objets et des références liés à l'époque médiévale." },
        science: { name: 'Science-Fiction', emoji: '🚀', rgb: '139, 92, 246', amb: ['#7c3aed', '#06b6d4'], burst: ['🚀', '👾', '🪐', '🤖'], description: 'Galaxies, robots et futurs étranges', warning: 'Ce thème contient des références à la science-fiction, aux univers futuristes et à certaines notions parfois très spécifiques.' },
        cinema: { name: 'Cinéma', emoji: '🎬', rgb: '236, 72, 153', amb: ['#ec4899', '#facc15'], burst: ['🍿', '🎬', '⭐', '🎟️'], description: 'Silence, moteur, action !', warning: 'Films, plateaux de tournage, métiers et références cinématographiques sont au programme. Il faudra parfois avoir une bonne culture cinéma !' },
        gastronomie: { name: 'Gastronomie et Cuisine', emoji: '🍳', rgb: '132, 204, 22', amb: ['#65a30d', '#f59e0b'], burst: ['🍳', '🧀', '🥐', '🍓'], description: "De l'entrée au dessert", warning: 'Ce thème rassemble des plats, des ingrédients, des ustensiles et des techniques culinaires.' },
        enquete: { name: 'Enquête', emoji: '🔎', rgb: '148, 163, 184', amb: ['#475569', '#eab308'], burst: ['🔎', '👣', '🩸', '🗝️'], description: 'Indices, suspects et alibis', warning: 'Ce thème regroupe des termes, objets, situations et références liés aux enquêtes, aux mystères et aux investigations.' },
        voyage: { name: 'Voyage', emoji: '🧳', rgb: '14, 165, 233', amb: ['#0ea5e9', '#f59e0b'], burst: ['✈️', '🗺️', '🌴', '🧳'], description: 'Valises, cartes et horizons', warning: 'Transports, paysages, bagages et géographie : ce thème risque de faire appel à vos souvenirs de voyage !' },
        apero: { name: 'Apéro', emoji: '🍻', rgb: '239, 68, 68', amb: ['#ef4444', '#f97316'], burst: ['🔥', '🍻', '🔥', '🥂'], description: 'Verres, soirées et dérapages', warning: 'Un thème festif rempli de références liées aux soirées, aux boissons et aux moments entre amis ! Certains mots sont réservés aux adultes.' },
        gueuse: { name: 'Gueuse', emoji: '🐐', rgb: '168, 85, 247', amb: ['#a855f7', '#facc15'], burst: ['🐐', '👑', '🐐', '💜'], description: 'Nos potes, nos lieux et nos délires', warning: "Attention, ce thème contient des références et private jokes propres à notre groupe. Si vous n'avez pas les références, vous risquez de souffrir !" }
    };
    const COMBO_TEXT = "Attention : vous mélangez plusieurs univers ! Les associations entre les mots risquent d'être moins évidentes et la difficulté du jeu peut augmenter considérablement. Plus les thèmes sont différents, plus les indices risquent d'être difficiles à trouver !";
    const APERO_TEXT = "MODE APÉRO : À chaque fois qu'une équipe valide un mauvais mot (carte neutre ou carte adverse), chaque joueur de l'équipe concernée prend une gorgée de son verre ! Attention, l'assassin reste une défaite immédiate. À consommer avec modération : une boisson sans alcool fonctionne tout aussi bien !";

    // ---------- Utilitaires ----------
    const $ = (s, r = document) => r.querySelector(s);
    const $$ = (s, r = document) => [...r.querySelectorAll(s)];
    const plural = (n, word) => `${n} ${word.split(' ').map((w) => w + (n > 1 ? 's' : '')).join(' ')}`;
    const read = (store, k) => { try { return JSON.parse(store.getItem(k)); } catch { return null; } };
    const write = (store, k, v) => { try { v == null ? store.removeItem(k) : store.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } };
    const wait = (ms) => new Promise((r) => setTimeout(r, calm.matches ? Math.min(ms, 30) : ms));
    const names = (l) => new Intl.ListFormat('fr').format(l.map((p) => p.name));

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
        el.append(...kids.flat().filter((x) => x != null && x !== false));
        return el;
    }
    const hue = (name) => [...E.fold(name)].reduce((a, c) => (a * 31 + c.codePointAt(0)) % 360, 7);
    const avatar = (p) => h('span', { class: 'uc-ava', style: `--h:${hue(p.name)}`, 'aria-hidden': 'true' }, [...p.name][0].toLocaleUpperCase('fr'));
    function restart(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }
    const shake = (el) => restart(el, 'uc-shake');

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
            const onClose = () => { if (!dlg.open) done(dlg.returnValue === 'yes'); };
            dlg.abandon = () => done(false);
            dlg.addEventListener('close', onClose);
            dlg.returnValue = 'no';
            if (!dlg.open) dlg.showModal();
        });
    }
    function ask(title, text, ok, danger) {
        $('#dlg-title').textContent = title;
        $('#dlg-text').textContent = text;
        $('#dlg-ok').textContent = ok;
        $('#dlg-ok').className = `uc-btn ${danger ? 'danger' : 'main'}`;
        return openDialog($('#dlg-confirm'));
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
            burst(el, { emojis, colors, n = 16, power = 420 }) {
                const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
                add(Array.from({ length: n }, () => {
                    const a = R() * Math.PI * 2, v = power * (0.4 + R() * 0.8);
                    return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 180, g: 820, a: R() * 6, spin: (R() - 0.5) * 9, life: 1.1 + R() * 0.5, s: emojis ? 18 + R() * 16 : 8 + R() * 8, emoji: emojis && pick(emojis), color: colors && pick(colors) };
                }));
            },
            rain({ emojis, colors, n = 130, spread = 1.6 }) {
                add(Array.from({ length: n }, () => ({
                    x: R() * innerWidth, y: -30, vx: (R() - 0.5) * 160, vy: 80 + R() * 200, g: 210, a: R() * 6, spin: (R() - 0.5) * 8, life: 4.5, delay: R() * spread,
                    s: emojis ? 24 + R() * 16 : 9 + R() * 8, emoji: emojis && pick(emojis), color: colors && pick(colors)
                })));
            }
        };
    })();

    // ---------- Navigation entre les écrans ----------
    const STEP = { home: 0, setup: 1, join: 1, lobby: 1, play: 2, end: 3 };
    let phase = null;
    function show(next) {
        if (phase === next) return;
        phase = next;
        for (const s of $$('main > section')) s.hidden = s.id !== `s-${next}`;
        document.body.classList.toggle('uc-ingame', next === 'play');
        $$('#cn-steps li').forEach((li, i) => {
            li.className = i < STEP[next] ? 'done' : i === STEP[next] ? 'now' : '';
            i === STEP[next] ? li.setAttribute('aria-current', 'step') : li.removeAttribute('aria-current');
        });
        const slot = $(`#slot-${next === 'lobby' ? 'lobby' : 'local'}`);
        if ($('#config').parentNode !== slot) slot.append($('#config'));
        $$('dialog[open]').forEach((d) => d.close('no'));
        fx.clear();
        scrollTo(0, 0);
        const title = $(`#s-${next} h1`);
        if (title && next !== 'home') title.focus({ preventScroll: true });
        keepAwake(next === 'play');
    }
    function ambience(colors) {
        document.body.style.setProperty('--amb1', colors[0]);
        document.body.style.setProperty('--amb2', colors[1]);
    }
    // Empêche l'écran de s'éteindre pendant une partie (si le navigateur le permet)
    let lock = null;
    async function keepAwake(on) {
        try {
            if (on && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); }
            else if (!on && lock) await lock.release();
        } catch { /* refusé : sans conséquence */ }
    }

    // Rideau de cartes au lancement ; « work » s'exécute quand l'écran est couvert
    async function curtain(from, work) {
        const w = $('#uc-wipe'), r = from.getBoundingClientRect();
        w.style.setProperty('--ox', `${r.left + r.width / 2}px`);
        w.style.setProperty('--oy', `${r.top + r.height / 2}px`);
        w.className = ''; w.hidden = false;
        void w.offsetWidth;
        w.classList.add('in');
        await wait(700);
        try { await work(); await wait(600); }
        finally { w.classList.add('bye'); setTimeout(() => { w.hidden = true; }, 350); }
    }

    // Titre de l'accueil : neuf cartes qui se retournent
    $('#cn-title').append(...[...'CODENAMES'].map((c, i) => h('span', { class: `cn-letter ${['red', 'blue', 'neutral', 'red', 'assassin', 'blue', 'red', 'neutral', 'blue'][i]}`, style: `--i:${i}`, 'aria-hidden': 'true' }, h('i', {}, h('b', {}), h('b', {}, c)))));

    // =====================================================
    //  THÈMES ET MOTS PERSONNALISÉS (communs aux deux modes)
    // =====================================================
    const sb = window.supabase && CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY) : null;
    let themes = [], themesState = 'loading', fromFiles = false;
    const look = (slug) => THEMES[slug] || THEMES.base;
    const config = { selected: new Set(['base']), custom: [], editable: true, onChange: () => {} };

    async function themesFromSupabase() {
        if (!sb) throw new Error('Supabase indisponible');
        const t = await sb.from('codenames_themes').select('id,slug,name,emoji,description,warning').order('pos').order('id');
        if (t.error) throw t.error;
        if (!t.data.length) throw new Error('Aucun thème actif');
        // Supabase limite le nombre de lignes par réponse : on lit page par page
        const rows = [];
        for (let total = 1; rows.length < total;) {
            const r = await sb.from('codenames_words').select('id,theme_id,word', { count: 'exact' }).order('id').range(rows.length, rows.length + 999);
            if (r.error) throw r.error;
            if (!r.data.length) break;
            rows.push(...r.data); total = r.count ?? 0;
        }
        const byId = new Map(t.data.map((x) => [x.id, []]));
        for (const r of rows) byId.get(r.theme_id)?.push(r.word);
        return t.data.map((x) => ({ ...x, words: E.mergeWords([byId.get(x.id)]) }));
    }
    async function themesFromFiles() {
        return Promise.all(Object.entries(THEMES).map(async ([slug, x]) => {
            const r = await fetch(`codenames-mots/${slug}.txt`);
            if (!r.ok) throw new Error(`${slug}.txt introuvable`);
            return { slug, name: x.name, emoji: x.emoji, description: x.description, warning: x.warning, words: E.parseWords(await r.text()) };
        }));
    }
    async function loadThemes() {
        themesState = 'loading';
        $('#theme-error').hidden = true;
        $('#theme-list').replaceChildren(...Array.from({ length: 6 }, () => h('div', { class: 'uc-skel' })));
        refreshConfig();
        try {
            fromFiles = false;
            themes = await themesFromSupabase().catch((e) => {
                console.warn('Codenames : Supabase ne répond pas, mots lus dans codenames-mots/', e);
                fromFiles = true;
                return themesFromFiles();
            });
            themesState = 'ok';
        } catch (e) {
            console.error('Codenames : chargement des thèmes impossible', e);
            themes = []; themesState = 'error';
            $('#theme-error').hidden = false;
        }
        $('#theme-list').replaceChildren(...themes.map(themeCard));
        refreshConfig();
    }

    function themeCard(t, i) {
        const x = look(t.slug);
        const special = t.slug === 'apero' ? ' cat-apero' : t.slug === 'gueuse' ? ' cat-gueuse' : '';
        const flames = t.slug === 'apero' && h('span', { class: 'uc-flames uc-gone-if-calm', 'aria-hidden': 'true' },
            [[0, 12], [30, 0], [68, 0], [100, 22], [100, 70], [0, 62], [50, 100]].map(([a, b], k) => h('i', { style: `--x:${a}%;--y:${b}%;--w:${k * -0.23}s` }, '🔥')));
        const el = h('button', {
            type: 'button', class: `uc-theme th-${THEMES[t.slug] ? t.slug : 'base'}${special}`, style: `--delay:${i * 45}ms`, 'data-slug': t.slug,
            onclick() {
                if (!config.editable) return;
                const on = !config.selected.has(t.slug);
                on ? config.selected.add(t.slug) : config.selected.delete(t.slug);
                if (on) fx.burst(el, { emojis: x.burst, n: special ? 26 : 14 });
                refreshConfig(true);
            }
        },
        h('span', { class: 'bg' }), flames,
        h('span', { class: 'ico', 'aria-hidden': 'true' }, t.emoji || x.emoji),
        h('span', { class: 'ok', 'aria-hidden': 'true' }, '✓'),
        h('span', { class: 't' }, t.name),
        t.description && h('span', { class: 'd' }, t.description),
        h('span', { class: 'n' }, t.words.length ? plural(t.words.length, 'mot') : 'Bientôt disponible'));
        return el;
    }

    const chosenThemes = () => themes.filter((t) => config.selected.has(t.slug));
    const bank = () => E.mergeWords([...chosenThemes().map((t) => t.words), config.custom]);
    const isApero = () => config.selected.has('apero');

    // Encadrés qui se déplient ou se replient : seuls les changements sont animés
    function notices(box, list) {
        const wanted = new Map(list.map((n) => [n.key, n]));
        for (const el of [...box.children]) {
            if (el.classList.contains('out')) continue;
            if (wanted.has(el.dataset.key)) wanted.delete(el.dataset.key);
            else { el.classList.add('out'); wait(260).then(() => el.remove()); }
        }
        for (const n of wanted.values()) {
            box.append(h('div', { class: `uc-disc ${n.cls || ''}`, 'data-key': n.key, style: `--c1:${n.rgb}` },
                h('div', {}, h('p', {}, h('span', { 'aria-hidden': 'true' }, n.ico), h('span', {}, n.name && h('b', {}, `${n.name} : `), n.text)))));
        }
    }

    // user = true quand le changement vient d'ici (et doit être enregistré ou envoyé)
    function refreshConfig(user) {
        for (const el of $$('#theme-list .uc-theme')) {
            el.setAttribute('aria-pressed', String(config.selected.has(el.dataset.slug)));
            el.disabled = !themes.find((t) => t.slug === el.dataset.slug)?.words.length;
            el.setAttribute('aria-disabled', String(!config.editable));
        }
        $('#config').classList.toggle('cn-readonly', !config.editable);
        $('#themes-help').textContent = config.editable ? 'Choisissez-en un ou plusieurs : leurs mots seront mélangés.' : "Choisis par l'hôte.";
        const picked = chosenThemes();
        notices($('#combo'), picked.length > 1 ? [{ key: 'combo', cls: 'cn-combo', rgb: '245, 158, 11', ico: '⚠️', text: COMBO_TEXT }] : []);
        notices($('#apero-rule'), isApero() ? [{ key: 'apero', cls: 'cn-apero-rule', rgb: '249, 115, 22', ico: '🔥', text: APERO_TEXT }] : []);
        notices($('#disclaimers'), picked.filter((t) => t.warning).map((t) => ({ key: t.slug, rgb: look(t.slug).rgb, ico: t.emoji || look(t.slug).emoji, name: t.name, text: t.warning })));

        $('#custom-edit').hidden = $('#custom-clear').hidden = !config.editable;
        $('#custom-panel').hidden = !config.editable && !config.custom.length;
        $('#custom-box').hidden = !config.custom.length;
        $('#custom-count').textContent = plural(config.custom.length, 'mot personnalisé');
        const sig = config.editable + config.custom.join('\n');
        if ($('#custom-list').dataset.sig !== sig) {
            $('#custom-list').dataset.sig = sig;
            $('#custom-list').replaceChildren(...config.custom.map((w) => h('span', { class: 'cn-word' }, w, config.editable && h('button', {
                type: 'button', class: 'uc-x', 'aria-label': `Retirer ${w}`, onclick() { config.custom = config.custom.filter((o) => o !== w); refreshConfig(true); }
            }, '✕'))));
        }
        if (phase !== 'play' && phase !== 'end') {
            const amb = picked.map((t) => look(t.slug).amb);
            ambience(phase === 'setup' || phase === 'lobby' ? (amb.length ? [amb.at(-1)[0], amb.length > 1 ? amb[0][0] : amb[0][1]] : ['#ef4444', '#3b82f6']) : ['#ef4444', '#3b82f6']);
        }
        config.onChange(!!user);
    }

    function addCustom(list) {
        const known = new Set(config.custom.map(E.fold));
        const fresh = E.mergeWords([list]).filter((w) => !known.has(E.fold(w)) && w.length <= 40).slice(0, MAX_CUSTOM - config.custom.length);
        config.custom.push(...fresh);
        if (fresh.length) refreshConfig(true);
        return fresh.length;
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
        let lines;
        try { lines = decode(await file.arrayBuffer()).split(/\r\n|\r|\n/).map(E.clean).filter(Boolean); }
        catch { toast('Impossible de lire ce fichier.', 'warn'); return; }
        const n = addCustom(lines), skipped = lines.length - n;
        if (!lines.length) toast('Ce fichier est vide.', 'warn');
        else toast(`${plural(n, 'mot ajouté')}${skipped ? `, ${plural(skipped, 'ligne ignorée')} (doublon, plus de 40 caractères ou limite de ${MAX_CUSTOM} mots)` : ''}.`, n ? 'success' : 'warn');
    }

    const recapRow = (label, value, wide) => h('div', { class: wide ? 'col-span-2' : '' }, h('dt', { class: 'text-xs text-gray-500' }, label), h('dd', { class: 'font-bold text-gray-100 break-words' }, value));
    function wordBlocker() {
        const n = bank().length;
        if (n >= E.MIN_WORDS) return '';
        return themesState === 'loading' ? 'Chargement des mots…' : `Il faut au moins ${E.MIN_WORDS} mots différents : choisissez un thème ou ajoutez-en ${E.MIN_WORDS - n}.`;
    }
    // Récapitulatif commun ; start = ligne « équipe qui commence »
    function recap(dl, players, start) {
        const of = (team, role) => names(players.filter((p) => p.team === team && p.role === role)) || '—';
        const picked = chosenThemes();
        dl.replaceChildren(...['red', 'blue'].map((t) => h('div', { class: `cn-recap ${t}` },
            h('dt', { class: 'font-extrabold' }, TEAM[t].name),
            h('dd', { class: 'mt-1' }, h('span', { class: 'block' }, '🕵️ ', of(t, 'spymaster')), h('span', { class: 'block text-gray-300' }, 'Agents : ', of(t, 'agent'))))),
        recapRow('Joueurs', String(players.length)), recapRow('Mots disponibles', String(bank().length)),
        recapRow('Thèmes', picked.map((t) => `${t.emoji || look(t.slug).emoji} ${t.name}`).join('  ') || (config.custom.length ? 'Vos mots uniquement' : 'Aucun'), true),
        h('div', { class: 'col-span-2' }, h('dt', { class: 'text-xs text-gray-500' }, 'Équipe qui commence'), h('dd', { class: 'font-bold text-gray-100 flex items-center gap-3 mt-1' }, start)));
    }
    const teamsBlocker = (players) => {
        for (const t of ['red', 'blue']) for (const [role, label] of [['spymaster', 'un maître-espion'], ['agent', 'au moins un agent']]) {
            if (!players.some((p) => p.team === t && p.role === role)) return `Il manque ${label} chez les ${TEAM[t].name}.`;
        }
        return '';
    };

    // =====================================================
    //  PLACES (préparation locale, lobby, fenêtre « Équipes »)
    // =====================================================
    // o : { me, host, onPlayer(p) si on peut gérer ce joueur, onSit(team, role) si on peut s'asseoir, solo: un seul maître-espion }
    function renderSeats(box, players, o) {
        const before = new Map($$('[data-id]', box).map((el) => [el.dataset.id, el.getBoundingClientRect()]));
        const chip = (p) => {
            const can = o.onPlayer && o.canManage(p);
            return h(can ? 'button' : 'div', {
                class: `cn-chip${p.online === false ? ' off' : ''}${p.id === o.me ? ' me' : ''}`, 'data-id': p.id, type: can && 'button',
                title: can && `Gérer ${p.name}`, onclick: can && (() => o.onPlayer(p))
            }, avatar(p), h('span', { class: 'nm' }, p.name), p.id === o.host && h('span', { title: 'Hôte', class: 'tag' }, '👑'), p.id === o.me && h('span', { class: 'tag' }, 'vous'),
            p.online === false && h('span', { class: 'tag' }, 'déconnecté'));
        };
        const free = (team, role, text) => {
            const can = o.onSit && o.onSit(team, role);
            return h(can ? 'button' : 'div', { class: `cn-free${can ? ' can' : ''}`, type: can && 'button', onclick: can || null }, text);
        };
        const side = (team) => {
            const spies = players.filter((p) => p.team === team && p.role === 'spymaster'), agents = players.filter((p) => p.team === team && p.role === 'agent');
            return h('div', { class: `cn-seat-team ${team}` },
                h('h3', {}, TEAM[team].name, h('span', {}, plural(spies.length + agents.length, 'joueur'))),
                h('p', { class: 'lbl' }, '🕵️ Maître-espion'), spies.map(chip), (!spies.length) && free(team, 'spymaster', o.onSit ? 'Place libre' : 'À désigner'),
                h('p', { class: 'lbl' }, `🎯 Agents${o.solo ? ` (${agents.length}/6)` : ''}`), agents.map(chip),
                (!agents.length || (o.solo && agents.length < 6)) && free(team, 'agent', o.onSit ? 'Place libre' : 'À désigner'));
        };
        const idle = players.filter((p) => !p.team);
        box.replaceChildren(side('red'), side('blue'), ...(idle.length ? [h('div', { class: 'cn-idle' }, h('p', { class: 'lbl' }, '👀 Sans place'), h('div', { class: 'flex flex-wrap gap-2' }, idle.map(chip)))] : []));
        // Les joueurs glissent de leur ancienne place à la nouvelle
        if (calm.matches) return;
        for (const el of $$('[data-id]', box)) {
            const a = before.get(el.dataset.id), b = el.getBoundingClientRect();
            if (!a) { if (before.size || !box.dataset.seen) el.animate([{ opacity: 0, transform: 'scale(.4) rotate(-8deg)' }, {}], { duration: 380, easing: 'cubic-bezier(.34,1.56,.64,1)' }); }
            else if (Math.abs(a.left - b.left) + Math.abs(a.top - b.top) > 4 && a.width) el.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) rotate(${a.left > b.left ? -5 : 5}deg)` }, {}], { duration: 520, easing: 'cubic-bezier(.16,1,.3,1)' });
        }
        box.dataset.seen = '1';
    }

    // Fenêtre de gestion d'un joueur. o : { seat(team, role), remove(), rename(name) → erreur, blocked(team, role) }
    function managePlayer(p, o) {
        const dlg = $('#dlg-player');
        const run = (f) => () => { dlg.close(); f(); };
        $('#pl-title').textContent = p.name;
        $('#pl-err').textContent = '';
        $('#pl-rename').hidden = !o.rename;
        $('#pl-name').value = p.name;
        $('#pl-rename').onsubmit = (e) => {
            e.preventDefault();
            const err = o.rename($('#pl-name').value);
            $('#pl-err').textContent = err || '';
            err ? shake($('#pl-name')) : dlg.close();
        };
        const seats = [['red', 'spymaster', '🕵️ Maître-espion'], ['blue', 'spymaster', '🕵️ Maître-espion'], ['red', 'agent', '🎯 Agent'], ['blue', 'agent', '🎯 Agent']];
        $('#pl-seats').replaceChildren(...seats.map(([team, role, text]) => h('button', {
            type: 'button', class: `cn-seat-btn ${team}`, 'aria-pressed': String(p.team === team && p.role === role), disabled: o.blocked && o.blocked(team, role), onclick: run(() => o.seat(team, role))
        }, text, h('small', {}, TEAM[team].name))), ...(o.stand ? [h('button', { type: 'button', class: 'uc-btn col-span-2', disabled: !p.team, onclick: run(() => o.seat(null, null)) }, '👀 Sans place')] : []));
        $('#pl-remove').hidden = !o.remove;
        $('#pl-remove').onclick = run(() => o.remove());
        dlg.showModal();
    }

    // =====================================================
    //  GRILLE
    // =====================================================
    const ruler = document.createElement('canvas').getContext('2d');
    // Meilleure coupe en 1 à 3 lignes : celle qui donne le plus grand texte
    function fit(word, w, hgt, font) {
        ruler.font = font;
        const parts = word.split(' '), width = (s) => ruler.measureText(s).width / 100;
        let best = { size: 0, lines: [word] };
        const tryLines = (lines) => {
            const size = Math.min(w / Math.max(...lines.map(width)), hgt / (lines.length * 1.06));
            if (size > best.size) best = { size, lines };
        };
        const n = parts.length;
        tryLines([word]);
        for (let a = 1; a < n; a++) {
            tryLines([parts.slice(0, a).join(' '), parts.slice(a).join(' ')]);
            for (let b = a + 1; b < n; b++) tryLines([parts.slice(0, a).join(' '), parts.slice(a, b).join(' '), parts.slice(b).join(' ')]);
        }
        return best;
    }

    function makeBoard(root) {
        let cards = [], sig = '';
        let single = false;
        // En local, le mot apparaît deux fois, à l'endroit et retourné, à la même taille. En ligne, une seule fois.
        const face = (cls) => h('div', { class: `face ${cls}`, 'aria-hidden': 'true' }, !single && h('span', { class: 'w up' }), !single && h('span', { class: 'mid' }), h('span', { class: 'w' }), single && h('span', { class: 'mid' }));
        function build(game) {
            single = !game.local;
            root.classList.toggle('single', single);
            cards = game.cards.map((c, i) => {
                const o = { word: c.word, key: null, open: false };
                o.front = face('front'); o.back = face('back');
                o.tap = h('button', { type: 'button', class: 'tap', onclick: () => o.onTap && o.onTap() });
                o.ok = h('button', { type: 'button', class: 'ok', tabindex: -1, 'aria-label': `Valider ${c.word}`, onclick: () => o.onOk && o.onOk() }, h('span', { 'aria-hidden': 'true' }, '✓'), h('span', { class: 'long' }, 'Valider'));
                o.who = h('div', { class: 'who' });
                o.el = h('div', { class: 'cn-card', style: `--i:${i};--r:${Math.floor(i / 5)};--k:${i % 5}`, 'data-pos': i }, h('div', { class: 'in' }, o.front, o.back), o.tap, o.ok, o.who);
                return o;
            });
            root.replaceChildren(...cards.map((c) => c.el));
            layout();
        }
        function layout() {
            if (!cards.length || !root.offsetWidth) return;
            const w = cards[0].el.offsetWidth, hh = cards[0].el.offsetHeight, narrow = w < 112;
            const font = narrow ? "700 100px 'Barlow Condensed', 'Arial Narrow', sans-serif" : "800 100px Inter, sans-serif";
            root.classList.toggle('narrow', narrow);
            for (const c of cards) {
                // Une bande reste libre pour le bouton « Valider » : au centre en local, en bas en ligne
                const free = hh - (narrow ? 25 : 32), f = fit(c.word, w * (narrow ? 0.88 : 0.84), single ? free - 16 : free / 2 - 5, font), size = Math.min(f.size, narrow ? 21 : 27);
                for (const el of [c.front, c.back]) for (const s of $$('.w', el)) {
                    s.style.fontSize = `${size.toFixed(1)}px`;
                    s.replaceChildren(...f.lines.map((l) => h('span', {}, l)));
                }
            }
        }
        new ResizeObserver(layout).observe(root);
        if (document.fonts) Promise.all([document.fonts.load("700 20px 'Barlow Condensed'"), document.fonts.load('800 20px Inter')]).then(layout, () => {});

        // o : { key: montrer les couleurs, me, players, pick(pos, on), ok(pos), final }
        function render(game, o) {
            const next = game.cards.map((c) => c.word).join('|') + game.id + !!game.local;
            const fresh = next !== sig;
            if (fresh) { sig = next; build(game); }
            root.classList.toggle('deal', fresh);
            root.classList.toggle('keyed', !!o.key);
            root.classList.toggle('final', !!o.final);
            root.classList.toggle('live', !!o.pick);
            game.cards.forEach((c, i) => {
                const u = cards[i], mine = c.picks.includes(o.me), others = c.picks.filter((id) => id !== ME_LOCAL);
                if (c.revealed && !u.open) {
                    u.open = true;
                    u.back.className = `face back ${c.color}`;
                    $('.mid', u.back).textContent = ICON[c.color];
                    u.el.classList.add('is-open', `to-${c.color}`);
                    if (fresh) u.el.classList.add('still');
                }
                const key = o.key && !c.revealed ? c.color : null;
                if (key !== u.key) {
                    u.key = key;
                    const paint = () => { u.front.className = `face front${u.key ? ` key ${u.key}` : ''}`; $('.mid', u.front).textContent = u.key ? ICON[u.key] : ''; };
                    // Changement de vue : chaque carte pivote et change de face à mi-parcours
                    if (fresh || calm.matches) paint();
                    else { const d = (i % 5 + Math.floor(i / 5)) * 45; u.el.style.setProperty('--d', `${d}ms`); restart(u.el, 'swap'); setTimeout(paint, d + 190); }
                }
                const can = !!o.pick && !c.revealed;
                u.tap.disabled = !can;
                u.tap.setAttribute('aria-pressed', String(mine));
                u.tap.setAttribute('aria-label', c.word + (c.revealed || key ? `, carte ${COLOR_NAME[c.color]}${c.revealed ? ' révélée' : ''}` : mine ? ', sélectionnée' : ''));
                u.onTap = can ? () => o.pick(i, !mine) : null;
                u.onOk = can && mine ? () => o.ok(i) : null;
                u.ok.hidden = !(can && mine);
                u.ok.tabIndex = can && mine ? 0 : -1;
                u.el.classList.toggle('is-picked', mine);
                u.el.classList.toggle('is-eyed', !!others.length);
                const who = others.join();
                if (u.who.dataset.sig !== who) {
                    u.who.dataset.sig = who;
                    u.who.replaceChildren(...others.map((id) => o.players.find((p) => p.id === id)).filter(Boolean).map((p) => { const a = avatar(p); a.title = p.name; return a; }));
                }
            });
        }
        return { render, card: (i) => cards[i].el, layout, reset() { sig = ''; cards = []; root.replaceChildren(); } };
    }
    const playBoard = makeBoard($('#board')), endBoard = makeBoard($('#end-board'));

    // =====================================================
    //  ÉCRAN DE PARTIE (commun)
    // =====================================================
    // Ne redessine que si le contenu change : la saisie d'un indice survit aux synchronisations
    function redraw(box, sig, make) {
        const s = JSON.stringify(sig);
        if (box.dataset.sig === s) return;
        box.dataset.sig = s;
        box.replaceChildren(...[make()].flat().filter(Boolean));
    }
    const clueText = (t) => `${t.word} ${t.count ?? '∞'}`;

    function drawScore(st) {
        const g = st.game;
        redraw($('#score'), [g.left, g.team, g.status, st.players.map((p) => [p.name, p.team, p.role, p.online]), st.me], () => ['red', 'blue'].map((t) => {
            const team = st.players.filter((p) => p.team === t), on = g.status === 'playing' && g.team === t;
            const person = (p) => h('span', { class: `p${p.online === false ? ' off' : ''}`, title: p.online === false ? `${p.name} (déconnecté)` : p.name }, p.role === 'spymaster' && '🕵️ ', p.name, p.online === false && ' 📵');
            const old = +($('#score').dataset[t] ?? g.left[t]);
            $('#score').dataset[t] = g.left[t];
            return h('div', { class: `side ${t}${on ? ' on' : ''}` },
                h('span', { class: `num${old !== g.left[t] ? ' badge-bump' : ''}`, 'aria-label': `${g.left[t]} cartes à trouver` }, String(g.left[t])),
                h('div', { class: 'min-w-0' }, h('p', { class: 'nm' }, TEAM[t].name, on && h('span', { class: 'turn' }, 'joue')),
                    h('p', { class: 'ppl' }, [...team.filter((p) => p.role === 'spymaster'), ...team.filter((p) => p.role === 'agent')].map(person))));
        }));
    }

    // o.clue(word, count) → Promise<erreur ou ''> : présent si on peut donner l'indice d'ici
    function drawClue(st, o) {
        const g = st.game, t = g.turns.at(-1), prev = g.turns.at(-2), team = TEAM[g.team], bar = $('#clue-bar');
        bar.className = `cn-clue ${g.team}`;
        const spy = st.players.find((p) => p.team === g.team && p.role === 'spymaster');
        const last = prev && prev.word && h('p', { class: 'last' }, 'Dernier indice : ', h('b', {}, clueText(prev)), ` (${TEAM[prev.team].name})`);
        if (o.intro) return redraw(bar, 'intro', () => [h('div', { class: 'txt' }, h('b', {}, '🕵️ Réservé aux maîtres-espions'), h('p', {}, `Agents, fermez les yeux ! Repérez vos cartes : les ${team.name} commencent.`)), h('button', { type: 'button', class: 'uc-btn main hero big btn-sheen btn-ready', onclick: o.intro }, 'Passer en mode jeu')]);
        if (g.status === 'over') return redraw(bar, 'over', () => h('div', { class: 'txt' }, h('b', {}, 'Partie terminée')));
        // En local, l'indice se donne à voix haute : rien à saisir ni à afficher
        if (g.local) return redraw(bar, ['local', g.team, o.key, !!g.made], () => h('div', { class: 'txt' }, o.key
            ? [h('b', {}, '🕵️ Vue des maîtres-espions'), h('p', {}, 'Agents, détournez les yeux !')]
            : [h('b', {}, `Aux ${team.name} de jouer`), h('p', {}, g.made ? 'Continuez, ou passez au tour suivant.' : 'Sélectionnez une carte, puis validez-la.')]));
        if (g.phase === 'guess') {
            const left = g.max == null ? null : g.max - g.made;
            return redraw(bar, ['guess', t, g.made], () => [
                h('div', { class: 'big' }, h('span', { class: 'k' }, `Indice des ${team.name}`), h('span', { class: 'wd' }, t.word), h('span', { class: 'ct' }, String(t.count ?? '∞'))),
                h('div', { class: 'rest' }, left == null ? h('b', {}, 'Propositions illimitées') : [h('b', {}, `Reste ${plural(left, 'proposition')}`),
                    h('span', { class: 'pips', 'aria-hidden': 'true' }, Array.from({ length: g.max }, (_, i) => h('i', { class: `${i < g.made ? 'used' : ''}${i === g.max - 1 ? ' bonus' : ''}`, title: i === g.max - 1 ? 'Proposition bonus' : null })))])]);
        }
        if (!o.clue) return redraw(bar, ['wait', g.turn, spy?.name], () => h('div', { class: 'txt' }, h('b', { class: 'cn-waiting' }, `${spy ? spy.name : 'Le maître-espion'} cherche un indice`), last));
        redraw(bar, ['form', g.turn, g.id], () => {
            const word = h('input', { class: 'uc-input', type: 'text', maxlength: 30, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'Un seul mot', 'aria-label': 'Indice' });
            const count = h('output', { 'aria-live': 'polite' }, '∞');
            let n = null;
            const step = (d) => () => { n = d > 0 ? Math.min(9, (n ?? 0) + 1) : n === 1 ? null : n && n - 1; count.textContent = n ?? '∞'; restart(count, 'badge-bump'); };
            const err = h('p', { role: 'alert', class: 'err' }), go = h('button', { type: 'submit', class: 'uc-btn main' }, "Donner l'indice");
            return [h('form', {
                novalidate: true, class: 'form', async onsubmit(e) {
                    e.preventDefault();
                    go.disabled = true;
                    const why = await o.clue(E.clean(word.value), n);
                    go.disabled = false;
                    err.textContent = why || '';
                    if (why) { shake(word); word.focus(); }
                }
            }, h('label', { class: 'k' }, `🕵️ ${spy ? spy.name : 'Maître-espion'}, votre indice`), word,
            h('span', { class: 'stepper', role: 'group', 'aria-label': 'Nombre de cartes' }, h('button', { type: 'button', 'aria-label': 'Moins', onclick: step(-1) }, '−'), count, h('button', { type: 'button', 'aria-label': 'Plus', onclick: step(1) }, '+')), go),
            err, h('p', { class: 'last' }, '∞ = nombre illimité de propositions. ', last && last.childNodes.length ? [...last.childNodes] : '')];
        });
    }

    function historyRows(g) {
        const played = (t) => (g.local ? g.cards.some((c) => c.turn === t.turn) : t.word);
        return g.turns.filter(played).reverse().map((t) => h('div', { class: `cn-turn ${t.team}` },
            h('span', { class: 'cl' }, h('b', {}, g.local ? `Tour ${t.turn}` : t.word), !g.local && h('i', {}, String(t.count ?? '∞'))),
            h('span', { class: 'cs' }, g.cards.filter((c) => c.revealed && c.turn === t.turn).sort((a, b) => a.revealed - b.revealed).map((c) => h('span', { class: `c ${c.color}`, title: c.by || null }, c.word))),
            t.ended && h('span', { class: 'en' }, ENDED[t.ended])));
    }

    function drawPlay(st, o) {
        const g = st.game;
        drawScore(st); drawClue(st, o);
        playBoard.render(g, o);
        $('.cn-history summary').textContent = g.local ? 'Tours précédents' : 'Indices précédents';
        redraw($('#history'), [!!g.local, g.turns.map((t) => [t, g.cards.filter((c) => c.turn === t.turn).length])], () => { const r = historyRows(g); return r.length ? r : h('p', { class: 'text-sm text-gray-500' }, g.local ? 'Aucune carte validée pour le moment.' : 'Aucun indice pour le moment.'); });
        $('#s-play').classList.toggle('paused', !!st.missing.length);
        if (g.status === 'playing') ambience(TEAM[g.team].amb);
    }

    // ---------- Mise en scène de ce qui vient de changer ----------
    const toTop = () => scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' });     // score et indice d'abord, sur mobile
    let flow = 0;                 // annule les effets en attente quand on change d'écran ou de partie
    function stopEffects() {
        flow++;
        $('#cn-banner').className = ''; $('#cn-sip').className = '';
        $('#cn-finale').hidden = true;
    }
    function banner(team, title, text) {
        const b = $('#cn-banner');
        b.replaceChildren(h('b', {}, title), h('span', {}, text));
        b.className = team; restart(b, 'go');
        clearTimeout(b.timer); b.timer = setTimeout(() => b.classList.remove('go'), 1900);
    }
    function sip(team, players) {
        const el = $('#cn-sip'), who = names(players.filter((p) => p.team === team));
        el.replaceChildren(h('span', { class: 'e', 'aria-hidden': 'true' }, '🍻'), h('b', {}, '🔥 Mauvaise réponse !'), h('p', {}, "Chaque joueur de l'équipe concernée prend une gorgée !"), h('p', { class: 'who' }, who));
        restart(el, 'go');
        clearTimeout(el.timer); el.timer = setTimeout(() => el.classList.remove('go'), 2900);
        fx.rain({ emojis: ['🔥', '🍻', '🥂', '🍹'], n: 34, spread: 0.8 });
    }
    // Animation finale ; se termine seule ou d'un appui
    function finale(g) {
        const el = $('#cn-finale'), dead = g.reason === 'assassin', loser = E.other(g.winner);
        el.className = dead ? 'assassin' : g.winner;
        el.replaceChildren(h('div', { class: 'e', 'aria-hidden': 'true' }, dead ? '☠️' : '🏆'),
            h('h2', { 'data-t': dead ? 'ASSASSIN !' : `VICTOIRE DES ${TEAM[g.winner].name.toUpperCase()}` }, dead ? 'ASSASSIN !' : `VICTOIRE DES ${TEAM[g.winner].name.toUpperCase()}`),
            h('p', {}, dead ? `Les ${TEAM[loser].name} ont réveillé l'assassin. Défaite immédiate.` : 'Tous leurs agents sont retrouvés !'));
        el.hidden = false;
        if (dead) restart($('#s-play'), 'uc-quake');
        else { fx.rain({ colors: TEAM[g.winner].colors, n: 170 }); fx.rain({ emojis: ['🏆', '🎉', '🕵️'], n: 16 }); }
        return new Promise((done) => { el.onclick = done; wait(dead ? 3000 : 3400).then(done); }).then(() => { el.hidden = true; });
    }

    // prev → next : renvoie true si la fin de partie vient d'être jouée (l'appelant affiche alors le résultat)
    async function effects(prev, st) {
        const g = st.game;
        const news = g.cards.map((c, i) => ({ ...c, i })).filter((c) => c.revealed && !prev.cards[c.i].revealed).sort((a, b) => a.revealed - b.revealed);
        // Simple synchronisation ou sélection : ne pas interrompre les effets en cours
        if (!news.length && g.turn === prev.turn && g.phase === prev.phase && g.status === prev.status) return false;
        const my = ++flow;
        const burst = { red: { colors: TEAM.red.colors, n: 30 }, blue: { colors: TEAM.blue.colors, n: 30 }, neutral: { colors: ['#e7dcc0', '#cbb98a', '#a8a29e'], n: 14, power: 230 }, assassin: { emojis: ['☠️', '💥'], n: 18 } };
        for (const c of news) setTimeout(() => fx.burst(playBoard.card(c.i), burst[c.color]), 330);
        if (!news.length && g.phase === 'guess' && prev.phase === 'clue') { restart($('#clue-bar'), 'pop'); toTop(); return false; }
        const last = news.at(-1), team = last && g.turns.find((t) => t.turn === last.turn).team;
        if (g.status === 'over') {
            await wait(1300);
            if (my !== flow) return false;
            await finale(g);
            return my === flow;
        }
        const wrong = last && last.color !== team;
        if (g.turn === prev.turn) return false;
        await wait(news.length ? 800 : 100);
        if (my !== flow) return false;
        if (wrong && g.apero) { sip(team, st.players); await wait(3000); if (my !== flow) return false; }
        toTop();
        banner(g.team, `Au tour des ${TEAM[g.team].name}`, ENDED[g.turns.at(-2).ended]);
        return false;
    }

    function drawEnd(st, actions) {
        const g = st.game, dead = g.reason === 'assassin', w = TEAM[g.winner], l = TEAM[E.other(g.winner)], of = (t) => names(st.players.filter((p) => p.team === t));
        const found = (t) => (g.start_team === t ? 9 : 8) - g.left[t];
        redraw($('#end-verdict'), [g.id, g.winner, g.cards[0].word], () => h('div', { class: `uc-verdict cn-verdict ${g.winner}` },
            h('span', { class: 'e', 'aria-hidden': 'true' }, dead ? '☠️' : '🏆'),
            h('h1', { class: 'text-3xl sm:text-4xl font-extrabold text-white mt-2', tabindex: '-1' }, `Victoire des ${w.name} !`),
            h('p', { class: 'text-sm text-gray-200 mt-2' }, dead ? `Les ${l.name} ont réveillé l'assassin : ils perdent immédiatement.` : `Les ${w.name} ont retrouvé tous leurs mots.`),
            h('p', { class: 'text-sm font-bold text-white mt-4' }, `🏆 ${of(g.winner)}`), h('p', { class: 'text-sm text-gray-400 mt-1' }, `Perdu : ${of(E.other(g.winner))}`),
            h('div', { class: 'cn-stats' }, [['Rouges', `${found('red')}/${g.start_team === 'red' ? 9 : 8}`], ['Bleus', `${found('blue')}/${g.start_team === 'blue' ? 9 : 8}`], ['Tours joués', g.turns.length]].map(([a, b]) => h('div', {}, h('b', {}, String(b)), h('span', {}, a))))));
        endBoard.render(g, { key: true, final: true, players: st.players });
        $('#end-actions').replaceChildren(...actions);
        $('#end-history').replaceChildren(...historyRows(g).reverse());
        ambience(dead ? ['#7f1d1d', '#111827'] : [w.colors[0], w.colors[1]]);
    }

    // =====================================================
    //  MODE LOCAL
    // =====================================================
    const local = { players: [], first: E.randomTeam(), game: null, intro: false, key: false, used: new Set() };
    let seq = 0;
    const localId = () => `l${++seq}`;
    const saveSetup = () => write(localStorage, LS_SETUP, { players: local.players.map(({ name, team, role }) => ({ name, team, role })), themes: [...config.selected] });
    const saveGame = () => write(sessionStorage, SS_GAME, local.game && { game: local.game, intro: local.intro, players: local.players, custom: config.custom, used: [...local.used] });

    function nameError(name, except) {
        if (!name) return 'Entrez un pseudo.';
        if (local.players.some((p) => p !== except && E.fold(p.name) === E.fold(name))) return `« ${name} » est déjà dans la partie.`;
        return '';
    }
    function addPlayer(raw) {
        const name = E.clean(raw).slice(0, 20), err = local.players.length >= MAX_PLAYERS ? `${MAX_PLAYERS} joueurs maximum.` : nameError(name);
        if (err) return err;
        const size = (t) => local.players.filter((p) => p.team === t).length, team = size('blue') < size('red') ? 'blue' : 'red';
        local.players.push({ id: localId(), name, team, role: local.players.some((p) => p.team === team && p.role === 'spymaster') ? 'agent' : 'spymaster' });
        refreshLocal();
        return '';
    }
    const localBlocker = () => {
        const missing = 4 - local.players.length;
        return missing > 0 ? `Ajoutez encore ${plural(missing, 'joueur')} pour pouvoir lancer.` : teamsBlocker(local.players) || wordBlocker();
    };

    function refreshLocal() {
        if (phase !== 'setup') return;
        const n = local.players.length;
        $('#player-count').textContent = n ? plural(n, 'joueur') : '';
        renderSeats($('#local-seats'), local.players, {
            canManage: () => true,
            onPlayer: (p) => managePlayer(p, {
                seat(team, role) { Object.assign(p, { team, role }); refreshLocal(); },
                remove() { local.players = local.players.filter((o) => o !== p); refreshLocal(); },
                rename(raw) { const name = E.clean(raw).slice(0, 20), err = nameError(name, p); if (!err) { p.name = name; refreshLocal(); } return err; }
            })
        });
        $('#btn-split').disabled = n < 4;
        recap($('#recap'), local.players, [h('span', { class: `cn-pill ${local.first}` }, TEAM[local.first].name), h('button', { type: 'button', class: 'uc-btn', onclick() { local.first = E.randomTeam(); refreshLocal(); restart($('#recap .cn-pill'), 'badge-bump'); } }, '🎲 Retirer au sort')]);
        const why = localBlocker(), go = $('#btn-launch');
        $('#launch-why').textContent = why;
        go.disabled = !!why;
        go.classList.toggle('btn-ready', !why);
        saveSetup();
    }

    function openSetup() {
        config.editable = true;
        config.onChange = refreshLocal;
        const saved = read(localStorage, LS_SETUP);
        config.selected = new Set(Array.isArray(saved?.themes) ? saved.themes : ['base']);
        show('setup');
        refreshConfig();
    }

    let launching = false;
    async function launchLocal(ev, replay) {
        const why = localBlocker();
        if (launching || why) { if (why) toast(why, 'warn'); return; }
        launching = true;
        if (replay) local.first = E.randomTeam();
        const game = E.newGame(bank(), { first: local.first, apero: isApero(), used: local.used });
        game.id = Date.now();
        game.cards.forEach((c) => local.used.add(E.fold(c.word)));
        await curtain(ev.currentTarget, () => {
            stopEffects();
            Object.assign(local, { game, intro: true, key: true });
            show('play');
            renderLocal();
        });
        launching = false;
    }

    function setKey(on) { local.key = on; renderLocal(); toTop(); }
    async function toggleKey() {
        if (local.key) return setKey(false);
        if (await ask('Vue des maîtres-espions', 'Toutes les couleurs secrètes vont apparaître. Agents, détournez les yeux !', 'Afficher les couleurs')) setKey(true);
    }

    async function act(change) {
        const prev = structuredClone(local.game);
        try { change(); } catch (e) { toast(e.message, 'warn'); return; }
        renderLocal();
        const st = localState();
        if (await effects(prev, st)) endLocal();
    }
    const localState = () => ({ me: ME_LOCAL, players: local.players, missing: [], game: local.game });

    function renderLocal() {
        const g = local.game, playing = g.status === 'playing', agents = playing && !local.key, canPass = agents && E.canPass(g);
        saveGame();
        drawPlay(localState(), {
            me: ME_LOCAL, players: local.players, key: local.key && playing,
            intro: local.intro && (() => { local.intro = false; setKey(false); banner(g.team, `Les ${TEAM[g.team].name} commencent`, 'Le maître-espion donne son premier indice à voix haute'); }),
            pick: agents && ((pos, on) => act(() => { g.cards[pos].picks = on ? [ME_LOCAL] : []; })),
            ok: (pos) => act(() => E.reveal(g, pos))
        });
        redraw($('#play-actions'), ['local', local.intro, local.key, canPass, playing], () => [
            playing && !local.intro && h('button', { type: 'button', class: 'uc-btn main', disabled: !canPass, onclick: () => act(() => E.pass(g)) }, 'Passer au tour suivant'),
            playing && !local.intro && h('button', { type: 'button', class: 'uc-btn', onclick: toggleKey }, local.key ? '🙈 Revenir à la vue agents' : '🕵️ Vue maîtres-espions'),
            h('button', { type: 'button', class: 'uc-btn', onclick: () => $('#dlg-rules').showModal() }, '📖 Règles'),
            h('button', { type: 'button', class: 'uc-btn', onclick: quitLocal }, 'Abandonner')]);
    }

    function endLocal() {
        stopEffects();
        show('end');
        drawEnd(localState(), [
            h('button', { type: 'button', class: 'uc-btn main hero big btn-sheen', onclick: (e) => launchLocal(e, true) }, '🔄 Rejouer'),
            h('button', { type: 'button', class: 'uc-btn big', onclick: backToSetup }, 'Modifier la partie'),
            h('button', { type: 'button', class: 'uc-btn big', onclick() { clearLocal(); show('home'); refreshConfig(); } }, 'Quitter')]);
    }
    function clearLocal() { stopEffects(); local.game = null; saveGame(); playBoard.reset(); endBoard.reset(); }
    function backToSetup() { clearLocal(); local.first = E.randomTeam(); openSetup(); }
    async function quitLocal() {
        if (await ask('Abandonner la partie ?', 'La grille sera perdue. Vos joueurs et vos réglages sont conservés.', 'Abandonner', true)) backToSetup();
    }

    // Reprise après un rechargement
    function restoreLocal() {
        const s = read(sessionStorage, SS_GAME);
        if (!s || !s.game || !Array.isArray(s.game.cards) || s.game.cards.length !== 25) return false;
        openSetup();                       // rebranche les réglages, pour « Rejouer »
        Object.assign(s.game, { local: true, phase: 'guess', max: null });     // partie commencée quand les indices se saisissaient encore
        Object.assign(local, { game: s.game, intro: !!s.intro, key: !!s.intro, players: s.players, used: new Set(s.used) });
        seq = local.players.length + 1000;
        config.custom = Array.isArray(s.custom) ? s.custom : [];
        if (s.game.status === 'over') endLocal();
        else { show('play'); renderLocal(); toast('Partie en cours reprise.'); }
        return true;
    }

    // ---------- Événements ----------
    $('#player-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = $('#player-input'), err = addPlayer(input.value);
        $('#player-err').textContent = err;
        err ? shake(input) : (input.value = '');
        input.focus();
    });
    $('#player-input').addEventListener('input', () => { $('#player-err').textContent = ''; });
    $('#btn-split').addEventListener('click', () => { local.players = E.splitTeams(local.players); local.first = E.randomTeam(); refreshLocal(); });
    $('#btn-launch').addEventListener('click', (e) => launchLocal(e));
    $('#theme-retry').addEventListener('click', loadThemes);
    $('#word-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = $('#word-input'), w = E.clean(input.value);
        const err = !w ? 'Entrez un mot.' : config.custom.length >= MAX_CUSTOM ? `${MAX_CUSTOM} mots maximum.` : addCustom([w]) ? '' : 'Ce mot est déjà dans votre liste.';
        $('#word-err').textContent = err;
        err ? shake(input) : (input.value = '');
        input.focus();
    });
    $('#btn-import').addEventListener('click', () => $('#file-input').click());
    $('#file-input').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) importFile(f).finally(() => { e.target.value = ''; }); });
    $('#custom-clear').addEventListener('click', () => { config.custom = []; refreshConfig(true); });
    $('#go-local').addEventListener('click', openSetup);
    $$('[data-home]').forEach((b) => b.addEventListener('click', () => { show('home'); refreshConfig(); }));
    $$('[data-rules]').forEach((b) => b.addEventListener('click', () => $('#dlg-rules').showModal()));
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) { if (phase === 'play') keepAwake(true); return; }
        // Écran verrouillé ou changement d'application : les couleurs secrètes se cachent
        if (phase === 'play' && local.game && local.key && !local.intro) setKey(false);
    });

    // ---------- Démarrage ----------
    const saved = read(localStorage, LS_SETUP);
    if (Array.isArray(saved?.players)) for (const p of saved.players) {
        if (p && typeof p.name === 'string' && TEAM[p.team] && ['spymaster', 'agent'].includes(p.role)) local.players.push({ id: localId(), name: p.name, team: p.team, role: p.role });
    }

    window.Codenames = {
        $, $$, h, E, sb, TEAM, plural, read, write, toast, ask, shake, show, wait, curtain, config, refreshConfig, loadThemes, recap, teamsBlocker, wordBlocker,
        renderSeats, managePlayer, drawPlay, drawEnd, effects, stopEffects, banner, redraw, playBoard, endBoard, restoreLocal,
        get phase() { return phase; }, get fromFiles() { return fromFiles; }
    };
})();
