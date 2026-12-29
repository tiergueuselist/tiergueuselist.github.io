/* =========================================================
   GUEUSOBINGO 2027 — panneau « Gestion » (administrateur)
   Le mot de passe est vérifié côté Supabase (supabase-bingo.sql).
   ========================================================= */
(function () {
    'use strict';
    const B = window.Bingo;
    if (!B || !B.sb) {
        const btn = document.getElementById('btn-admin');
        if (btn) btn.addEventListener('click', () => alert('Supabase n\'est pas configuré (voir bingo-config.js).'));
        return;
    }
    const { sb, state, toast, esc, fmtDate, CATEGORY_LABEL, EXTRA_CAP } = B;
    const $ = (s, r = document) => r.querySelector(s);
    const SS_KEY = 'bingo_admin_pw';

    let pw = sessionStorage.getItem(SS_KEY) || '';
    let data = { proposals: [], events: [] };
    let tab = 'pending';
    let busy = false;

    const TABS = [
        ['pending', 'En attente'], ['history', 'Historique'], ['repeat', 'Répétables'],
        ['score', 'Score'], ['y2026', 'Cases 2026']
    ];
    const EXTRA_CHOICES = [[1, 'Mineure +1'], [2, 'Notable +2'], [3, 'Exceptionnelle +3'], [5, 'Majeure +5']];

    // ---------- API ----------
    async function rpc(fn, args = {}) {
        const { data: d, error } = await sb.rpc(fn, { p_password: pw, ...args });
        if (error) throw error;
        return d;
    }
    const isAuthError = (e) => e && (e.code === '28000' || /mot de passe/i.test(e.message || ''));

    async function loadData() {
        data = await rpc('bingo_admin_list');
    }

    // ---------- Ouverture / fermeture ----------
    function show(id, on) { $(id).classList.toggle('hidden', !on); }

    async function openAdmin() {
        if (pw) {
            try { await loadData(); showPanel(); return; }
            catch (e) { if (!isAuthError(e)) { toast('Erreur : ' + e.message, 'error'); return; } pw = ''; sessionStorage.removeItem(SS_KEY); }
        }
        $('#admin-login-err').classList.add('hidden');
        $('#admin-pw').value = '';
        show('#admin-login', true);
        setTimeout(() => $('#admin-pw').focus(), 50);
    }

    async function onLogin(ev) {
        ev.preventDefault();
        const attempt = $('#admin-pw').value;
        const err = $('#admin-login-err');
        try {
            pw = attempt;
            await loadData();
            sessionStorage.setItem(SS_KEY, pw);
            show('#admin-login', false);
            showPanel();
        } catch (e) {
            pw = '';
            err.textContent = isAuthError(e) ? 'Mot de passe incorrect.' : 'Erreur : ' + (e.message || 'réseau');
            err.classList.remove('hidden');
        }
    }

    function showPanel() { show('#admin-panel', true); render(); }
    function closeAll() { show('#admin-panel', false); show('#admin-login', false); }
    function logout() { pw = ''; sessionStorage.removeItem(SS_KEY); closeAll(); toast('Déconnecté.', 'info'); }

    // ---------- Calcul d'aperçu des points (le serveur reste l'autorité) ----------
    function preview(p) {
        const cell = state.cells.find((c) => c.id === p.cell_id);
        if (!cell) return 0;
        const prior = data.events.filter((e) => e.kind === 'cell' && e.cell_id === cell.id).length;
        if (p.kind === 'bonus') return cell.bonus_points;
        if (cell.year === 2026) return 1;
        if (prior > 0 && cell.repeatable) return 2;
        return B.DIFF_POINTS[cell.difficulty];
    }
    const extraUsed = () => data.events.filter((e) => e.kind === 'extra').reduce((s, e) => s + e.points, 0);
    const totalScore = () => data.events.reduce((s, e) => s + e.points, 0);

    // ---------- Rendu ----------
    function render() {
        const pend = data.proposals.filter((p) => p.status === 'pending');
        $('#admin-summary').textContent = `Score : ${totalScore()} / ${B.GOAL} pts · ${pend.length} proposition${pend.length > 1 ? 's' : ''} en attente`;
        $('#admin-tabs').innerHTML = TABS.map(([k, l]) =>
            `<button type="button" data-tab="${k}" class="admin-tab ${tab === k ? 'active' : 'bg-darkbg text-gray-400 hover:text-white border border-darkborder'} px-3.5 py-1.5 rounded-lg text-sm font-semibold whitespace-nowrap">${l}${k === 'pending' && pend.length ? ` <span class="ml-1 px-1.5 rounded-full bg-amber-500 text-black text-[11px]">${pend.length}</span>` : ''}</button>`).join('');
        const views = { pending: viewPending, history: viewHistory, repeat: viewRepeat, score: viewScore, y2026: view2026 };
        $('#admin-body').innerHTML = views[tab]();
    }

    const empty = (t) => `<div class="text-center text-sm text-gray-500 py-10">${t}</div>`;
    const chip = (t, cls) => `<span class="px-2 py-0.5 rounded-md border text-[11px] font-bold ${cls}">${t}</span>`;

    function proposalTitle(p) {
        if (p.kind === 'extra') return esc(p.text);
        return esc(p.cell_label || 'Case supprimée');
    }
    function kindChip(p) {
        if (p.kind === 'extra') return chip('Action supplémentaire', 'bg-purple-500/15 text-purple-300 border-purple-500/30');
        if (p.kind === 'bonus') {
            const c = state.cells.find((x) => x.id === p.cell_id);
            return chip('★ Bonus' + (c && c.bonus_label ? ' : ' + esc(c.bonus_label) : ''), 'bg-amber-500/15 text-amber-300 border-amber-500/30');
        }
        return chip('Case', 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30');
    }

    const authorChip = (p) => p.author ? chip('👤 ' + esc(p.author), 'bg-sky-500/15 text-sky-300 border-sky-500/30') : '';

    function viewPending() {
        const list = data.proposals.filter((p) => p.status === 'pending').reverse();
        const cap = `<div class="text-xs text-gray-400 mb-3">Actions supplémentaires : ${extraUsed()} / ${EXTRA_CAP} pts utilisés (plafond automatique)</div>`;
        if (!list.length) return cap + empty('Aucune proposition en attente 🎉');
        return cap + list.map((p) => `
            <div class="bg-darkbg border border-darkborder rounded-xl p-3.5 mb-2.5" data-id="${p.id}">
                <div class="flex flex-wrap items-center gap-2 mb-1.5">${authorChip(p)}${kindChip(p)}<span class="text-[11px] text-gray-500">${fmtDate(p.created_at)}</span></div>
                <div class="text-sm text-gray-100 leading-snug">${proposalTitle(p)}</div>
                <div class="mt-3 flex flex-wrap items-center gap-2">
                    ${p.kind === 'extra'
                        ? `<select data-points class="rounded-lg bg-darkcard border border-darkborder text-sm text-gray-100 px-2.5 py-1.5">${EXTRA_CHOICES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`
                        : `<span class="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-sm font-extrabold">+${preview(p)} pts</span>`}
                    <span class="flex-1"></span>
                    <button type="button" data-act="reject" class="px-3.5 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/40 text-rose-300 border border-rose-500/40 text-sm font-semibold transition">Refuser</button>
                    <button type="button" data-act="accept" class="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold transition">Accepter</button>
                </div>
            </div>`).join('');
    }

    function viewHistory() {
        const list = data.proposals.filter((p) => p.status !== 'pending')
            .sort((a, b) => new Date(b.decided_at || b.created_at) - new Date(a.decided_at || a.created_at));
        if (!list.length) return empty('Aucune décision pour le moment.');
        const st = {
            accepted: chip('Acceptée', 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'),
            rejected: chip('Refusée', 'bg-rose-500/15 text-rose-300 border-rose-500/30'),
            cancelled: chip('Annulée', 'bg-gray-500/15 text-gray-300 border-gray-500/30')
        };
        return list.map((p) => {
            const ev = data.events.find((e) => e.proposal_id === p.id);
            return `
            <div class="bg-darkbg border border-darkborder rounded-xl p-3.5 mb-2.5 flex items-start justify-between gap-3">
                <div class="min-w-0">
                    <div class="flex flex-wrap items-center gap-2 mb-1.5">${st[p.status]}${authorChip(p)}${kindChip(p)}</div>
                    <div class="text-sm text-gray-100 leading-snug">${proposalTitle(p)}</div>
                    <div class="text-[11px] text-gray-500 mt-1">Proposée le ${fmtDate(p.created_at)}${p.decided_at ? ` · traitée le ${fmtDate(p.decided_at)}` : ''}</div>
                </div>
                <div class="shrink-0 flex flex-col items-end gap-1.5">
                    ${p.status === 'accepted' ? `<span class="text-sm font-extrabold text-emerald-300">+${p.points} pts</span>` : '<span class="text-sm font-bold text-gray-500">0 pt</span>'}
                    ${ev ? `<button type="button" data-undo="${ev.id}" class="text-[11px] text-gray-400 hover:text-rose-300 underline">Annuler</button>` : ''}
                </div>
            </div>`;
        }).join('');
    }

    function viewRepeat() {
        const cells = state.cells.filter((c) => c.repeatable);
        if (!cells.length) return empty('Aucune case répétable.');
        return cells.map((c) => {
            const evs = data.events.filter((e) => e.kind === 'cell' && e.cell_id === c.id);
            const pts = evs.reduce((s, e) => s + e.points, 0);
            return `
            <div class="bg-darkbg border border-darkborder rounded-xl p-3.5 mb-2.5 flex items-center justify-between gap-3">
                <div class="text-sm text-gray-100 leading-snug min-w-0">${esc(c.label)}</div>
                <div class="shrink-0 text-right">
                    <div class="text-2xl font-extrabold text-emerald-300 leading-none">×${evs.length}</div>
                    <div class="text-[11px] text-gray-400 mt-1">${pts} pts</div>
                </div>
            </div>`;
        }).join('');
    }

    function viewScore() {
        const sums = {};
        for (const e of data.events) {
            const s = sums[e.category] || (sums[e.category] = { n: 0, pts: 0 });
            s.n++; s.pts += e.points;
        }
        const rows = Object.keys(CATEGORY_LABEL).map((k) => {
            const s = sums[k] || { n: 0, pts: 0 };
            return `<div class="flex items-center justify-between py-1.5 border-b border-darkborder/60 text-sm"><span class="text-gray-300">${CATEGORY_LABEL[k]}${k === 'extra' ? ` <span class="text-gray-500">(plafond ${EXTRA_CAP})</span>` : ''}</span><span class="text-gray-400">${s.n} × · <b class="text-white">${s.pts} pts</b></span></div>`;
        }).join('');
        const evs = data.events.map((e) => `
            <div class="flex items-start justify-between gap-3 py-1.5 border-b border-darkborder/40 text-xs">
                <span class="text-gray-300 min-w-0">${esc(e.label)}<span class="block text-gray-600">${fmtDate(e.created_at)}</span></span>
                <b class="text-emerald-300 shrink-0">+${e.points}</b>
            </div>`).join('');
        return `
            <div class="text-center mb-4"><div class="text-5xl font-extrabold text-emerald-400">${totalScore()}<span class="text-2xl text-gray-500"> / ${B.GOAL}</span></div><div class="text-xs text-gray-400 mt-1">Score global (somme des événements acceptés)</div></div>
            <div class="mb-5">${rows}</div>
            <h3 class="text-sm font-bold text-white mb-1">Points par événement</h3>
            ${evs || empty('Aucun événement.')}`;
    }

    function view2026() {
        const cells = state.cells.filter((c) => c.year === 2026);
        return `
            <form id="form-2026" class="flex flex-col sm:flex-row gap-2 mb-4">
                <input id="input-2026" type="text" maxlength="200" placeholder="Intitulé d'une case du Bingo 2026 (+1 pt)" class="flex-1 rounded-xl bg-darkbg border border-darkborder focus:border-indigo-500 focus:outline-none px-3.5 py-2.5 text-sm text-gray-100" required>
                <button type="submit" class="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold transition">Ajouter</button>
            </form>
            ${cells.length ? cells.map((c) => `
                <div class="bg-darkbg border border-dashed border-amber-400/50 rounded-xl p-3 mb-2 flex items-center justify-between gap-3">
                    <span class="text-sm ${c.done_2026 ? 'text-gray-500' : 'text-gray-100'}">${esc(c.label)}${c.done_2026 ? ' <span class="text-[11px]">(faite en 2026)</span>' : ''}</span>
                    <button type="button" data-del2026="${c.id}" class="text-xs text-gray-400 hover:text-rose-300 underline shrink-0">Supprimer</button>
                </div>`).join('') : empty('Aucune case 2026 pour le moment.')}`;
    }

    // ---------- Actions ----------
    async function run(fn, okMsg) {
        if (busy) return;
        busy = true;
        try {
            const r = await fn();
            await loadData();
            await B.refresh();
            render();
            if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'success');
        } catch (e) {
            console.error(e);
            if (isAuthError(e)) { logout(); toast('Session expirée.', 'error'); }
            else toast(e.message || 'Erreur', 'error');
        } finally { busy = false; }
    }

    function onPanelClick(ev) {
        const tabBtn = ev.target.closest('[data-tab]');
        if (tabBtn) { tab = tabBtn.dataset.tab; render(); return; }

        const act = ev.target.closest('[data-act]');
        if (act) {
            const box = act.closest('[data-id]');
            const id = box.dataset.id, accept = act.dataset.act === 'accept';
            const sel = box.querySelector('[data-points]');
            run(() => rpc('bingo_admin_decide', { p_id: id, p_accept: accept, p_points: sel ? Number(sel.value) : null }),
                (r) => !accept ? 'Proposition refusée.' : `Acceptée : +${r.points} pts${r.capped ? ' (plafonné)' : ''}`);
            return;
        }
        const undo = ev.target.closest('[data-undo]');
        if (undo && confirm('Annuler cette validation ? Les points seront retirés.')) {
            run(() => rpc('bingo_admin_undo', { p_event_id: undo.dataset.undo }), 'Validation annulée.');
            return;
        }
        const del = ev.target.closest('[data-del2026]');
        if (del && confirm('Supprimer cette case 2026 ?')) {
            run(() => rpc('bingo_admin_delete_cell_2026', { p_id: Number(del.dataset.del2026) }), 'Case supprimée.');
        }
    }

    function onPanelSubmit(ev) {
        if (ev.target.id !== 'form-2026') return;
        ev.preventDefault();
        const label = $('#input-2026').value.trim();
        run(() => rpc('bingo_admin_add_cell_2026', { p_label: label }), 'Case 2026 ajoutée.');
    }

    // ---------- Événements ----------
    $('#btn-admin').addEventListener('click', openAdmin);
    $('#admin-login-form').addEventListener('submit', onLogin);
    $('#admin-logout').addEventListener('click', logout);
    $('#admin-body').addEventListener('click', onPanelClick);
    $('#admin-body').addEventListener('submit', onPanelSubmit);
    $('#admin-tabs').addEventListener('click', onPanelClick);
    document.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', closeAll));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAll(); });

    // Synchronisation : quand le public change, le panneau (s'il est ouvert) se met à jour
    document.addEventListener('bingo:updated', async () => {
        if ($('#admin-panel').classList.contains('hidden') || busy) return;
        try { await loadData(); render(); } catch (e) { /* ignore */ }
    });
})();
