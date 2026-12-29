/* =========================================================
   GUEUSOBINGO 2027 — logique publique
   (la gestion admin est dans bingo-admin.js)
   ========================================================= */
(function () {
    'use strict';

    // ---------- Constantes ----------
    const CFG = window.BINGO_CONFIG || {};
    const GOAL = Number(CFG.GOAL) || 50;
    const EXTRA_CAP = 10;                 // plafond des actions supplémentaires
    const STAGGER_MS = 55;                // délai entre deux cases à l'apparition
    const FLIP_AFTER_MS = 520;            // délai entre l'apparition et le retournement
    const LS_MINE = 'bingo_my_proposals';
    const LS_NAME = 'bingo_name';
    const LS_DISMISSED = 'bingo_dismissed_refusals';
    const DIFF_POINTS = { easy: 2, medium: 3, hard: 5 };
    const CATEGORY_LABEL = {
        easy: 'Case facile', medium: 'Case moyenne', hard: 'Case difficile',
        repeat: 'Réalisation répétée', bonus: 'Bonus conditionnel',
        y2026: 'Case du Bingo 2026', extra: 'Action supplémentaire'
    };

    // ---------- Utilitaires ----------
    const $ = (s, r = document) => r.querySelector(s);
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fmtDate = (d) => new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const readLS = (k) => { try { return JSON.parse(localStorage.getItem(k) || '[]'); } catch { return []; } };
    const writeLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

    function toast(message, type = 'info') {
        const colors = { info: 'border-indigo-500/50', success: 'border-emerald-500/60', error: 'border-rose-500/60', warn: 'border-amber-500/60' };
        const el = document.createElement('div');
        el.className = `toast-in pointer-events-auto bg-darkcard border ${colors[type] || colors.info} rounded-xl px-4 py-3 text-sm text-gray-100 shadow-2xl`;
        el.textContent = message;
        $('#toasts').appendChild(el);
        setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 320); }, 4200);
    }

    // ---------- État ----------
    const configured = CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && !/YOUR_/.test(CFG.SUPABASE_URL + CFG.SUPABASE_ANON_KEY);
    const sb = configured && window.supabase ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY) : null;

    const state = {
        cells: [], pending: [], events: [],
        info: new Map(),           // cell_id -> {count, bonusDone, pendingCell, pendingBonus, earned}
        score: 0, extraPoints: 0,
        refused: new Set(),        // refus visibles uniquement par ce visiteur
        selection: new Map(),      // cell_id -> {cell: bool, bonus: bool}
        els: new Map(),            // cell_id -> élément bouton
        built: false, shownScore: 0
    };

    // ---------- Chargement des données ----------
    async function fetchAll() {
        const [c, p, e] = await Promise.all([
            sb.from('bingo_cells').select('*').order('year', { ascending: false }).order('pos'),
            sb.from('bingo_proposals').select('id,kind,cell_id,created_at').eq('status', 'pending'),
            sb.from('bingo_events').select('*').order('created_at', { ascending: true })
        ]);
        const err = c.error || p.error || e.error;
        if (err) throw err;
        state.cells = c.data; state.pending = p.data; state.events = e.data;
        await loadMyRefusals();
        derive();
    }

    async function loadMyRefusals() {
        const ids = readLS(LS_MINE);
        state.refused = new Set();
        if (!ids.length) return;
        const { data, error } = await sb.rpc('bingo_my_status', { p_ids: ids });
        if (error || !data) return;
        const dismissed = new Set(readLS(LS_DISMISSED));
        for (const r of data) {
            if (r.status === 'rejected' && r.cell_id != null && !dismissed.has(r.id)) state.refused.add(r.cell_id);
        }
        state.myRejected = data.filter((r) => r.status === 'rejected');
    }

    function derive() {
        const info = new Map();
        for (const c of state.cells) info.set(c.id, { count: 0, bonusDone: false, pendingCell: false, pendingBonus: false, earned: 0 });
        for (const e of state.events) {
            const i = info.get(e.cell_id);
            if (!i) continue;
            if (e.kind === 'cell') { i.count++; i.earned += e.points; }
            else if (e.kind === 'bonus') { i.bonusDone = true; i.earned += e.points; }
        }
        for (const p of state.pending) {
            const i = info.get(p.cell_id);
            if (!i) continue;
            if (p.kind === 'cell') i.pendingCell = true;
            if (p.kind === 'bonus') i.pendingBonus = true;
        }
        state.info = info;
        // Le score est TOUJOURS la somme des événements acceptés
        state.score = state.events.reduce((s, e) => s + e.points, 0);
        state.extraPoints = state.events.filter((e) => e.kind === 'extra').reduce((s, e) => s + e.points, 0);
    }

    // Aides d'état par case
    const cellAvail = (c) => { const i = state.info.get(c.id); return !c.done_2026 && !i.pendingCell && (c.repeatable || i.count === 0); };
    const bonusAvail = (c) => { const i = state.info.get(c.id); return !!c.bonus_label && !i.pendingBonus && !i.bonusDone; };
    const isDone = (c) => !c.repeatable && state.info.get(c.id).count > 0;
    const pointsLabel = (c) => c.year === 2026 ? 1 : DIFF_POINTS[c.difficulty];

    // ---------- Construction de la grille ----------
    function buildCell(c, index) {
        const el = document.createElement('button');
        el.type = 'button';
        el.dataset.id = c.id;
        el.className = `bcell diff-${c.difficulty}${c.year === 2026 ? ' cell-2026' : ''}${c.done_2026 ? ' was-done' : ''}`;
        el.style.setProperty('--d', `${index * (c.year === 2026 ? 18 : STAGGER_MS)}ms`);
        el.innerHTML = `
            <span class="bcell-inner">
                <span class="bcell-face bcell-front">
                    <span class="bcell-top"><span class="chip chip-pts">+${pointsLabel(c)}</span><span class="state-chip"></span></span>
                    <span class="bcell-text">${esc(c.label).replace(/\//g, '/<wbr>')}</span>
                    ${c.repeatable ? '<span class="bcell-foot">↻<span class="foot-txt"> Répétable</span></span>' : ''}
                    ${c.bonus_label ? `<span class="bcell-foot">★<span class="foot-txt"> Bonus</span> +${c.bonus_points}<span class="foot-txt"> : ${esc(c.bonus_label)}</span></span>` : ''}
                </span>
                <span class="bcell-face bcell-back">
                    <span class="check"><svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg></span>
                    <span class="back-title text-xs font-bold uppercase tracking-wide">Validée</span>
                    <span class="back-pts"></span>
                    <span class="back-label">${esc(c.label)}</span>
                </span>
            </span>`;
        state.els.set(c.id, el);
        return el;
    }

    function buildGrid() {
        const g27 = $('#bingo-grid'), g26 = $('#grid-2026');
        g27.innerHTML = ''; g26.innerHTML = ''; state.els.clear();
        const c27 = state.cells.filter((c) => c.year !== 2026);
        const c26 = state.cells.filter((c) => c.year === 2026);
        const start = performance.now();

        [...c27, ...c26].forEach((c, i) => {
            const el = buildCell(c, c.year === 2026 ? i - c27.length : i);
            (c.year === 2026 ? g26 : g27).appendChild(el);
            // Animation PUREMENT visuelle : apparition, puis retournement si validée.
            el._flipAt = start + i * STAGGER_MS + FLIP_AFTER_MS;
            setTimeout(() => applyFlip(c), i * STAGGER_MS + FLIP_AFTER_MS);
        });
        $('#section-2026').classList.toggle('hidden', c26.length === 0);
        g27.classList.remove('hidden');
        state.built = true;
    }

    function applyFlip(c) {
        const el = state.els.get(c.id);
        if (el) el.classList.toggle('is-flipped', isDone(c));
    }

    // ---------- Application de l'état sur les cases ----------
    function applyState() {
        const now = performance.now();
        for (const c of state.cells) {
            const el = state.els.get(c.id);
            if (!el) continue;
            const i = state.info.get(c.id);
            const pending = i.pendingCell || i.pendingBonus;
            const done = isDone(c);
            const refused = state.refused.has(c.id) && !pending;
            const locked = !cellAvail(c) && !bonusAvail(c);

            el.classList.toggle('is-selected', state.selection.has(c.id));
            el.classList.toggle('is-pending', pending);
            el.classList.toggle('is-refused', refused);
            el.classList.toggle('has-repeat', c.repeatable && i.count > 0);
            el.classList.toggle('is-locked', locked);
            if (now >= (el._flipAt || 0)) el.classList.toggle('is-flipped', done);

            let chip = '';
            if (state.selection.has(c.id)) chip = '<span class="chip chip-sel">✓<span class="chip-txt"> Choisie</span></span>';
            else if (pending) chip = '<span class="chip chip-pending">⏳<span class="chip-txt"> En attente</span></span>';
            else if (refused) chip = '<span class="chip chip-refused">✕<span class="chip-txt"> Refusée</span></span>';
            else if (c.repeatable && i.count > 0) chip = `<span class="chip chip-done">✓ ×${i.count}</span>`;
            else if (i.bonusDone) chip = '<span class="chip chip-done">★<span class="chip-txt"> Bonus</span></span>';
            if (c.done_2026) chip = '<span class="chip">✓<span class="chip-txt"> Faite en 2026</span></span>';
            el.querySelector('.state-chip').innerHTML = chip;
            el.querySelector('.back-pts').textContent = i.earned ? `+${i.earned} pts` : '';

            el.setAttribute('aria-pressed', state.selection.has(c.id));
            el.setAttribute('aria-label', `${c.label}${c.done_2026 ? ' — déjà réalisée en 2026' : done ? ' — validée' : pending ? ' — en attente' : ''}`);
        }
        const left = state.cells.filter((c) => c.year === 2026 && !c.done_2026 && !isDone(c)).length;
        $('#left-2026').textContent = left ? `${left} case${left > 1 ? 's' : ''} encore réalisable${left > 1 ? 's' : ''} · 1 point chacune` : 'Toutes les cases ont été réalisées';
    }

    // ---------- Sélection & propositions ----------
    function onGridClick(ev) {
        const el = ev.target.closest('.bcell');
        if (!el) return;
        const c = state.cells.find((x) => x.id === Number(el.dataset.id));
        if (!c) return;

        if (state.selection.has(c.id)) { state.selection.delete(c.id); refreshSelection(); return; }

        const i = state.info.get(c.id);
        if (!cellAvail(c) && !bonusAvail(c)) {
            // On rappelle l'intitulé complet : il est écrit très petit sur téléphone
            toast(`${c.done_2026 ? 'Case déjà réalisée en 2026' : i.pendingCell || i.pendingBonus ? 'Proposition déjà en attente' : 'Case déjà validée'} : « ${c.label} »`, 'warn');
            return;
        }
        // Le visiteur retente : on efface l'état "refusée" chez lui
        if (state.refused.has(c.id)) {
            const dismissed = new Set(readLS(LS_DISMISSED));
            (state.myRejected || []).filter((r) => r.cell_id === c.id).forEach((r) => dismissed.add(r.id));
            writeLS(LS_DISMISSED, [...dismissed]);
            state.refused.delete(c.id);
        }
        const wantCell = cellAvail(c);
        state.selection.set(c.id, { cell: wantCell, bonus: !wantCell && bonusAvail(c) });
        refreshSelection();
    }

    function refreshSelection() {
        applyState();
        const tray = $('#select-tray'), list = $('#tray-list');
        const n = state.selection.size;
        tray.classList.toggle('hidden-tray', n === 0);
        $('#tray-title').textContent = `${n} case${n > 1 ? 's' : ''} sélectionnée${n > 1 ? 's' : ''}`;
        list.innerHTML = '';
        for (const [id, sel] of state.selection) {
            const c = state.cells.find((x) => x.id === id);
            const li = document.createElement('li');
            li.className = 'bg-darkbg/80 border border-darkborder rounded-lg px-3 py-2 text-xs';
            li.innerHTML = `
                <div class="flex items-start justify-between gap-2">
                    <span class="text-gray-200 leading-snug">${esc(c.label)}</span>
                    <button type="button" data-remove="${id}" class="text-gray-500 hover:text-white shrink-0" aria-label="Retirer">✕</button>
                </div>
                <div class="flex flex-wrap gap-x-4 gap-y-1 mt-1.5">
                    ${cellAvail(c) ? `<label class="flex items-center gap-1.5 text-gray-300"><input type="checkbox" data-part="cell" data-id="${id}" ${sel.cell ? 'checked' : ''}> Réalisation (+${c.repeatable && state.info.get(id).count > 0 ? 2 : pointsLabel(c)})</label>` : ''}
                    ${bonusAvail(c) ? `<label class="flex items-center gap-1.5 text-amber-300"><input type="checkbox" data-part="bonus" data-id="${id}" ${sel.bonus ? 'checked' : ''}> ★ Bonus : ${esc(c.bonus_label)} (+${c.bonus_points})</label>` : ''}
                </div>`;
            list.appendChild(li);
        }
        updateSubmitState();
    }

    function updateSubmitState() {
        const any = [...state.selection.values()].some((s) => s.cell || s.bonus);
        $('#tray-submit').disabled = !any;
    }

    function onTrayChange(ev) {
        const cb = ev.target.closest('input[type=checkbox]');
        if (!cb) return;
        const sel = state.selection.get(Number(cb.dataset.id));
        if (sel) sel[cb.dataset.part] = cb.checked;
        updateSubmitState();
    }

    function onTrayClick(ev) {
        const rm = ev.target.closest('[data-remove]');
        if (rm) { state.selection.delete(Number(rm.dataset.remove)); refreshSelection(); }
    }

    function rememberProposals(created) {
        const ids = [...new Set([...created.map((c) => c.id), ...readLS(LS_MINE)])].slice(0, 100);
        writeLS(LS_MINE, ids);
    }

    // ---------- Prénom du demandeur (obligatoire) ----------
    let resolveName = null;

    // Ouvre la fenêtre ; renvoie le prénom, ou null si la personne annule
    function askName() {
        const input = $('#name-input');
        try { input.value = localStorage.getItem(LS_NAME) || ''; } catch { input.value = ''; }
        $('#name-err').classList.add('hidden');
        $('#name-modal').classList.remove('hidden');
        input.focus(); input.select();
        return new Promise((resolve) => { resolveName = resolve; });
    }

    function closeName(name) {
        if (!resolveName) return;
        $('#name-modal').classList.add('hidden');
        const resolve = resolveName;
        resolveName = null;
        resolve(name);
    }

    function onNameSubmit(ev) {
        ev.preventDefault();
        const name = $('#name-input').value.trim().replace(/\s+/g, ' ');
        if (name.length < 2) { $('#name-err').classList.remove('hidden'); $('#name-input').focus(); return; }
        try { localStorage.setItem(LS_NAME, name); } catch { /* ignore */ }
        closeName(name);
    }

    async function sendProposals(items, author) {
        const { data, error } = await sb.rpc('bingo_submit', { p_items: items, p_author: author });
        if (error) {
            if (error.code === 'PGRST202') throw new Error('la base de données n\'est pas à jour (réexécuter supabase-bingo.sql).');
            throw error;
        }
        return data;
    }

    async function submitSelection() {
        const author = await askName();
        if (!author) return;
        const items = [];
        for (const [id, s] of state.selection) {
            if (s.cell) items.push({ kind: 'cell', cell_id: id });
            if (s.bonus) items.push({ kind: 'bonus', cell_id: id });
        }
        if (!items.length) return;
        const btn = $('#tray-submit');
        btn.disabled = true; btn.textContent = 'Envoi…';
        try {
            const data = await sendProposals(items, author);
            rememberProposals(data.created);
            state.selection.clear();
            if (data.created.length) toast(`✅ ${data.created.length} proposition${data.created.length > 1 ? 's' : ''} envoyée${data.created.length > 1 ? 's' : ''} ! En attente de validation de l'administrateur.`, 'success');
            if (data.skipped) toast(`${data.skipped} proposition${data.skipped > 1 ? 's' : ''} ignorée${data.skipped > 1 ? 's' : ''} (déjà en attente ou déjà validée).`, 'warn');
            await refresh();
        } catch (e) {
            console.error(e); toast('Envoi impossible : ' + (e.message || 'erreur réseau'), 'error');
        } finally {
            btn.textContent = 'Proposer les validations';
            refreshSelection();
        }
    }

    async function submitExtra() {
        const ta = $('#extra-text'), text = ta.value.trim();
        if (text.length < 3) { toast('Décrivez l\'action en quelques mots.', 'warn'); return; }
        const author = await askName();
        if (!author) return;
        const btn = $('#btn-extra'); btn.disabled = true;
        try {
            const data = await sendProposals([{ kind: 'extra', text }], author);
            if (!data.created.length) { toast('Cette action est déjà en attente (ou trop de propositions en cours).', 'warn'); return; }
            rememberProposals(data.created);
            ta.value = '';
            toast('✅ Action proposée ! En attente de validation de l\'administrateur.', 'success');
            await refresh();
        } catch (e) {
            console.error(e); toast('Envoi impossible : ' + (e.message || 'erreur réseau'), 'error');
        } finally { btn.disabled = false; }
    }

    // ---------- Score & barre de progression ----------
    function setScore(target, { floatGain } = {}) {
        const bar = $('#score-bar'), fill = $('#score-fill'), val = $('#score-val');
        const from = state.shownScore;
        const pct = Math.min(100, (target / GOAL) * 100);
        fill.style.width = pct + '%';
        bar.setAttribute('aria-valuenow', target);

        if (floatGain && target > from) {
            bar.classList.remove('gain'); void bar.offsetWidth; bar.classList.add('gain');
            const f = document.createElement('span');
            f.className = 'score-float'; f.textContent = `+${target - from}`;
            bar.appendChild(f); setTimeout(() => f.remove(), 1700);
        }
        const t0 = performance.now(), dur = 1000;
        (function tick(now) {
            const k = Math.min(1, (now - t0) / dur);
            val.textContent = Math.round(from + (target - from) * (1 - Math.pow(1 - k, 3)));
            if (k < 1) requestAnimationFrame(tick);
        })(t0);
        state.shownScore = target;
    }

    function renderExtraMeter() {
        $('#extra-meter').textContent = `Actions supplémentaires déjà accordées : ${state.extraPoints} / ${EXTRA_CAP} pts`;
    }

    // ---------- Historique public ----------
    function renderHistory() {
        const box = $('#history');
        const rows = [...state.events].reverse();
        if (!rows.length) {
            box.innerHTML = '<div class="bg-darkcard border border-darkborder rounded-xl px-4 py-6 text-center text-sm text-gray-500">Aucune validation pour le moment.</div>';
            return;
        }
        box.innerHTML = rows.map((e, i) => `
            <div class="hist-row bg-darkcard border border-darkborder rounded-xl px-4 py-3 flex items-start justify-between gap-3" style="--delay:${Math.min(i, 12) * 40}ms">
                <div class="min-w-0">
                    <div class="text-[11px] font-semibold text-indigo-300">${esc(CATEGORY_LABEL[e.category] || e.kind)}</div>
                    <div class="text-sm text-gray-100 leading-snug mt-0.5">${esc(e.label)}</div>
                    <div class="text-[11px] text-gray-500 mt-1">${fmtDate(e.created_at)}</div>
                </div>
                <span class="shrink-0 px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-sm font-extrabold">+${e.points}</span>
            </div>`).join('');
    }

    // ---------- Rafraîchissement (initial, temps réel) ----------
    let refreshTimer = null;
    async function refresh() {
        const prevScore = state.score;
        await fetchAll();
        if (!state.built) return;
        applyState();
        refreshSelectionKeepingValid();
        renderHistory(); renderExtraMeter();
        setScore(state.score, { floatGain: state.score > prevScore });
        document.dispatchEvent(new CustomEvent('bingo:updated'));
    }

    // Retire de la sélection ce qui n'est plus proposable (ex: validé par quelqu'un d'autre)
    function refreshSelectionKeepingValid() {
        for (const [id, sel] of [...state.selection]) {
            const c = state.cells.find((x) => x.id === id);
            if (!c || (!cellAvail(c) && !bonusAvail(c))) { state.selection.delete(id); continue; }
            if (sel.cell && !cellAvail(c)) { sel.cell = false; sel.bonus = bonusAvail(c); }
            if (sel.bonus && !bonusAvail(c)) sel.bonus = false;
        }
        refreshSelection();
    }

    function scheduleRefresh() {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => refresh().catch(console.error), 300);
    }

    function subscribeRealtime() {
        sb.channel('bingo-sync')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'bingo_sync' }, scheduleRefresh)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'bingo_events' }, scheduleRefresh)
            .subscribe();
        setInterval(scheduleRefresh, 60000); // filet de sécurité
    }

    // ---------- Démarrage ----------
    function showLoaderError(msg) {
        $('#board-loader .bingo-spinner').classList.add('hidden');
        $('#board-loader-text').innerHTML = msg;
        $('#board-retry').classList.remove('hidden');
    }

    async function start() {
        $('#goal-val').textContent = GOAL;
        $('#score-bar').setAttribute('aria-valuemax', GOAL);
        $('#extra-cap').textContent = EXTRA_CAP;

        if (!sb) {
            showLoaderError('Supabase n\'est pas configuré.<br><span class="text-gray-500">Renseignez <b>SUPABASE_URL</b> et <b>SUPABASE_ANON_KEY</b> dans <b>bingo-config.js</b> puis exécutez <b>supabase-bingo.sql</b>.</span>');
            $('#board-retry').classList.add('hidden');
            return;
        }
        try {
            // L'état réel vient de Supabase AVANT toute animation
            await fetchAll();
            if (!state.cells.length) {
                showLoaderError('Aucune case trouvée.<br><span class="text-gray-500">Avez-vous exécuté <b>supabase-bingo.sql</b> ?</span>');
                return;
            }
            $('#board-loader').classList.add('hidden');
            buildGrid();
            applyState();
            renderHistory(); renderExtraMeter();
            setScore(state.score);
            subscribeRealtime();
        } catch (e) {
            console.error(e);
            showLoaderError('Impossible de charger le Bingo.<br><span class="text-gray-500">' + esc(e.message || 'Erreur réseau') + '</span>');
        }
    }

    // ---------- Événements ----------
    $('#bingo-grid').addEventListener('click', onGridClick);
    $('#grid-2026').addEventListener('click', onGridClick);
    $('#tray-list').addEventListener('change', onTrayChange);
    $('#tray-list').addEventListener('click', onTrayClick);
    $('#tray-clear').addEventListener('click', () => { state.selection.clear(); refreshSelection(); });
    $('#tray-submit').addEventListener('click', submitSelection);
    $('#btn-extra').addEventListener('click', submitExtra);
    $('#name-form').addEventListener('submit', onNameSubmit);
    document.querySelectorAll('[data-name-cancel]').forEach((el) => el.addEventListener('click', () => closeName(null)));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeName(null); });
    $('#board-retry').addEventListener('click', () => location.reload());

    // API partagée avec bingo-admin.js
    window.Bingo = { sb, state, toast, esc, fmtDate, refresh, CATEGORY_LABEL, DIFF_POINTS, EXTRA_CAP, GOAL };

    start();
})();
