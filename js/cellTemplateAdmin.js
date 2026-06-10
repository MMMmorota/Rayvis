/**
 * ============================================
 * セルテンプレート Admin UI + コンソールヘルパー
 * ============================================
 * admin.html のデザイン設定モーダル内に統合
 */

import { db } from "./config.js";
import { seedAllTemplates, loadAllTemplates, saveTemplate, createCustomTemplate, PRESET_TEMPLATES } from "./cellTemplates.js";
import { doc, updateDoc, getDoc, setDoc, collection, getDocs, query, where, writeBatch } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";

// ============================================
// 状態
// ============================================
let loadedTemplates = {};
let selectedTemplateId = "default";
let applyMode = "all"; // "all" | "round" | "pick"
let selectedRounds = new Set(); // { "WINNERS_1", "LOSERS_2", ... }
let pickedMatchIds = new Set(); // { "docId1", "docId2", ... }
let isPickMode = false;

// ============================================
// 初期化
// ============================================
async function init() {
    await loadTemplatesData();
    buildTemplateGrid();
    updatePreview();

    // 現在のseedのテンプレートIDを反映
    const seedId = getCurrentSeedId();
    if (seedId) {
        try {
            const snap = await getDoc(doc(db, "seeds", seedId));
            if (snap.exists()) {
                const id = snap.data().cellTemplateId || "default";
                selectedTemplateId = id;
                highlightSelected(id);
                updatePreview();
            }
        } catch (e) { /* ignore */ }
    }
}

function getCurrentSeedId() {
    // tourney.jsのcurrentSeedIdがwindowに公開されている場合
    if (window.currentSeedId) return window.currentSeedId;
    // DOMからアクティブなseedタブのIDを抽出 (seed-btn-{id} 形式)
    const active = document.querySelector('.seed-tab.active');
    if (active && active.id && active.id.startsWith('seed-btn-')) {
        return active.id.replace('seed-btn-', '');
    }
    return null;
}

async function loadTemplatesData() {
    try {
        const snap = await getDocs(collection(db, "cellTemplates"));
        loadedTemplates = {};
        snap.forEach(d => { loadedTemplates[d.id] = { id: d.id, ...d.data() }; });
    } catch (e) {
        console.warn("テンプレート読み込み失敗、ローカルプリセット使用");
    }
    // プリセットで補完
    Object.entries(PRESET_TEMPLATES).forEach(([id, tmpl]) => {
        if (!loadedTemplates[id]) loadedTemplates[id] = tmpl;
    });
    // 右クリックメニューなど他モジュールからも参照できるようグローバル公開
    window._cellTemplatePresets = loadedTemplates;
}

// ============================================
// テンプレートグリッド生成
// ============================================
function buildTemplateGrid() {
    const grid = document.getElementById('cell-template-grid');
    if (!grid) return;

    const sorted = Object.values(loadedTemplates)
        .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));

    grid.innerHTML = sorted.map(tmpl => {
        const c = tmpl.colors || {};
        const bg = c.bgGradient || c.bgColor || '#1a1a1d';
        const border = `${c.borderWidth || 1}px solid ${c.borderColor || '#444'}`;
        const shadow = c.shadowBlur ? `0 0 ${c.shadowBlur}px ${c.shadowColor || 'transparent'}` : 'none';
        const anim = tmpl.animation?.preset || 'none';
        const animBadge = anim !== 'none'
            ? `<span style="position:absolute;top:3px;right:5px;font-size:8px;padding:1px 4px;background:${c.accentColor || '#888'}33;color:${c.accentColor || '#888'};border-radius:2px;">${anim}</span>`
            : '';
        // 派手テンプレ ⚠ マーク
        const heavyBadge = tmpl.heavy
            ? `<span title="描画が重い。多用すると動作が遅くなる場合があります" style="position:absolute;top:3px;left:5px;font-size:9px;padding:1px 4px;background:#ffb34722;color:#ffb347;border:1px solid #ffb34755;border-radius:2px;font-weight:bold;">⚠</span>`
            : '';

        return `
            <div class="ctp-option ${tmpl.id === selectedTemplateId ? 'selected' : ''}"
                 data-id="${tmpl.id}"
                 onclick="window.cellTplUI.select('${tmpl.id}')"
                 style="position:relative; padding:10px; background:#111; border:2px solid ${tmpl.id === selectedTemplateId ? '#9147ff' : '#333'}; border-radius:6px; cursor:pointer; transition:border-color 0.15s;">
                ${heavyBadge}${animBadge}
                <div style="width:100%; height:32px; border-radius:4px; background:${bg}; border:${border}; box-shadow:${shadow}; margin-bottom:6px;"></div>
                <div style="font-size:11px; color:#ccc; text-align:center; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${tmpl.name || tmpl.id}</div>
            </div>
        `;
    }).join('');
}

function highlightSelected(id) {
    document.querySelectorAll('.ctp-option').forEach(el => {
        const isSelected = el.dataset.id === id;
        el.classList.toggle('selected', isSelected);
        el.style.borderColor = isSelected ? '#9147ff' : '#333';
    });
}

// ============================================
// プレビュー更新
// ============================================
function updatePreview() {
    const tmpl = loadedTemplates[selectedTemplateId] || PRESET_TEMPLATES["default"];
    const c = tmpl.colors || {};

    const card = document.getElementById('ctp-preview-card');
    if (!card) return;

    card.style.background = c.bgGradient || c.bgColor || '#1a1a1d';
    card.style.border = `${c.borderWidth || 1}px solid ${c.borderColor || '#444'}`;
    card.style.borderRadius = (c.borderRadius || 6) + 'px';
    card.style.boxShadow = c.shadowBlur ? `0 0 ${c.shadowBlur}px ${c.shadowColor || 'transparent'}` : 'none';

    const p1 = document.getElementById('ctp-pv-p1');
    const s1 = document.getElementById('ctp-pv-s1');
    const p2 = document.getElementById('ctp-pv-p2');
    const s2 = document.getElementById('ctp-pv-s2');
    const div = document.getElementById('ctp-pv-div');

    if (p1) p1.style.color = c.textColor || '#ccc';
    if (s1) s1.style.color = c.scoreColor || '#888';
    if (p2) p2.style.color = c.winnerTextColor || '#00e676';
    if (s2) s2.style.color = c.winnerScoreColor || '#00e676';
    if (div) div.style.background = c.dividerColor || '#2a2a2d';

    const badge = document.getElementById('ctp-anim-badge');
    const anim = tmpl.animation?.preset || 'none';
    if (badge) badge.textContent = anim !== 'none' ? `アニメーション: ${anim}` : '';
}

// ============================================
// 色カスタマイズ
// ============================================
function buildColorGrid() {
    const grid = document.getElementById('ctp-color-grid');
    if (!grid) return;

    const tmpl = loadedTemplates[selectedTemplateId] || PRESET_TEMPLATES["default"];
    const c = tmpl.colors || {};

    const fields = [
        { key: 'bgColor', label: '背景色' },
        { key: 'borderColor', label: '枠線色' },
        { key: 'textColor', label: '名前色' },
        { key: 'scoreColor', label: 'スコア色' },
        { key: 'winnerTextColor', label: '勝者名色' },
        { key: 'winnerScoreColor', label: '勝者スコア色' },
        { key: 'winBarColor', label: '勝者バー色' },
        { key: 'accentColor', label: 'アクセント色' },
        { key: 'shadowColor', label: '影の色' },
        { key: 'dividerColor', label: '区切り線色' },
    ];

    grid.innerHTML = fields.map(f => {
        const val = c[f.key] || '#444444';
        const hex = toHex(val);
        return `
            <div style="display:flex; align-items:center; gap:6px;">
                <input type="color" value="${hex}" data-key="${f.key}" onchange="window.cellTplUI.onColorChange(this)" style="width:28px; height:22px; border:1px solid #555; border-radius:3px; background:none; cursor:pointer; padding:0;">
                <label style="font-size:10px; color:#888;">${f.label}</label>
            </div>
        `;
    }).join('');
}

function toHex(color) {
    if (!color || color === 'transparent') return '#000000';
    if (color.startsWith('#') && color.length <= 7) return color.padEnd(7, '0');
    try {
        const c = document.createElement('canvas');
        c.width = c.height = 1;
        const ctx = c.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
        return '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
    } catch { return '#444444'; }
}

// ============================================
// 派手テンプレ適用前の警告 (heavy:true テンプレ用)
// 一度「今後表示しない」を選ぶと localStorage に記録され以降スキップ
// ============================================
const HEAVY_SUPPRESS_KEY = "rayvis_dismiss_heavy_warning";

function isHeavyTemplate(tmplId) {
    const t = loadedTemplates[tmplId] || PRESET_TEMPLATES[tmplId];
    return !!(t && t.heavy);
}

function countTargetsForApply() {
    const all = getAllCurrentMatches();
    if (applyMode === 'all')   return all.length;
    if (applyMode === 'round') return all.filter(m => selectedRounds.has(`${m.bracketType}_${m.round}`)).length;
    if (applyMode === 'pick')  return pickedMatchIds.size;
    return 0;
}

function confirmHeavyTemplate(tmplId, targetCount) {
    // 抑止済みなら即 true
    try { if (localStorage.getItem(HEAVY_SUPPRESS_KEY) === "1") return Promise.resolve(true); } catch {}

    const modal = document.getElementById('heavy-template-modal');
    if (!modal) return Promise.resolve(true); // ダイアログ未配備なら素通し

    const t = loadedTemplates[tmplId] || PRESET_TEMPLATES[tmplId] || { name: tmplId };
    document.getElementById('heavy-tpl-name').textContent = t.name || tmplId;
    document.getElementById('heavy-tpl-count-num').textContent = targetCount;
    const sup = document.getElementById('heavy-tpl-suppress');
    if (sup) sup.checked = false;
    modal.style.display = 'flex';

    return new Promise(resolve => {
        const cleanup = () => {
            modal.style.display = 'none';
            document.getElementById('heavy-tpl-confirm').onclick = null;
            document.getElementById('heavy-tpl-cancel').onclick = null;
            modal.onclick = null;
        };
        document.getElementById('heavy-tpl-confirm').onclick = () => {
            if (sup && sup.checked) {
                try { localStorage.setItem(HEAVY_SUPPRESS_KEY, "1"); } catch {}
            }
            cleanup(); resolve(true);
        };
        document.getElementById('heavy-tpl-cancel').onclick = () => { cleanup(); resolve(false); };
        modal.onclick = (e) => { if (e.target === modal) { cleanup(); resolve(false); } };
    });
}

// ============================================
// ステータス表示
// ============================================
function showStatus(msg, isError) {
    const el = document.getElementById('ctp-status');
    if (!el) return;
    el.textContent = msg;
    el.style.color = isError ? '#ff6b6b' : '#4caf50';
    clearTimeout(el._timer);
    el._timer = setTimeout(() => { el.textContent = ''; }, 4000);
}

// ============================================
// 公開API（window.cellTplUI）
// ============================================
window.cellTplUI = {
    select(id) {
        selectedTemplateId = id;
        highlightSelected(id);
        updatePreview();
        const grid = document.getElementById('ctp-color-grid');
        if (grid && grid.style.display === 'grid') buildColorGrid();
    },

    toggleColors() {
        const grid = document.getElementById('ctp-color-grid');
        const btn = document.getElementById('ctp-toggle-colors');
        if (!grid) return;
        const opening = grid.style.display !== 'grid';
        grid.style.display = opening ? 'grid' : 'none';
        if (btn) btn.textContent = opening ? '🎨 色をカスタマイズ ▴' : '🎨 色をカスタマイズ ▾';
        if (opening) buildColorGrid();
    },

    onColorChange(input) {
        const key = input.dataset.key;
        const val = input.value;
        if (!loadedTemplates[selectedTemplateId]) {
            loadedTemplates[selectedTemplateId] = structuredClone(PRESET_TEMPLATES[selectedTemplateId] || PRESET_TEMPLATES["default"]);
        }
        if (!loadedTemplates[selectedTemplateId].colors) loadedTemplates[selectedTemplateId].colors = {};
        loadedTemplates[selectedTemplateId].colors[key] = val;
        updatePreview();
    },

    // ★適用モード切替
    setApplyMode(mode) {
        applyMode = mode;
        // ボタンハイライト
        document.querySelectorAll('#ctp-apply-mode .ctp-mode-btn').forEach(btn => {
            const isActive = btn.dataset.mode === mode;
            btn.style.background = isActive ? '#444' : '#222';
            btn.style.borderColor = isActive ? '#666' : '#444';
            btn.style.color = isActive ? '#ccc' : '#888';
            btn.classList.toggle('active', isActive);
        });
        // パネル表示切替
        const roundPanel = document.getElementById('ctp-round-panel');
        const pickPanel = document.getElementById('ctp-pick-panel');
        if (roundPanel) roundPanel.style.display = mode === 'round' ? 'block' : 'none';
        if (pickPanel) pickPanel.style.display = mode === 'pick' ? 'block' : 'none';
        
        if (mode === 'round') buildRoundChips();
        if (mode === 'pick') enablePickMode();
        else disablePickMode();
    },

    // ★ラウンドチップ選択トグル
    toggleRound(key) {
        if (selectedRounds.has(key)) selectedRounds.delete(key);
        else selectedRounds.add(key);
        // チップ見た目更新
        document.querySelectorAll('#ctp-round-chips .round-chip').forEach(chip => {
            const active = selectedRounds.has(chip.dataset.key);
            chip.style.background = active ? '#9147ff33' : '#2a2a2a';
            chip.style.borderColor = active ? '#9147ff' : '#444';
            chip.style.color = active ? '#bf94ff' : '#888';
        });
    },

    // ★セル選択のクリア
    clearPicks() {
        pickedMatchIds.clear();
        document.querySelectorAll('.match-card.ctp-picked').forEach(el => el.classList.remove('ctp-picked'));
        updatePickCount();
    },

    // ★統合適用ボタン
    async applyTemplate() {
        const seedId = getCurrentSeedId();
        if (!seedId) { showStatus('❌ 大会が選択されていません', true); return; }

        // 派手テンプレ警告 (適用前)
        if (isHeavyTemplate(selectedTemplateId)) {
            // 適用前バリデーション (target 0 ならカウントは 0 → 後段のチェックでエラー化)
            const cnt = countTargetsForApply();
            const ok = await confirmHeavyTemplate(selectedTemplateId, cnt);
            if (!ok) { showStatus('適用をキャンセルしました'); return; }
        }

        try {
            if (applyMode === 'all') {
                // 大会全体（seedに設定）
                await updateDoc(doc(db, "seeds", seedId), { cellTemplateId: selectedTemplateId });
                showStatus('✅ 大会全体に適用しました');
                document.dispatchEvent(new CustomEvent('cellTemplateChanged'));
            } else if (applyMode === 'round') {
                if (selectedRounds.size === 0) { showStatus('❌ ラウンドを選択してください', true); return; }
                await applyToRounds(seedId, selectedTemplateId);
            } else if (applyMode === 'pick') {
                if (pickedMatchIds.size === 0) { showStatus('❌ セルを選択してください', true); return; }
                await applyToPicks(selectedTemplateId);
            }
        } catch (e) {
            showStatus('❌ 適用失敗: ' + e.message, true);
        }
    },

    // ★統合リセットボタン
    async resetTemplate() {
        const seedId = getCurrentSeedId();
        if (!seedId) { showStatus('❌ 大会が選択されていません', true); return; }

        try {
            if (applyMode === 'all') {
                await updateDoc(doc(db, "seeds", seedId), { cellTemplateId: "default" });
                // さらに全matchのcellTemplateIdもクリア
                await clearAllMatchTemplates(seedId);
                selectedTemplateId = "default";
                highlightSelected("default");
                updatePreview();
                showStatus('✅ 全体リセットしました');
                document.dispatchEvent(new CustomEvent('cellTemplateChanged'));
            } else if (applyMode === 'round') {
                if (selectedRounds.size === 0) { showStatus('❌ ラウンドを選択してください', true); return; }
                await applyToRounds(seedId, null); // null=クリア
            } else if (applyMode === 'pick') {
                if (pickedMatchIds.size === 0) { showStatus('❌ セルを選択してください', true); return; }
                await applyToPicks(null); // null=クリア
            }
        } catch (e) {
            showStatus('❌ リセット失敗: ' + e.message, true);
        }
    },

    // 旧API互換
    async applyToSeed() { applyMode = 'all'; await this.applyTemplate(); },
    async resetSeed() { applyMode = 'all'; await this.resetTemplate(); },

    async seedPresets() {
        showStatus('📦 プリセット書き込み中...');
        try {
            await seedAllTemplates(db);
            await loadTemplatesData();
            buildTemplateGrid();
            showStatus('✅ プリセット投入完了！');
        } catch (e) {
            showStatus('❌ 失敗: ' + e.message, true);
        }
    },

    // 外部から派手テンプレ警告を呼び出す用 (例: 右クリックメニュー)
    // templateId が heavy:true なら確認ダイアログを表示し、true/false を返す
    async confirmHeavyIfNeeded(templateId, count = 1) {
        if (!isHeavyTemplate(templateId)) return true;
        return await confirmHeavyTemplate(templateId, count);
    },

    isHeavy(templateId) {
        return isHeavyTemplate(templateId);
    }
};

// ============================================
// ラウンド指定の適用
// ============================================
function buildRoundChips() {
    const container = document.getElementById('ctp-round-chips');
    if (!container) return;
    
    // 現在のmatchデータからラウンド一覧を取得
    const matches = getAllCurrentMatches();
    const roundSet = new Map(); // "WINNERS_1" => "Winners R1"
    
    matches.forEach(m => {
        const key = `${m.bracketType}_${m.round}`;
        if (!roundSet.has(key)) {
            const label = m.bracketType === 'FINAL' 
                ? (m.round >= 1000 ? 'GF Reset' : 'Grand Final')
                : `${m.bracketType.charAt(0)}${m.bracketType.slice(1).toLowerCase()} R${m.round}`;
            roundSet.set(key, label);
        }
    });
    
    // ソート: WINNERS → LOSERS → FINAL, ラウンド順
    const order = { WINNERS: 0, LOSERS: 1, FINAL: 2 };
    const sorted = [...roundSet.entries()].sort((a, b) => {
        const [tA, rA] = a[0].split('_');
        const [tB, rB] = b[0].split('_');
        return (order[tA] || 0) - (order[tB] || 0) || parseInt(rA) - parseInt(rB);
    });
    
    container.innerHTML = sorted.map(([key, label]) => {
        const active = selectedRounds.has(key);
        return `<div class="round-chip" data-key="${key}" onclick="window.cellTplUI.toggleRound('${key}')" 
            style="padding:3px 8px; background:${active ? '#9147ff33' : '#2a2a2a'}; border:1px solid ${active ? '#9147ff' : '#444'}; border-radius:3px; color:${active ? '#bf94ff' : '#888'}; font-size:10px; cursor:pointer; user-select:none;">
            ${label}
        </div>`;
    }).join('');
}

async function applyToRounds(seedId, templateId) {
    const matches = getAllCurrentMatches();
    const targets = matches.filter(m => selectedRounds.has(`${m.bracketType}_${m.round}`));
    
    if (targets.length === 0) { showStatus('❌ 対象のセルが見つかりません', true); return; }
    
    const batch = writeBatch(db);
    targets.forEach(m => {
        batch.update(doc(db, "matches", m.docId), { 
            cellTemplateId: templateId, 
            cellTheme: null 
        });
    });
    await batch.commit();
    showStatus(`✅ ${targets.length}セルに適用しました`);
}

// ============================================
// セル選択モード
// ============================================
function enablePickMode() {
    isPickMode = true;
    document.body.classList.add('ctp-pick-mode');
    
    // セルクリックハンドラ登録
    document.querySelectorAll('.match-card').forEach(card => {
        card._ctpClickHandler = (e) => {
            if (!isPickMode) return;
            e.preventDefault();
            e.stopPropagation();
            const docId = card.id?.replace('card-', '');
            if (!docId) return;
            if (pickedMatchIds.has(docId)) {
                pickedMatchIds.delete(docId);
                card.classList.remove('ctp-picked');
            } else {
                pickedMatchIds.add(docId);
                card.classList.add('ctp-picked');
            }
            updatePickCount();
        };
        card.addEventListener('click', card._ctpClickHandler, true);
    });
}

function disablePickMode() {
    isPickMode = false;
    document.body.classList.remove('ctp-pick-mode');
    document.querySelectorAll('.match-card').forEach(card => {
        if (card._ctpClickHandler) {
            card.removeEventListener('click', card._ctpClickHandler, true);
            delete card._ctpClickHandler;
        }
    });
}

function updatePickCount() {
    const el = document.getElementById('ctp-pick-count');
    if (el) el.textContent = `${pickedMatchIds.size} セル選択中`;
}

async function applyToPicks(templateId) {
    if (pickedMatchIds.size === 0) return;
    
    const batch = writeBatch(db);
    pickedMatchIds.forEach(docId => {
        batch.update(doc(db, "matches", docId), { 
            cellTemplateId: templateId, 
            cellTheme: null 
        });
    });
    await batch.commit();
    showStatus(`✅ ${pickedMatchIds.size}セルに適用しました`);
    // 選択解除
    window.cellTplUI.clearPicks();
}

async function clearAllMatchTemplates(seedId) {
    const q = query(collection(db, "matches"), where("seedId", "==", seedId));
    const snap = await getDocs(q);
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.forEach(d => {
        if (d.data().cellTemplateId) {
            batch.update(doc(db, "matches", d.id), { cellTemplateId: null, cellTheme: null });
        }
    });
    await batch.commit();
}

// ============================================
// 現在のmatchデータを取得するヘルパー
// ============================================
function getAllCurrentMatches() {
    // tourney.jsのlastMatchesDataにアクセス（windowに公開されている場合）
    if (window.lastMatchesData && window.lastMatchesData.length > 0) {
        return window.lastMatchesData;
    }
    // DOMから取得するフォールバック
    const cards = document.querySelectorAll('.match-card[id^="card-"]');
    const matches = [];
    cards.forEach(card => {
        const docId = card.id.replace('card-', '');
        const bracketType = card.closest('[data-bracket-type]')?.dataset.bracketType || 'WINNERS';
        const round = parseInt(card.closest('[data-round]')?.dataset.round || '1');
        matches.push({ docId, bracketType, round });
    });
    return matches;
}

// ============================================
// コンソールコマンド（従来互換）
// ============================================
window.cellTemplateAdmin = {
    async seedAll() {
        console.log("🎨 プリセット書き込み中...");
        const r = await seedAllTemplates(db);
        console.log(`✅ ${r.filter(x => x.status === 'ok').length}件成功`);
        return r;
    },
    async loadAll() {
        const t = await loadAllTemplates(db);
        console.table(Object.values(t).map(x => ({ id: x.id, name: x.name, animation: x.animation?.preset })));
        return t;
    },
    async assignToSeed(seedId, templateId) {
        await updateDoc(doc(db, "seeds", seedId), { cellTemplateId: templateId });
        console.log(`✅ 割り当て: ${seedId} → ${templateId}`);
    },
    async assignToMatch(matchId, templateId) {
        await updateDoc(doc(db, "matches", matchId), { cellTemplateId: templateId });
        console.log(`✅ 割り当て: ${matchId} → ${templateId}`);
    },
    async createCustom(baseId, overrides = {}) {
        const t = createCustomTemplate(baseId, overrides);
        await saveTemplate(db, t);
        console.log(`✅ カスタム作成: ${t.id}`);
        return t;
    },
    listPresets() {
        Object.values(PRESET_TEMPLATES).forEach(t => console.log(`  ${t.id}: ${t.name}`));
    }
};

// 旧テーマ互換
window.batchApplyTheme = function() {
    console.log("旧テーマは新テンプレートに移行済み。cellTplUI.applyToSeed() を使用してください。");
};

// ============================================
// 起動
// ============================================
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(init, 600));
} else {
    setTimeout(init, 600);
}

// ツリー構造変化に追従: ラウンドチップを再構築し、消えたラウンドの選択を解除
// (tourney.js の matches snapshot で構造変化があった時に発火)
document.addEventListener('matchesStructureChanged', () => {
    // 現存ラウンドキー集合
    const matches = getAllCurrentMatches();
    const liveKeys = new Set(matches.map(m => `${m.bracketType}_${m.round}`));
    // 消えたラウンドキーを selectedRounds から除去 (ゴースト選択を残さない)
    let removed = 0;
    for (const k of [...selectedRounds]) {
        if (!liveKeys.has(k)) { selectedRounds.delete(k); removed++; }
    }
    // ラウンドモード表示中ならチップを即再構築
    const roundPanel = document.getElementById('ctp-round-panel');
    if (roundPanel && roundPanel.style.display === 'block') {
        buildRoundChips();
    }
    // セル選択モードで削除済みセルを参照していたら除去
    const liveDocIds = new Set(matches.map(m => m.docId).filter(Boolean));
    if (liveDocIds.size > 0) {
        for (const id of [...pickedMatchIds]) {
            if (!liveDocIds.has(id)) pickedMatchIds.delete(id);
        }
        updatePickCount();
    }
    if (removed > 0) {
        showStatus(`ツリー変更を検出: ${removed}件の選択を解除しました`);
    }
});

console.log("🎨 セルテンプレートUI読み込み完了");