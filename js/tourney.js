import { collection, onSnapshot, query, orderBy, doc, getDoc, where, writeBatch, updateDoc, getDocs } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";
import { db } from "./config.js";
import * as Logic from "./tourney_logic.js"; 
import * as Importer from "./importer.js"; 

import * as History from "./history.js";
import { applyCellTemplate } from "./cellTemplateRenderer.js";
import { PRESET_TEMPLATES } from "./cellTemplates.js";
import { observeCellVisibility } from "./cellVisibility.js";

// ★インポート自動更新用（ブロック単位）
let autoSyncIntervalId = null;
let autoSyncSeedId = null; // どのブロックの自動更新か

let currentSeedId = null;
let currentSeedData = null;
let unsubscribeMatches = null;
let lastMatchesData = [];
Object.defineProperty(window, 'lastMatchesData', { get() { return lastMatchesData; } });
let currentBracketTab = "WINNERS"; 

// ★一時保存用変数
let tempStandingsData = [];

// ツール状態
let isPaintMode = false;
let isEraserMode = false;
let isThemePaintMode = false;
let selectedStylePreset = null; // { id, type:'theme'|'animation' } or 'default'

// スタイル一括プリセット定義
// スタイル一括パレットは PRESET_TEMPLATES から initStylePresetUI() で自動生成する
// (旧 STYLE_PAINT_PRESETS は廃止 — テンプレ追加に自動追従)

// スケジュール割り当てモード
let isSchedulingMode = false;
let schedulingTargetTime = null;
let pendingScheduleMatches = new Set(); 

// ズーム・パン状態
let zoomScale = 1.0;

// ★Admin側ラウンド範囲
let adminRoundStart = null;
let adminRoundEnd = null;
let adminAllRoundKeys = [];

// タイムピッカー用変数
let currentPickerTime = { h: 0, m: 0 };
let isAnalogMode = false; 
let currentClockMode = 'h'; 

window.addNewSeed = addNewSeed;
window.switchSeed = switchSeed;
window.deleteCurrentSeed = deleteCurrentSeed;
Object.defineProperty(window, 'currentSeedId', { get() { return currentSeedId; } });
window.generateBracket = function() {
    if(!currentSeedId) return alert("シードがありません");
    const n = document.getElementById("player-count").value;
    const t = document.getElementById("bracket-type-select").value;
    const p = document.getElementById("points-to-win").value;
    
    // 第5引数(useSeeding)は削除 or false
    if (confirm("現在のツリーを削除して新規作成しますか？")) {
        if (t === "SWISS") {
            Logic.generateSwissRound1(currentSeedId, parseInt(n), parseInt(p));
        } else {
            Logic.generateBracketLogic(currentSeedId, parseInt(n), parseInt(p), t);
        }
    }
};

window.shuffleSeeds = async function() {
    if(!currentSeedId) return;
    if(!confirm("シード順を再配置しますか？\n(履歴から元に戻せます)")) return;
    
    // 1. 【変更前】の全試合スナップショットを作成
    const oldSnap = History.createSnapshot(lastMatchesData);
    
    // 2. シャッフル処理を実行 (DBの下書きだけが更新される)
    await Logic.shuffleSeedingLogic(currentSeedId);
    
    // 3. シャッフル後のデータを取得
    const q1 = query(collection(db, "matches"), where("seedId", "==", currentSeedId));
    const snap1 = await getDocs(q1);
    const afterShuffleMatches = [];
    snap1.forEach(d => afterShuffleMatches.push({ docId: d.id, ...d.data() }));
    
    // 4. 変更があった試合を公開（次ラウンドへ名前を送る）
    const changedMatches = afterShuffleMatches.filter(m => hasMatchChanged(m));
    if (changedMatches.length > 0) {
        for (const m of changedMatches) {
            await Logic.publishMatchLogic(afterShuffleMatches, m.docId);
        }
    }
    
    // 5. 【公開後】の全試合データをDBから再取得 ← ★ここが重要
    const q2 = query(collection(db, "matches"), where("seedId", "==", currentSeedId));
    const snap2 = await getDocs(q2);
    const finalMatches = [];
    snap2.forEach(d => finalMatches.push({ docId: d.id, ...d.data() }));
    
    // 6. 【変更後】のスナップショットを作成して履歴保存
    const newSnap = History.createSnapshot(finalMatches);
    History.recordBatch(oldSnap, newSnap);
    
    console.log("Undo履歴保存完了:", { oldCount: oldSnap.length, newCount: newSnap.length });
};
window.undo = History.undo;
window.redo = History.redo;

window.generateNextSwissRound = async () => {
    if(!currentSeedId) return;
    if(confirm("現在の結果を確定し、次のラウンドを作成しますか？")) {
        await Logic.generateNextSwissRoundLogic(currentSeedId);
    }
};

// ==========================================
// 2. window.updM (履歴保存の追加)
// ==========================================
window.updM = (id, f, v) => {
    // 現在の状態を取得
    const m = lastMatchesData.find(x => x.docId === id);
    if (!m) return;

    // 現在の値を保持 (履歴用)
    const oldVal = (m[`d_${f}`] !== undefined) ? m[`d_${f}`] : m[f];
    const oldWinner = (m.d_winner !== undefined) ? m.d_winner : m.winner;

    // 更新データ準備
    let newData = { [`d_${f}`]: v };
    let oldData = { [`d_${f}`]: oldVal };

    // --- ここから追加ロジック ---

    // パターンA: 名前を変更した場合
    // -> もしその人が勝者なら、勝者名も連動して変える
    if (f === 'p1' || f === 'p2') {
        const targetName = (f === 'p1') ? m.p1 : m.p2; // 変更前の名前(簡易)
        // 厳密には oldVal と比較
        if (oldWinner === oldVal) {
            newData.d_winner = v;
            oldData.d_winner = oldWinner;
        }
    }

    // パターンB: スコアを手入力で変更した場合
    // -> ★厳密化: スコアを下げて勝利条件を割ったら、勝者を取り消す
    if (f === 'p1Score' || f === 'p2Score') {
        const newScore = parseInt(v) || 0;
        const pts = m.pointsToWin;
        
        // どちらのスコアを操作しているか
        const isP1 = (f === 'p1Score');
        const myName = isP1 ? ((m.d_p1!==undefined)?m.d_p1:m.p1) : ((m.d_p2!==undefined)?m.d_p2:m.p2);

        // 「自分が勝者になっている」かつ「新スコアが勝利条件未満」なら、勝者剥奪
        if (oldWinner === myName && newScore < pts) {
            newData.d_winner = null; // 勝者なしに戻す
            oldData.d_winner = oldWinner;
        }
        
        // (オプション) 逆に手入力で勝利条件を満たしたら勝者にする？
        // -> 誤入力の可能性もあるので、自動勝利付与まではしない方が安全かもですが、
        //    厳密さを求めるならつけても良いです。今回は「剥奪」のみ実装します。
    }

    // 履歴保存 (値が変わった時のみ)
    if (String(oldVal) !== String(v) || newData.d_winner !== undefined) {
        History.record('single', id, oldData, newData);
    }

    // DB更新実行 (Logic側は単純なupdateDocラッパーなので、ここでは直接updateDoc的な処理が必要)
    // Logic.updMLogicは1項目しか受け取れないため、複数項目更新に対応した処理をここで呼びます
    // またはLogic側に汎用update関数を作るかですが、ここでは個別に呼び出します
    
    Logic.updMLogic(id, f, v);
    if (newData.d_winner !== undefined) {
        Logic.setWinLogic(id, newData.d_winner);
    }
};

window.addScore = (id, k, _unusedCur, _unusedTgt, _unusedName) => {
    // 1. メモリ上の最新データを取得
    const m = lastMatchesData.find(x => x.docId === id);
    if (!m) return;

    // 2. キーに対応するスコアと名前を特定
    const pkScore = (k === "p1") ? "p1Score" : "p2Score";
    const pkName = (k === "p1") ? "p1" : "p2";
    
    // 下書き(d_)があればそちら、なければ本番の値を使う
    const cur = (m[`d_${pkScore}`] !== undefined) ? m[`d_${pkScore}`] : (m[pkScore] || 0);
    const name = (m[`d_${pkName}`] !== undefined) ? m[`d_${pkName}`] : (m[pkName] || "");
    const tgt = m.pointsToWin;

    // 3. 計算
    const ns = parseInt(cur) + 1;
    const fieldScore = `d_${pkScore}`;
    
    const newData = { [fieldScore]: ns };
    const oldData = { [fieldScore]: parseInt(cur) };
    
    // 現在の勝者
    const currentWinner = (m.d_winner !== undefined) ? m.d_winner : m.winner;
    
    // 勝利条件に達したら勝者もセット
    if (ns >= tgt) {
        newData.d_winner = name;
        oldData.d_winner = currentWinner;
    }
    
    History.record('single', id, oldData, newData);
    
    // Logic側には計算の起点となる「最新のcur」を渡す
    Logic.addScoreLogic(id, k, cur, tgt, name);
};
window.setWin = (id, n) => { Logic.setWinLogic(id, n); };
window.updateZoom = (v) => { 
    zoomScale = parseFloat(v);
    document.getElementById("bracket-tree").style.transform = `scale(${zoomScale})`; 
};

window.renameCurrentSeed = async () => {
    if(!currentSeedId || !currentSeedData) return;
    const newName = prompt("大会名を変更:", currentSeedData.name);
    if(newName && newName.trim() !== "") {
        await Logic.updateSeedNameLogic(currentSeedId, newName.trim());
    }
};

window.resetMatch = async (docId) => {
    const resetData = { d_p1Score: 0, d_p2Score: 0, d_winner: null };
    const batch = writeBatch(db);
    batch.update(doc(db, "matches", docId), resetData);
    await batch.commit();
};

window.toggleLiveMatch = async (docId) => {
    // Firestore操作用
    const { doc, writeBatch, setDoc } = await import("https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js");
    const { db } = await import("./config.js");

    const batch = writeBatch(db);
    
    // 1. クリックした試合以外の「実況中」を全てOFFにする (重複防止)
    lastMatchesData.forEach(m => {
        if (m.isLive && m.docId !== docId) {
            batch.update(doc(db, "matches", m.docId), { isLive: false });
        }
    });

    // 2. クリックした試合の状態を反転させる (ON <-> OFF)
    const target = lastMatchesData.find(m => m.docId === docId);
    const isTurningOn = !(target && target.isLive); // これからONになるならtrue
    
    batch.update(doc(db, "matches", docId), { isLive: isTurningOn });

    // 3. Viewer向けの設定(appSettings)も同時に更新する
    // ONならそのIDを、OFFならnull(なし)を書き込む
    const viewerConfigRef = doc(db, "config", "appSettings");
    
    // batchには含めず、並行して実行（configドキュメントはmatchesとコレクションが違うため）
    // ※ batch.set(viewerConfigRef, ...) でも良いですが、独立して確実に処理します
    const configUpdatePromise = setDoc(viewerConfigRef, {
        currentMatchId: isTurningOn ? docId : null,
        updatedAt: Date.now()
    }, { merge: true });

    // 両方の更新を実行
    await Promise.all([
        batch.commit(),
        configUpdatePromise
    ]);
};

window.switchBracketTab = (mode, isFromRender = false) => {
    currentBracketTab = mode;
    // ★ブラケットタブ変更時はラウンド範囲リセット
   if (!isFromRender) {
        adminRoundStart = null;
        adminRoundEnd = null;
    }
    // 全タブのactiveを外す
    document.querySelectorAll('.bracket-tab-btn').forEach(b => b.classList.remove('active'));

    if (mode.startsWith("ROUND_")) {
        // スイスドローの場合
        const btn = document.getElementById(`tab-btn-${mode.toLowerCase()}`);
        if(btn) btn.classList.add("active");
        
        // renderTreeで毎回DOMを作り直しているので、表示切り替え処理は不要だが
        // もしDOMを残す実装にするならここで display 制御が必要。
        // 今回の renderTree 実装では「選択中のラウンドしかDOM生成しない」ので、
        // 再描画が必要だが、switchBracketTabはボタン見た目変更だけ担当し、
        // データ更新(onSnapshot)か手動リロードで再描画される前提。
        // ★ 即座に切り替えるため、現在のデータで再描画を呼ぶ
        if(lastMatchesData.length > 0) renderTree(lastMatchesData);

    } else {
        // 通常トーナメント
        const btn = document.getElementById(`tab-btn-${mode.toLowerCase()}`);
        if(btn) btn.classList.add("active");

        const sections = ["WINNERS", "LOSERS", "FINAL"];
        sections.forEach(secType => {
            const el = document.getElementById(`section-${secType.toLowerCase()}`);
            if(el) el.style.display = (secType === mode) ? "flex" : "none";
        });
    }
}

// --- 配信一括ツール (Paint Tool) ---
window.activatePaintMode = () => {
    isPaintMode = !isPaintMode;
    isEraserMode = false; 
    isSchedulingMode = false; 
    updateToolState();
};

window.activateThemePaintMode = () => {
    // ONにする時は必ずプリセットが選択されている必要がある
    if (!isThemePaintMode && !selectedStylePreset) {
        alert("スタイルを選択してください");
        return;
    }

    isThemePaintMode = !isThemePaintMode;
    isPaintMode = false;
    isEraserMode = false;
    isSchedulingMode = false;

    updateToolState();
};
window.activateEraserMode = () => {
    isEraserMode = !isEraserMode;
    isPaintMode = false; 
    isSchedulingMode = false; 
    updateToolState();
};
window.clearPaintInput = () => {
    document.getElementById('paint-stream-input').value = "";
    isPaintMode = false;
    isEraserMode = false;
    isSchedulingMode = false;
    updateToolState();
};
window.updatePaintCursor = () => {};

function updateToolState() {
    // ボタンの見た目切り替え
    const btnPaint = document.getElementById('btn-paint-on');
    if(btnPaint) btnPaint.classList.toggle('active', isPaintMode);

    const btnEraser = document.getElementById('btn-eraser-on');
    if(btnEraser) btnEraser.classList.toggle('active', isEraserMode);
    
    const themePaintBtn = document.getElementById('btn-theme-paint');
    if (themePaintBtn) themePaintBtn.classList.toggle('active', isThemePaintMode);
    
    // ★一度すべてのモードクラスを消す
    document.body.classList.remove('mode-paint', 'mode-eraser', 'mode-scheduling', 'mode-theme-paint');
    
    // ★現在のモードに合わせてクラスを付与
    if (isPaintMode) {
        document.body.classList.add('mode-paint');
    } else if (isEraserMode) {
        document.body.classList.add('mode-eraser');
    } else if (isSchedulingMode) {
        document.body.classList.add('mode-scheduling');
    } else if (isThemePaintMode) {
        // ▼▼▼ ここが 'mode-theme-paint' になっているか絶対確認してください！ ▼▼▼
        document.body.classList.add('mode-theme-paint'); 
    }
}

// --- スタイル一括: UI初期化 ---
// パレットは PRESET_TEMPLATES から自動生成 (標準 / 派手 / Motion の3群)。
// 全スウォッチが実テンプレートに対応するので「押しても効かない」が起きない。
function initStylePresetUI() {
    const container = document.getElementById('style-preset-groups');
    if (!container) return;
    container.innerHTML = '';

    // デフォルト(解除)ボックス
    const defBox = document.createElement('div');
    defBox.className = 'style-preset-box is-default';
    defBox.dataset.presetKey = 'default';
    defBox.title = 'デフォルト（スタイル解除）';
    defBox.innerHTML = '<span class="style-preset-emoji">✕</span>';
    defBox.addEventListener('click', () => selectStylePreset('default'));
    container.appendChild(defBox);

    // PRESET_TEMPLATES を sortOrder 順に並べ、群に振り分ける
    const all = Object.values(PRESET_TEMPLATES)
        .filter(t => t.id && t.id !== 'default')
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));

    const groups = [
        { label: '標準',   items: all.filter(t => (t.sortOrder || 0) < 10) },
        { label: '派手',   items: all.filter(t => (t.sortOrder || 0) >= 10 && (t.sortOrder || 0) < 20) },
        { label: 'Motion', items: all.filter(t => (t.sortOrder || 0) >= 20) },
    ];

    const firstEmoji = (name) => (name || '').trim().split(/\s|（|\(/)[0] || '◆';

    groups.forEach(g => {
        if (!g.items.length) return;
        const divider = document.createElement('div');
        divider.className = 'style-group-divider';
        container.appendChild(divider);

        const group = document.createElement('div');
        group.className = 'style-group';
        const label = document.createElement('span');
        label.className = 'style-group-label';
        label.textContent = g.label;
        group.appendChild(label);

        g.items.forEach(t => {
            const ac = (t.colors && t.colors.accentColor) || '#888';
            const box = document.createElement('div');
            box.className = 'style-preset-box' + (t.heavy ? ' is-heavy' : '');
            box.dataset.presetKey = t.id;
            box.title = t.name + (t.heavy ? ' ⚠ 描画が重いテーマ' : '');
            box.style.borderColor = ac;
            box.style.background = `${ac}22`;
            box.style.boxShadow = `0 0 5px ${ac}44`;
            box.innerHTML = `<span class="style-preset-emoji">${firstEmoji(t.name)}</span>`;
            box.addEventListener('click', () => selectStylePreset(t.id));
            group.appendChild(box);
        });
        container.appendChild(group);
    });
}

// --- スタイル一括: 適用トースト (画面右下に一瞬出す) ---
let _styleToastTimer = null;
function showStyleToast(msg) {
    let el = document.getElementById('rv-style-toast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'rv-style-toast';
        el.style.cssText = "position:fixed;right:18px;bottom:18px;z-index:99999;background:#1c1c22;color:#fff;border:1px solid #5c6bc0;border-radius:8px;padding:10px 16px;font-size:13px;font-weight:bold;box-shadow:0 6px 20px rgba(0,0,0,.6);opacity:0;transform:translateY(8px);transition:opacity .15s,transform .15s;pointer-events:none;";
        document.body.appendChild(el);
    }
    el.textContent = msg;
    requestAnimationFrame(() => { el.style.opacity = "1"; el.style.transform = "translateY(0)"; });
    clearTimeout(_styleToastTimer);
    _styleToastTimer = setTimeout(() => { el.style.opacity = "0"; el.style.transform = "translateY(8px)"; }, 1100);
}

// --- スタイル一括: プリセット選択 (templateId 文字列 or 'default') ---
window.selectStylePreset = (presetId) => {
    selectedStylePreset = (presetId === 'default') ? 'default' : presetId;
    document.querySelectorAll('.style-preset-box').forEach(el => {
        el.classList.toggle('selected', el.dataset.presetKey === selectedStylePreset);
    });
    // 選択中スタイル名を表示
    const nameEl = document.getElementById('style-selected-name');
    if (nameEl) {
        const t = (selectedStylePreset !== 'default') ? PRESET_TEMPLATES[selectedStylePreset] : null;
        nameEl.textContent = (selectedStylePreset === 'default') ? '✕ 解除' : ((t && t.name) || selectedStylePreset);
        nameEl.style.color = '#bf94ff';
    }
};

// クリック時の処理
let _lastBulkApply = { docId: null, t: 0 };
window.applyTool = async (docId) => {
    // スタイル一括は「body の mode-theme-paint クラス」を真実とする
    // (JS フラグとクラスが万一ズレても緑セルのクリックで必ず適用されるように)
    const paintActive = isThemePaintMode || document.body.classList.contains('mode-theme-paint');

    // スタイル一括ペイントモードの処理
    if (paintActive) {
        if (!selectedStylePreset) {
            alert("⚠️ スタイルが未選択です。\n上のパレットから色（テーマ/アニメ）を1つクリックしてから、セルを押してください。");
            return;
        }

        // 二重発火ガード (capture リスナ + overlay onclick の重複対策)
        const now = Date.now();
        if (_lastBulkApply.docId === docId && (now - _lastBulkApply.t) < 150) return;
        _lastBulkApply = { docId, t: now };

        const m = lastMatchesData.find(x => x.docId === docId);
        if (!m) return alert("試合データが見つかりません");

        // 右クリックのテンプレ適用と同じく cellTemplateId に統一して書き込む。
        // (cellTheme は使わず null でクリア → resolveTemplate が確実に解決できる)
        let updateData, applied;
        if (selectedStylePreset === 'default') {
            updateData = { cellTemplateId: null, cellTheme: null };
            applied = null;
        } else {
            const id = selectedStylePreset; // templateId 文字列
            const cur = m.cellTemplateId || m.cellTheme || null;
            // 同じテンプレを再クリックで解除 (トグル)
            if (cur === id) { updateData = { cellTemplateId: null, cellTheme: null }; applied = null; }
            else { updateData = { cellTemplateId: id, cellTheme: null }; applied = id; }
        }

        try {
            await updateDoc(doc(db, "matches", docId), updateData);
            // 即時フィードバック: lastMatchesData も更新し、カードを完全に再描画
            const mm = { ...m, ...updateData };
            const idx = lastMatchesData.findIndex(x => x.docId === docId);
            if (idx >= 0) lastMatchesData[idx] = mm;
            updateMatchCardDOM(mm);
            const tname = applied ? ((PRESET_TEMPLATES[applied] && PRESET_TEMPLATES[applied].name) || applied) : "スタイル解除";
            showStyleToast(applied ? `✨ ${tname}` : "✕ スタイル解除");
        } catch (e) {
            alert("エラーが発生しました: " + e.message);
            console.error(e);
        }
        return;
    }

    // --- ここから下は既存の配信IDペイント等の処理 ---
    
    if (isSchedulingMode && schedulingTargetTime) {
        if (pendingScheduleMatches.has(docId)) pendingScheduleMatches.delete(docId);
        else pendingScheduleMatches.add(docId);
        updateScheduleVisuals(); 
        renderScheduleList(); 
        return;
    }

    if (!isPaintMode && !isEraserMode) return;
    
    const m = lastMatchesData.find(x => x.docId === docId);
    if (!m) return;
    const currentVal = (m.d_stream !== undefined) ? m.d_stream : (m.stream || "");
    let newVal = currentVal;

    if (isEraserMode) {
        newVal = "";
    } else if (isPaintMode) {
        const inputVal = document.getElementById('paint-stream-input').value.trim();
        if (!inputVal) return; 
        const isSafe = document.getElementById('paint-safe-mode').checked;
        if (currentVal === inputVal) newVal = "";
        else if (isSafe && currentVal !== "") return; 
        else newVal = inputVal;
    }
    if (newVal !== currentVal) await updateDoc(doc(db, "matches", docId), { d_stream: newVal });
};

function updateScheduleVisuals() {
    document.querySelectorAll('.match-card').forEach(el => el.classList.remove('selected-match'));
    pendingScheduleMatches.forEach(docId => {
        const input = document.querySelector(`input[data-doc-id="${docId}"]`);
        if(input) {
            const card = input.closest('.match-card');
            if(card) card.classList.add('selected-match');
        }
    });

    const btn = document.getElementById("btn-open-schedule");
    if (btn) {
        if (pendingScheduleMatches.size > 0) btn.classList.add("btn-glow-active");
        else btn.classList.remove("btn-glow-active");
    }
}

// --- カスタムタイムピッカー & スケジュール ---
function initTimePicker() {
    const now = new Date();
    currentPickerTime.h = now.getHours();
    currentPickerTime.m = now.getMinutes();
    
    // ▼▼▼ 追加: 日付の初期値を「今日」にする処理 ▼▼▼
    const dateInput = document.getElementById("schedule-date-input");
    if(dateInput) {
        // YYYY-MM-DD 形式を作る
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, '0');
        const d = String(now.getDate()).padStart(2, '0');
        const todayStr = `${y}-${m}-${d}`;
        
        // 値をセット (すでに値が入っている場合は上書きしない方が親切ですが、
        // リロード直後の初期化なので強制的に今日にしてOKです)
        dateInput.value = todayStr;
    }
    // ▲▲▲ 追加ここまで ▲▲▲

    updatePickerDisplay();
    setupClockEvents(); 
}

window.adjustTime = (type, delta) => {
    if (type === 'h') {
        currentPickerTime.h += delta;
        if (currentPickerTime.h > 23) currentPickerTime.h = 0;
        if (currentPickerTime.h < 0) currentPickerTime.h = 23;
    } else {
        currentPickerTime.m += delta;
        if (currentPickerTime.m > 59) currentPickerTime.m = 0;
        if (currentPickerTime.m < 0) currentPickerTime.m = 59;
    }
    updatePickerDisplay();
};

function updatePickerDisplay() {
    const hStr = String(currentPickerTime.h).padStart(2, '0');
    const mStr = String(currentPickerTime.m).padStart(2, '0');
    
    document.getElementById('picker-hour').innerText = hStr;
    document.getElementById('picker-min').innerText = mStr;
    document.getElementById('analog-disp-h').innerText = hStr;
    document.getElementById('analog-disp-m').innerText = mStr;
    
    if(isAnalogMode) renderClockFace();
}

window.toggleTimeInput = () => {
    const el = document.getElementById("schedule-input-area");
    if(el.style.display === "none") {
        el.style.display = "flex";
        if(isAnalogMode) renderClockFace(); 
    } else {
        el.style.display = "none";
    }
};

window.switchPickerMode = (mode) => {
    isAnalogMode = (mode === 'analog');
    const dig = document.getElementById("digital-picker-wrapper");
    const ana = document.getElementById("analog-picker-wrapper");
    
    if(isAnalogMode) {
        dig.style.display = "none";
        ana.style.display = "flex";
        window.setAnalogMode('h');
    } else {
        dig.style.display = "flex";
        ana.style.display = "none";
    }
};

window.setAnalogMode = (mode) => {
    currentClockMode = mode;
    document.getElementById('analog-disp-h').classList.toggle('active', mode === 'h');
    document.getElementById('analog-disp-m').classList.toggle('active', mode === 'm');
    renderClockFace();
};

// ★修正: 時計盤描画
function renderClockFace() {
    const container = document.getElementById('clock-numbers');
    const hand = document.getElementById('clock-hand');
    container.innerHTML = "";
    
    let val = (currentClockMode === 'h') ? currentPickerTime.h : currentPickerTime.m;
    let deg = 0;
    
    if(currentClockMode === 'h') {
        deg = (val % 12) * 30; // 30度刻み
    } else {
        deg = val * 6; // 6度刻み
    }
    
    // 針の長さ (内周時は短く)
    const isInner = (currentClockMode === 'h' && (val === 0 || val > 12));
    hand.style.height = isInner ? "60px" : "90px";
    
    // 回転 (CSS transform: translateX(-50%) rotate(deg))
    hand.style.transform = `translateX(-50%) rotate(${deg}deg)`;

    if(currentClockMode === 'h') {
        for(let i=1; i<=12; i++) createClockNum(container, i, i*30, false);
        for(let i=13; i<=24; i++) {
            let label = (i===24) ? "00" : i;
            createClockNum(container, label, (i%12)*30 || 360, true);
        }
    } else {
        for(let i=5; i<=60; i+=5) {
            let label = (i===60) ? "00" : i;
            createClockNum(container, label, i*6, false);
        }
    }
}

function createClockNum(parent, text, deg, isInner) {
    const el = document.createElement("div");
    el.className = isInner ? "clock-number inner" : "clock-number";
    el.innerText = text;
    
    const r = isInner ? 60 : 90;
    const rad = (deg - 90) * (Math.PI / 180);
    const x = Math.cos(rad) * r;
    const y = Math.sin(rad) * r;
    
    el.style.transform = `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))`;
    parent.appendChild(el);
}

function setupClockEvents() {
    const face = document.getElementById('clock-face');
    let isDragging = false;

    const updateFromEvent = (e) => {
        const rect = face.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        
        const dx = clientX - cx;
        const dy = clientY - cy;
        
        let angle = Math.atan2(dy, dx); 
        let deg = angle * (180 / Math.PI) + 90; 
        if (deg < 0) deg += 360;
        
        if (currentClockMode === 'h') {
            let h = Math.round(deg / 30);
            if (h === 0) h = 12;
            const dist = Math.sqrt(dx*dx + dy*dy);
            if (dist < 75) { 
                if (h === 12) h = 0;
                else h += 12;
            } else {
                if (h === 12 && dist > 75) h = 12; 
                else if (h === 12) h = 0; 
            }
            currentPickerTime.h = h;
        } else {
            let m = Math.round(deg / 6);
            if (m === 60) m = 0;
            currentPickerTime.m = m;
        }
        updatePickerDisplay();
    };

    const start = (e) => { isDragging = true; updateFromEvent(e); };
    const move = (e) => { if(isDragging) { e.preventDefault(); updateFromEvent(e); } };
    const end = () => { 
        isDragging = false; 
        if(currentClockMode === 'h') window.setAnalogMode('m');
    };

    face.addEventListener('mousedown', start);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
    face.addEventListener('touchstart', start, {passive:false});
    window.addEventListener('touchmove', move, {passive:false});
    window.addEventListener('touchend', end);
}

// --- 以下既存ロジック ---

isThemePaintMode = false;

window.addScheduleGroup = async () => {
    // 1. 日付を取得
    const dateInput = document.getElementById("schedule-date-input");
    const dateVal = dateInput.value; // "2025-12-26" のような文字列
    
    if (!dateVal) {
        alert("日付を選択してください");
        return;
    }

    // 2. 時間を取得
    const timeVal = `${String(currentPickerTime.h).padStart(2,'0')}:${String(currentPickerTime.m).padStart(2,'0')}`;

    // 3. 合体させる (例: "2025-12-26 20:08")
    // これで保存しておけば、並び替え(sort)が正しく動きます
    const fullScheduleStr = `${dateVal} ${timeVal}`;

    if(!currentSeedId) return;

    // 4. 保存実行
    await Logic.addScheduleTimeSlot(currentSeedId, fullScheduleStr);
    
    if (!currentSeedData.scheduleList) currentSeedData.scheduleList = [];
    if (!currentSeedData.scheduleList.includes(fullScheduleStr)) {
        currentSeedData.scheduleList.push(fullScheduleStr);
        renderScheduleList(); 
    }
};

window.deleteScheduleGroup = async (timeVal) => {
    if(!currentSeedId) return;
    if(confirm(`${timeVal} の枠と、割り当てられた試合のスケジュールを解除しますか？`)) {
        await Logic.removeScheduleTimeSlot(currentSeedId, timeVal);
        if (currentSeedData && currentSeedData.scheduleList) {
            currentSeedData.scheduleList = currentSeedData.scheduleList.filter(t => t !== timeVal);
            renderScheduleList();
        }
    }
};

window.activateScheduleAssignMode = (timeVal) => {
    if (isSchedulingMode && schedulingTargetTime === timeVal) {
        isSchedulingMode = false;
        schedulingTargetTime = null;
        pendingScheduleMatches.clear();
    } else {
        isSchedulingMode = true;
        schedulingTargetTime = timeVal;
        pendingScheduleMatches.clear();
        
        lastMatchesData.forEach(m => {
            if (m.scheduledTime === timeVal) pendingScheduleMatches.add(m.docId);
        });
        
        if (window.innerWidth <= 1024) window.closeScheduleModal();
    }
    isPaintMode = false;
    isEraserMode = false;
    updateToolState();
    updateScheduleVisuals();
    renderScheduleList(); 
};

window.commitScheduleSelection = async () => {
    if (!isSchedulingMode || !schedulingTargetTime) return;
    const timeVal = schedulingTargetTime;
    const matchIds = Array.from(pendingScheduleMatches);
    
    const removals = lastMatchesData.filter(m => m.scheduledTime === timeVal && !pendingScheduleMatches.has(m.docId));
    const promises = [];

    removals.forEach(m => {
        promises.push(Logic.assignMatchTime(m.docId, null));
        m.scheduledTime = null; 
    });

    matchIds.forEach(mid => {
        promises.push(Logic.assignMatchTime(mid, timeVal));
        const m = lastMatchesData.find(x => x.docId === mid);
        if(m) m.scheduledTime = timeVal;
    });

    await Promise.all(promises);
    isSchedulingMode = false;
    schedulingTargetTime = null;
    pendingScheduleMatches.clear();
    updateToolState();
    updateScheduleVisuals();
    renderScheduleList();
};

window.toggleMatchOptions = (el) => {
    document.querySelectorAll('.schedule-match-item.active').forEach(item => {
        if(item !== el) item.classList.remove('active');
    });
    el.classList.toggle('active');
};

window.jumpToMatch = (docId) => {
    const m = lastMatchesData.find(x => x.docId === docId);
    if(!m) return;
    if(currentBracketTab !== m.bracketType) window.switchBracketTab(m.bracketType);
    setTimeout(() => {
        const input = document.querySelector(`input[data-doc-id="${docId}"]`);
        if(input) {
            const card = input.closest('.match-card');
            if(card) {
                card.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
                card.classList.remove('blink-highlight');
                void card.offsetWidth; 
                card.classList.add('blink-highlight');
            }
        }
    }, 100);
    if (window.innerWidth <= 1024) window.closeScheduleModal();
};

window.removeMatchFromSchedule = async (docId) => {
    await Logic.assignMatchTime(docId, null);
    const m = lastMatchesData.find(x => x.docId === docId);
    if(m) m.scheduledTime = null;
    renderScheduleList(); 
};

function renderScheduleList() {
    const container = document.getElementById("schedule-list-container");
    if(!container) return; 
    
    if(!currentSeedData) {
        container.innerHTML = "<div style='color:#666; text-align:center; padding:30px;'>大会データが読み込まれていません</div>";
        return;
    }

    container.innerHTML = "";
    const list = currentSeedData.scheduleList || [];
    
    // 文字列ソート（YYYY-MM-DD HH:mm 形式なので、そのままソートで時系列順になります）
    list.sort();

    if(list.length === 0) {
        container.innerHTML = "<div style='color:#666; text-align:center; padding:30px;'>タイムスケジュールを追加してください</div>";
        return;
    }

    list.forEach(timeStr => {
        const groupDiv = document.createElement("div");
        groupDiv.className = "schedule-time-block";

        const assignedMatches = lastMatchesData.filter(m => m.scheduledTime === timeStr);

        // ▼▼▼ 追加: 表示用の日時フォーマット変換処理 ▼▼▼
        let displayStr = timeStr;
        // "2025-12-26 20:08" のような形式が含まれていれば "12月26日 20:08" に変換
        if (timeStr.includes("-") && timeStr.includes(" ")) {
            try {
                const [dPart, tPart] = timeStr.split(" ");
                const [y, m, d] = dPart.split("-");
                displayStr = `${parseInt(m)}月${parseInt(d)}日 ${tPart}`;
            } catch(e) {
                console.warn("Date parse error", e);
            }
        }
        // ▲▲▲ 追加ここまで ▲▲▲

        let pendingMatches = [];
        if (isSchedulingMode && schedulingTargetTime === timeStr) {
            pendingScheduleMatches.forEach(mid => {
                if (!assignedMatches.find(m => m.docId === mid)) {
                    const m = lastMatchesData.find(x => x.docId === mid);
                    if (m) pendingMatches.push(m);
                }
            });
        }

        let matchesHtml = "";
        
        assignedMatches.forEach(m => {
            const p1 = (m.d_p1 || m.p1 || "Wait...");
            const p2 = (m.d_p2 || m.p2 || "Wait...");
            const bracketName = m.bracketType.charAt(0) + m.bracketType.slice(1).toLowerCase(); 
            matchesHtml += `
                <div class="schedule-match-item" onclick="window.toggleMatchOptions(this)">
                    <div class="sched-item-info">
                        <span style="color:#5c6bc0; font-weight:bold;">${bracketName} R${m.round}</span>
                        <span>${p1} vs ${p2}</span>
                    </div>
                    <div class="sched-opts">
                        <button class="btn-sched-action btn-sched-jump" onclick="event.stopPropagation(); window.jumpToMatch('${m.docId}')">移動</button>
                        <button class="btn-sched-action btn-sched-del" onclick="event.stopPropagation(); window.removeMatchFromSchedule('${m.docId}')">削除</button>
                    </div>
                </div>
            `;
        });

        pendingMatches.forEach(m => {
            const p1 = (m.d_p1 || m.p1 || "Wait...");
            const p2 = (m.d_p2 || m.p2 || "Wait...");
            const bracketName = m.bracketType.charAt(0) + m.bracketType.slice(1).toLowerCase(); 
            matchesHtml += `
                <div class="schedule-match-item pending">
                    <div class="sched-item-info">
                        <span style="color:#00e676; font-weight:bold;">${bracketName} R${m.round}</span>
                        <span>${p1} vs ${p2}</span>
                        <span style="margin-left:auto; font-size:10px; color:#00e676;">NEW</span>
                    </div>
                </div>
            `;
        });

        if(assignedMatches.length === 0 && pendingMatches.length === 0) {
            matchesHtml = "<div style='padding:8px; color:#555; font-size:11px;'>試合がありません</div>";
        }

        const isAssigningThis = (isSchedulingMode && schedulingTargetTime === timeStr);
        
        let buttonHtml = "";
        if (isAssigningThis) {
            const count = pendingScheduleMatches.size;
            const label = count > 0 ? `追加 (${count})` : '選択中...';
            buttonHtml = `
                <div style="display:flex; gap:5px; margin-top:5px;">
                    <button class="btn-add-to-schedule active" onclick="window.commitScheduleSelection()">${label}</button>
                    <button class="btn-add-to-schedule" style="width:30%;" onclick="window.activateScheduleAssignMode('${timeStr}')">キャンセル</button>
                </div>
            `;
        } else {
            buttonHtml = `
                <button class="btn-add-to-schedule" onclick="window.activateScheduleAssignMode('${timeStr}')">＋ 試合を選択</button>
            `;
        }
        
        groupDiv.innerHTML = `
            <div class="schedule-time-header">
                <span>📅 ${displayStr}</span>
                <button class="btn-danger" style="padding:2px 6px; font-size:10px;" onclick="window.deleteScheduleGroup('${timeStr}')">削除</button>
            </div>
            <div class="schedule-match-list">
                ${matchesHtml}
                ${buttonHtml}
            </div>
        `;
        container.appendChild(groupDiv);
    });
}
window.openImportModal = async () => {
    if (!currentSeedId) {
        alert("先にブロック（大会タブ）を選択してください");
        return;
    }
    
    document.getElementById("import-modal").style.display = "flex";
    
    // ★現在のブロックのインポート設定を読み込む
    const seedDoc = await getDoc(doc(db, "seeds", currentSeedId));
    if (seedDoc.exists()) {
        const data = seedDoc.data();
        const settings = data.importSettings || {};
        
        // フォームに反映
        document.getElementById("import-service").value = settings.service || "challonge";
        document.getElementById("import-api-key").value = settings.apiKey || "";
        document.getElementById("import-url").value = settings.url || "";
        document.getElementById("modal-auto-sync").checked = settings.autoSync || false;
    } else {
        // 設定がない場合はクリア
        document.getElementById("import-service").value = "challonge";
        document.getElementById("import-api-key").value = "";
        document.getElementById("import-url").value = "";
        document.getElementById("modal-auto-sync").checked = false;
    }
};
window.closeImportModal = () => { document.getElementById("import-modal").style.display = "none"; };
window.executeImport = async () => {
    const service = document.getElementById("import-service").value;
    const apiKey = document.getElementById("import-api-key").value;
    const url = document.getElementById("import-url").value;
    const autoSync = document.getElementById("modal-auto-sync").checked;
    
    if (!currentSeedId) return alert("インポート先のシード(大会タブ)を選択してください");
    if (!apiKey || !url) return alert("API KeyとURLを入力してください");
    
    // ★このブロックにインポート設定を保存
    await updateDoc(doc(db, "seeds", currentSeedId), {
        importSettings: {
            service: service,
            apiKey: apiKey,
            url: url,
            autoSync: autoSync
        }
    });
    console.log(`[Import] ブロック ${currentSeedId} に設定を保存しました`);
    
    // ★インポート実行（現在は準備中）
    alert("⚠️ インポート機能は現在準備中です。\n\n設定は保存されました。");
    window.closeImportModal();
    
    /* 
    // TODO: インポート処理を実装後に有効化
    document.getElementById("loading-msg").style.display = "inline";
    try {
        if (service === "startgg") {
            await Importer.importFromStartGG(url, apiKey, currentSeedId, false);
        } else {
            await Importer.importFromChallonge(url, apiKey, currentSeedId, false);
        }
        
        // ★自動更新の設定
        if (autoSync) {
            startAutoSync(currentSeedId);
        }
    } catch (e) {
        console.error(e);
    } finally {
        document.getElementById("loading-msg").style.display = "none";
        window.closeImportModal();
    }
    */
};

// ★自動更新を開始（特定のブロックに対して）
function startAutoSync(seedId) {
    // 既存の自動更新を停止
    stopAutoSync();
    
    autoSyncSeedId = seedId;
    autoSyncIntervalId = setInterval(async () => {
        console.log(`[AutoSync] ブロック ${autoSyncSeedId} を自動更新中...`);
        
        // 設定を再取得して更新実行
        const seedDoc = await getDoc(doc(db, "seeds", autoSyncSeedId));
        if (seedDoc.exists()) {
            const settings = seedDoc.data().importSettings;
            if (settings && settings.autoSync) {
                // TODO: インポート処理を実装後に有効化
                // if (settings.service === "startgg") {
                //     await Importer.importFromStartGG(settings.url, settings.apiKey, autoSyncSeedId, true);
                // } else {
                //     await Importer.importFromChallonge(settings.url, settings.apiKey, autoSyncSeedId, true);
                // }
            }
        }
    }, 60000); // 60秒ごと
    
    console.log(`[AutoSync] ブロック ${seedId} の自動更新を開始しました（60秒間隔）`);
}

// ★自動更新を停止
function stopAutoSync() {
    if (autoSyncIntervalId) {
        clearInterval(autoSyncIntervalId);
        autoSyncIntervalId = null;
        console.log(`[AutoSync] ブロック ${autoSyncSeedId} の自動更新を停止しました`);
        autoSyncSeedId = null;
    }
}

window.stopAutoSync = stopAutoSync;


window.toggleScheduleModal = () => { 
    document.body.classList.toggle("is-schedule-open"); 
    if(document.body.classList.contains("is-schedule-open")) {
        renderScheduleList();
    }
};
window.closeScheduleModal = () => { document.body.classList.remove("is-schedule-open"); };

window.publishMatch = (docId) => { Logic.publishMatchLogic(lastMatchesData, docId); };

window.handleInputKey = (e, el) => {
    if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault(); 
        
        // ★修正: readonly属性がついている入力欄(Bye)は除外してリスト化する
        const allInputs = Array.from(document.querySelectorAll('.name-input:not([readonly])'));
        
        const currentIndex = allInputs.indexOf(el);
        let nextIndex;
        
        if (e.shiftKey) nextIndex = currentIndex - 1;
        else nextIndex = currentIndex + 1;
        
        // 範囲内であればフォーカス移動
        if (allInputs[nextIndex]) {
            allInputs[nextIndex].focus();
            if(allInputs[nextIndex].select) allInputs[nextIndex].select();
        }
    }
};

window.publishAllMatches = async () => {
    if(!lastMatchesData || lastMatchesData.length === 0) return;
    const targets = lastMatchesData.filter(m => hasMatchChanged(m));
    if(targets.length === 0) return;
    await Promise.all(targets.map(m => Logic.publishMatchLogic(lastMatchesData, m.docId)));
};

function hasMatchChanged(m) {
    // ★ここを変更: 'info' を追加しました
    const checkFields = ['p1', 'p2', 'p1Score', 'p2Score', 'stream', 'winner', 'info'];
    
    for(let f of checkFields) {
        const draftVal = (m['d_' + f] !== undefined) ? m['d_' + f] : m[f];
        const publicVal = m[f];
        // 文字列として比較 (undefined対策)
        if (String(draftVal || '') !== String(publicVal || '')) return true;
    }
    return false;
}

export function initTourneySystem() {
    // スタイル一括ツールのUI初期化
    initStylePresetUI();

    // ★スタイル一括: コンテナへのイベント委譲 (カード再描画でリスナが消えても確実に拾う)
    //   個別カードの click リスナ/overlay onclick に依存せず、bracket-tree 全体で1回だけ捕捉する。
    if (!window._bulkPaintDelegated) {
        window._bulkPaintDelegated = true;
        const onBulkClick = (e) => {
            if (!isThemePaintMode) return;
            // まず通常の closest。ダメなら elementsFromPoint で
            // (pointer-events:none で素通りしても) カーソル下のカードを探す。
            let card = e.target.closest && e.target.closest('.match-card');
            if (!card && typeof document.elementsFromPoint === 'function') {
                const stack = document.elementsFromPoint(e.clientX, e.clientY);
                for (const el of stack) {
                    const c = el.closest && el.closest('.match-card');
                    if (c) { card = c; break; }
                }
            }
            if (!card) return;
            let docId = (card.id && card.id.startsWith('card-')) ? card.id.slice('card-'.length) : null;
            if (!docId) {
                const inp = card.querySelector('[data-doc-id]');
                if (inp) docId = inp.getAttribute('data-doc-id');
            }
            if (!docId) { console.warn("[bulkClick] docId を特定できませんでした", card); return; }
            e.preventDefault();
            e.stopPropagation();
            window.applyTool(docId);
        };
        // capture phase で document 全体を監視 (どのコンテナに描画されても拾える)
        document.addEventListener('click', onBulkClick, true);
    }

    // ★セルテンプレート変更イベント（seed全体適用時の即時反映）
    document.addEventListener('cellTemplateChanged', () => {
        if (lastMatchesData.length > 0) renderTree(lastMatchesData);
    });

    const q = query(collection(db, "seeds"), orderBy("createdAt"));
    onSnapshot(q, (snap) => {
        const con = document.getElementById("seed-tab-container");
        if(!con) return;
        const btn = con.querySelector(".add-seed-btn");
        con.innerHTML = "";
        if (btn) con.appendChild(btn);
        
        let seeds = [];
        snap.forEach(d => seeds.push({id:d.id, ...d.data()}));

        // ★追加: URLパラメータで大会を絞り込む
        const urlParams = new URLSearchParams(window.location.search);
        const targetId = urlParams.get('id');

        if (targetId) {
            seeds = seeds.filter(s => s.id === targetId);
            // 専用画面なので「＋グループ追加」ボタンは隠す
            if (btn) btn.style.display = "none"; 
        }

        if(seeds.length === 0) { 
            if(!currentSeedId && !targetId) addNewSeed(); 
            return; 
        }

        seeds.forEach((s, i) => {
            const d = document.createElement("div");
            d.className = "seed-tab" + (s.id === currentSeedId ? " active" : "");
            d.innerText = s.name;
            d.id = `seed-btn-${s.id}`;
            d.onclick = () => switchSeed(s.id);
            con.insertBefore(d, btn);
            
            // 最初の1個（または指定された大会）を自動で開く
            if(!currentSeedId && i===0) switchSeed(s.id);
        });

        if(currentSeedId) {
            const current = seeds.find(s => s.id === currentSeedId);
            if(current) document.getElementById("current-seed-label").innerHTML = `${current.name} <span style="font-size:12px; color:#5c6bc0;">✎</span>`;
        }
    });

    setupPan();
    initTimePicker();

    // Tabキー処理
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
            const active = document.activeElement;
            if (active && (active.tagName === 'INPUT' || active.tagName === 'SELECT' || active.tagName === 'TEXTAREA')) {
                return;
            }
            e.preventDefault();

            const allTabs = Array.from(document.querySelectorAll('.bracket-tab-btn')).filter(el => el.offsetParent !== null);
            if (allTabs.length === 0) return;

            const currIdx = allTabs.findIndex(el => el.classList.contains('active'));
            let nextIdx;

            if (e.shiftKey) {
                nextIdx = (currIdx - 1 + allTabs.length) % allTabs.length;
            } else {
                nextIdx = (currIdx + 1) % allTabs.length;
            }
            if (currIdx === -1) nextIdx = 0;
            if (allTabs[nextIdx]) allTabs[nextIdx].click();
            return;
        }
        
        // Undo/Redo ショートカット
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
            e.preventDefault();
            if (e.shiftKey) window.redo(); 
            else window.undo(); 
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
            e.preventDefault();
            window.redo();
        }
    });
}
// ==========================================
// 🆕 大会作成ウィザード (ステップモーダル)
//   「＋グループ追加」から起動。8ステップを順に提示し、各ステップに
//   スキップ / 以降全部スキップ / 戻る を備える。進捗率バー付き。
//   従来の即時作成 (prompt) は createSeedQuick() として残す。
// ==========================================
const CW_WORKER_URL = "https://rayvis-uproader.morotasatoru.workers.dev"; // 画像アップロード先 (admin.html と同じ)

const cwState = {
    step: 0,
    data: {},
    status: [],          // 各ステップ 'pending' | 'done' | 'skipped'
    generateBracket: true // 最後にツリーも作るか
};

// 設定ステップ定義 (confirm を除く 7 個が進捗率の分母)
const CW_STEPS = [
    {
        key: "name", icon: "🏆", q: "大会名を入力", help: "視聴者や参加者に表示される大会の名前です。後からいつでも変更できます。",
        render: (d) => `<div class="cw-field"><input type="text" id="cw-in-name" placeholder="例: Rayvis Cup #1" value="${escAttr(d.name)}"></div>`,
        collect: (d) => { d.name = (document.getElementById("cw-in-name")?.value || "").trim(); },
        filled: (d) => !!(d.name && d.name.trim()),
        focus: "cw-in-name"
    },
    {
        key: "type", icon: "🗂️", q: "トーナメント形式を選ぶ", help: "対戦の組み方です。迷ったらダブルエリミネーション(敗者復活あり)がおすすめ。",
        render: (d) => `<div class="cw-choice-row">
            ${cwChoice("type", "DOUBLE", "🔁", "ダブル", "敗者復活あり", d.type)}
            ${cwChoice("type", "SINGLE", "➡️", "シングル", "一発勝負", d.type)}
            ${cwChoice("type", "SWISS", "🔀", "スイス", "総当たり式", d.type)}
        </div>`,
        collect: () => {}, // 選択時に即 d.type へ書き込むので不要
        filled: (d) => !!d.type
    },
    {
        key: "playerCount", icon: "👥", q: "参加人数は？", help: "エントリー数に合わせて選んでください。後から変更・ツリー再生成も可能です。",
        render: (d) => `<div class="cw-field"><input type="number" id="cw-in-players" min="2" max="1024" value="${d.playerCount}"></div>
            <div class="cw-choice-row" style="margin-top:12px;">
                ${[4,8,16,32,64].map(n => `<div class="cw-choice ${d.playerCount==n?'sel':''}" onclick="window.cwSetPlayers(${n})"><div class="cwc-label">${n}人</div></div>`).join("")}
            </div>`,
        collect: (d) => { const v = parseInt(document.getElementById("cw-in-players")?.value); if (Number.isFinite(v) && v >= 2) d.playerCount = v; },
        filled: (d) => !!d.playerCount,
        focus: "cw-in-players"
    },
    {
        key: "pointsToWin", icon: "🎯", q: "勝利条件 (何本先取)？", help: "1試合で先に何本取れば勝ちか。例: 2本先取(BO3)、3本先取(BO5)。",
        render: (d) => `<div class="cw-field"><input type="number" id="cw-in-points" min="1" max="20" value="${d.pointsToWin}"></div>
            <div class="cw-choice-row" style="margin-top:12px;">
                ${[1,2,3].map(n => `<div class="cw-choice ${d.pointsToWin==n?'sel':''}" onclick="window.cwSetPoints(${n})"><div class="cwc-label">${n}本</div><div class="cwc-sub">BO${n*2-1}</div></div>`).join("")}
            </div>`,
        collect: (d) => { const v = parseInt(document.getElementById("cw-in-points")?.value); if (Number.isFinite(v) && v >= 1) d.pointsToWin = v; },
        filled: (d) => !!d.pointsToWin,
        focus: "cw-in-points"
    },
    {
        key: "description", icon: "📝", q: "大会の概要・説明", help: "ルールや見どころなど。概要ページの上部に表示されます。空欄でもOK。",
        render: (d) => `<div class="cw-field"><textarea id="cw-in-desc" placeholder="例: 毎週開催のカジュアル大会です。初心者歓迎！">${escHtml(d.description || "")}</textarea></div>`,
        collect: (d) => { d.description = document.getElementById("cw-in-desc")?.value || ""; },
        filled: (d) => !!(d.description && d.description.trim()),
        focus: "cw-in-desc"
    },
    {
        key: "coverImageUrl", icon: "🖼️", q: "バナー画像", help: "概要ページや一覧に表示されるサムネイル。ファイル選択かURL貼り付け。空欄でもOK。",
        render: (d) => `
            <img id="cw-img-preview" class="cw-img-preview" ${d.coverImageUrl ? `src="${escAttr(d.coverImageUrl)}" style="display:block;"` : ""}>
            <div class="cw-field"><input type="file" id="cw-in-imgfile" accept="image/*" onchange="window.cwUploadImage(this)"></div>
            <div class="cw-field" style="margin-top:10px;"><input type="text" id="cw-in-imgurl" placeholder="または画像URLを貼り付け" value="${escAttr(d.coverImageUrl || "")}" oninput="window.cwImgUrlInput(this.value)"></div>
            <div class="cw-img-status" id="cw-img-status"></div>`,
        collect: (d) => { const u = document.getElementById("cw-in-imgurl")?.value.trim(); if (u !== undefined) d.coverImageUrl = u; },
        filled: (d) => !!(d.coverImageUrl && d.coverImageUrl.trim())
    },
    {
        key: "eventDate", icon: "🗓️", q: "開催日時", help: "大会の開催予定日時。空欄なら「未定」と表示されます。",
        render: (d) => `<div class="cw-field"><input type="datetime-local" id="cw-in-date" value="${d.eventDate ? d.eventDate.slice(0,16) : ""}"></div>`,
        collect: (d) => { const v = document.getElementById("cw-in-date")?.value; d.eventDate = v ? new Date(v).toISOString() : ""; },
        filled: (d) => !!d.eventDate,
        focus: "cw-in-date"
    }
];

// HTMLエスケープ小ヘルパ
function escAttr(s) { return String(s ?? "").replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c])); }
function escHtml(s) { return String(s ?? "").replace(/[<>&]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c])); }
function cwChoice(group, val, icon, label, sub, current) {
    return `<div class="cw-choice ${current === val ? 'sel' : ''}" onclick="window.cwSetChoice('${group}','${val}')">
        <div class="cwc-icon">${icon}</div><div class="cwc-label">${label}</div><div class="cwc-sub">${sub}</div>
    </div>`;
}

function openCreateWizard() {
    const now = new Date();
    cwState.step = 0;
    cwState.generateBracket = true;
    cwState.data = {
        name: "大会 " + (now.getMonth() + 1) + "/" + now.getDate(),
        type: "DOUBLE",
        playerCount: 8,
        pointsToWin: 2,
        description: "",
        coverImageUrl: "",
        eventDate: ""
    };
    cwState.status = CW_STEPS.map(() => "pending");
    document.getElementById("create-wizard-modal")?.classList.add("open");
    cwRender();
}
window.openCreateWizard = openCreateWizard;

window.closeCreateWizard = function () {
    document.getElementById("create-wizard-modal")?.classList.remove("open");
};

// 選択カード共通
window.cwSetChoice = function (group, val) {
    cwState.data[group] = val;
    cwRender();
};
window.cwSetPlayers = function (n) { cwState.data.playerCount = n; cwRender(); };
window.cwSetPoints = function (n) { cwState.data.pointsToWin = n; cwRender(); };
window.cwImgUrlInput = function (v) {
    cwState.data.coverImageUrl = v.trim();
    const pv = document.getElementById("cw-img-preview");
    if (pv) { if (v.trim()) { pv.src = v.trim(); pv.style.display = "block"; } else { pv.style.display = "none"; } }
};

// 画像アップロード (R2 worker)
window.cwUploadImage = async function (input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const status = document.getElementById("cw-img-status");
    if (status) { status.style.color = "#bf94ff"; status.innerText = "アップロード中..."; }
    try {
        const ext = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
        const safe = Math.random().toString(36).substring(2, 10);
        const filename = `backgrounds/cover_${Date.now()}_${safe}.${ext}`;
        const res = await fetch(`${CW_WORKER_URL}/${filename}`, { method: "PUT", body: file, headers: { "Content-Type": file.type } });
        const json = await res.json();
        cwState.data.coverImageUrl = json.publicUrl;
        const pv = document.getElementById("cw-img-preview");
        if (pv) { pv.src = json.publicUrl; pv.style.display = "block"; }
        const urlInput = document.getElementById("cw-in-imgurl");
        if (urlInput) urlInput.value = json.publicUrl;
        if (status) { status.style.color = "#00e676"; status.innerText = "✓ アップロード完了"; }
    } catch (e) {
        console.error("[wizard] image upload failed:", e);
        if (status) { status.style.color = "#e91916"; status.innerText = "アップロード失敗: " + e.message; }
    }
};

function cwCollectCurrent() {
    const s = CW_STEPS[cwState.step];
    if (s && s.collect) { try { s.collect(cwState.data); } catch (e) {} }
}

function cwComputeProgress() {
    // done のステップ数 / 設定ステップ総数
    const total = CW_STEPS.length;
    const done = cwState.status.filter(s => s === "done").length;
    return Math.round((done / total) * 100);
}

function cwRender() {
    const isConfirm = cwState.step >= CW_STEPS.length;
    const body = document.getElementById("cw-body");
    const stepsEl = document.getElementById("cw-steps");
    const fill = document.getElementById("cw-progress-fill");
    const pct = document.getElementById("cw-progress-pct");
    const backBtn = document.getElementById("cw-btn-back");
    const skipBtn = document.getElementById("cw-btn-skip");
    const skipAllBtn = document.getElementById("cw-btn-skipall");
    const nextBtn = document.getElementById("cw-btn-next");
    if (!body) return;

    // 進捗率
    const p = cwComputeProgress();
    if (fill) fill.style.width = p + "%";
    if (pct) pct.innerText = p;

    // ステップインジケータ
    if (stepsEl) {
        const labels = ["名前", "形式", "人数", "勝利", "概要", "画像", "日時"];
        stepsEl.innerHTML = CW_STEPS.map((s, i) => {
            let cls = "cw-step-dot";
            if (i === cwState.step) cls += " active";
            else if (cwState.status[i] === "done") cls += " done";
            else if (cwState.status[i] === "skipped") cls += " skipped";
            const num = cwState.status[i] === "done" ? "✓" : (i + 1);
            return `<div class="${cls}"><span class="cw-dot-num">${num}</span>${labels[i]}</div>`;
        }).join("") + `<div class="cw-step-dot ${isConfirm ? 'active' : ''}"><span class="cw-dot-num">✓</span>確認</div>`;
    }

    if (isConfirm) {
        // 確認 & 作成ステップ
        const d = cwState.data;
        const typeLabel = { DOUBLE: "ダブルエリミネーション", SINGLE: "シングルエリミネーション", SWISS: "スイスドロー式" }[d.type] || d.type;
        const row = (k, v, skipped) => `<div class="cw-summary-row"><span class="cws-key">${k}</span><span class="cws-val ${skipped ? 'skipped' : ''}">${v}</span></div>`;
        const dateStr = d.eventDate ? new Date(d.eventDate).toLocaleString("ja-JP", { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "未定";
        body.innerHTML = `
            <div class="cw-step-icon">🎉</div>
            <div class="cw-step-q">この内容で作成します</div>
            <div class="cw-step-help">スキップした項目は後から「⚙️ 大会設定」でいつでも追加・変更できます。</div>
            <div class="cw-summary">
                ${row("大会名", escHtml(d.name) || "（未設定）", !d.name)}
                ${row("形式", typeLabel, false)}
                ${row("参加人数", d.playerCount + "人", false)}
                ${row("勝利条件", d.pointsToWin + "本先取", false)}
                ${row("概要", d.description ? "設定済み" : "（スキップ）", !d.description)}
                ${row("バナー画像", d.coverImageUrl ? "設定済み" : "（スキップ）", !d.coverImageUrl)}
                ${row("開催日時", dateStr, !d.eventDate)}
            </div>
            <div class="cw-gen-toggle" onclick="window.cwToggleGen()">
                <input type="checkbox" id="cw-gen-check" ${cwState.generateBracket ? "checked" : ""} onclick="event.stopPropagation(); window.cwToggleGen(this.checked)">
                <label>今すぐ ${d.playerCount}人ぶんのトーナメント表を自動生成する</label>
            </div>`;
        if (backBtn) backBtn.disabled = false;
        if (skipBtn) skipBtn.style.display = "none";
        if (skipAllBtn) skipAllBtn.style.display = "none";
        if (nextBtn) { nextBtn.classList.add("finish"); nextBtn.innerText = "✓ 作成する"; }
        return;
    }

    // 通常ステップ
    const s = CW_STEPS[cwState.step];
    body.innerHTML = `
        <div class="cw-step-icon">${s.icon}</div>
        <div class="cw-step-q">${s.q}</div>
        <div class="cw-step-help">${s.help}</div>
        ${s.render(cwState.data)}`;

    if (backBtn) backBtn.disabled = (cwState.step === 0);
    if (skipBtn) skipBtn.style.display = "";
    if (skipAllBtn) skipAllBtn.style.display = "";
    if (nextBtn) { nextBtn.classList.remove("finish"); nextBtn.innerText = "次へ →"; }

    if (s.focus) { const el = document.getElementById(s.focus); if (el) setTimeout(() => el.focus(), 50); }
}

window.cwNext = function () {
    if (cwState.step >= CW_STEPS.length) { cwFinish(); return; }
    cwCollectCurrent();
    cwState.status[cwState.step] = "done";
    cwState.step++;
    cwRender();
};
window.cwSkip = function () {
    if (cwState.step >= CW_STEPS.length) return;
    // スキップでも入力済みの値は保持 (collect する)。状態は skipped に。
    cwCollectCurrent();
    cwState.status[cwState.step] = "skipped";
    cwState.step++;
    cwRender();
};
window.cwSkipAll = function () {
    cwCollectCurrent();
    // 現在ステップ以降を全て skipped にして確認画面へ
    for (let i = cwState.step; i < CW_STEPS.length; i++) {
        if (cwState.status[i] === "pending") cwState.status[i] = "skipped";
    }
    cwState.step = CW_STEPS.length; // 確認画面
    cwRender();
};
window.cwBack = function () {
    if (cwState.step === 0) return;
    if (cwState.step <= CW_STEPS.length) cwCollectCurrent(); // 確認→戻る時は collect 不要だが害なし
    cwState.step--;
    cwRender();
};
window.cwToggleGen = function (checked) {
    if (typeof checked === "boolean") cwState.generateBracket = checked;
    else cwState.generateBracket = !cwState.generateBracket;
    const cb = document.getElementById("cw-gen-check");
    if (cb) cb.checked = cwState.generateBracket;
};

async function cwFinish() {
    const d = cwState.data;
    if (!d.name || !d.name.trim()) d.name = "無名の大会";
    const nextBtn = document.getElementById("cw-btn-next");
    if (nextBtn) { nextBtn.disabled = true; nextBtn.innerText = "作成中..."; }
    try {
        const newId = await Logic.createSeed(d.name, {
            type: d.type,
            playerCount: d.playerCount,
            pointsToWin: d.pointsToWin,
            description: d.description,
            coverImageUrl: d.coverImageUrl,
            eventDate: d.eventDate
        });
        // ツリー自動生成
        if (cwState.generateBracket && newId) {
            const n = parseInt(d.playerCount) || 8;
            const p = parseInt(d.pointsToWin) || 2;
            if (d.type === "SWISS") Logic.generateSwissRound1(newId, n, p);
            else Logic.generateBracketLogic(newId, n, p, d.type);
        }
        window.closeCreateWizard();
        // 作成した大会へ切替 (onSnapshot がタブを追加後、確実に開く)
        if (newId) setTimeout(() => { try { switchSeed(newId); } catch (e) {} }, 200);
    } catch (e) {
        console.error("[wizard] create failed:", e);
        alert("作成に失敗しました: " + e.message);
        if (nextBtn) { nextBtn.disabled = false; nextBtn.innerText = "✓ 作成する"; }
    }
}

// Esc / 背景クリックで閉じる
document.addEventListener("click", (e) => {
    const modal = document.getElementById("create-wizard-modal");
    if (modal && modal.classList.contains("open") && e.target === modal) window.closeCreateWizard();
});
document.addEventListener("keydown", (e) => {
    const modal = document.getElementById("create-wizard-modal");
    if (modal && modal.classList.contains("open") && e.key === "Escape") window.closeCreateWizard();
});

function addNewSeed() {
    // 「＋グループ追加」はウィザードを起動 (従来の即時作成は createSeedQuick で温存)
    openCreateWizard();
}

// 従来の prompt 即時作成 (コンソール/将来のクイック作成ボタン用に温存)
window.createSeedQuick = function () {
    const name = prompt("大会名:", "大会 " + (new Date().getMonth() + 1) + "/" + new Date().getDate());
    if (name) Logic.createSeed(name);
};

function switchSeed(id) {
    // ★ブロック切り替え時に自動更新を停止（誤操作防止）
    stopAutoSync();
    
    currentSeedId = id;
    document.querySelectorAll(".seed-tab").forEach(e => e.classList.remove("active"));
    const activeBtn = document.getElementById(`seed-btn-${id}`);
    if(activeBtn) activeBtn.classList.add("active");

    // ★ヘッダーのナビリンク(視聴者ページ/大会設定)の href を現在の大会に更新
    //   → 右クリック「新しいタブで開く」が使えるようにする
    const lv = document.getElementById('link-viewer-page');
    if (lv) lv.href = `viewer.html?id=${encodeURIComponent(id)}`;
    const lt = document.getElementById('link-tourney-settings');
    if (lt) lt.href = `detail.html?id=${encodeURIComponent(id)}&edit=1`;

    getDoc(doc(db, "seeds", id)).then(s => {
        if(s.exists()) {
            currentSeedData = s.data(); 
            const label = document.getElementById("current-seed-label");
            if(label) {
                label.style.display = "flex"; 
                label.innerHTML = `${currentSeedData.name} <span style="font-size:12px; color:#5c6bc0;">✎</span>`;
            }
            document.getElementById("info-count").innerText = (currentSeedData.playerCount||"-")+"名";
            
            let typeText = "シングルエリミネーション";
            if(currentSeedData.type === "DOUBLE") typeText = "ダブルエリミネーション";
            if(currentSeedData.type === "SWISS") typeText = "スイスドロー式";
            document.getElementById("info-type").innerText = typeText;

            document.getElementById("info-rule").innerText = (currentSeedData.pointsToWin||"-")+"本";
            document.getElementById("player-count").value = currentSeedData.playerCount || 8;
            document.getElementById("points-to-win").value = currentSeedData.pointsToWin || 2;
            loadMatches(id);
            renderScheduleList();

            const typeSelect = document.getElementById("bracket-type-select");
            const swissControls = document.getElementById("swiss-controls");
            const isSwiss = (currentSeedData.type === "SWISS");

            if(swissControls) swissControls.style.display = isSwiss ? "flex" : "none";
            if(currentSeedData.type) typeSelect.value = currentSeedData.type;
            
            // ★インポート設定がある場合、自動更新を再開するかチェック
            const importSettings = currentSeedData.importSettings;
            if (importSettings && importSettings.autoSync && importSettings.apiKey && importSettings.url) {
                console.log(`[AutoSync] ブロック ${id} は自動更新が有効です`);
                // ここでは自動的に開始しない（手動でインポートボタンから開始）
            }
        }
    });
}

// 削除確認で照合する大会名 (currentSeedId から都度取得した最新値を保持)
let _delSeedName = "";

// 大会削除: 大会名の入力一致を確認してから削除する
async function deleteCurrentSeed() {
    if (!currentSeedId) return alert("大会が選択されていません");

    // ★照合名は currentSeedData のキャッシュに頼らず、currentSeedId から最新を取得
    //   (タブ切替直後などにキャッシュが古い大会名のままになるのを防ぐ)
    let name = (currentSeedData && currentSeedData.name) || "";
    try {
        const s = await getDoc(doc(db, "seeds", currentSeedId));
        if (s.exists()) name = s.data().name || name;
    } catch (e) { /* 取得失敗時はキャッシュ値で続行 */ }
    _delSeedName = name;

    const modal = document.getElementById("delete-seed-modal");
    const nameEl = document.getElementById("del-seed-name");
    const input = document.getElementById("del-seed-input");
    const confirmBtn = document.getElementById("del-seed-confirm");
    const hint = document.getElementById("del-seed-hint");
    if (!modal || !input || !confirmBtn) {
        // フォールバック (モーダル未配備): prompt で名前一致確認
        const typed = prompt(`削除するには大会名「${name}」を入力してください`);
        if (typed === name) { Logic.deleteSeed(currentSeedId); location.href = "dashboard.html"; }
        else if (typed !== null) alert("大会名が一致しません。削除を中止しました。");
        return;
    }

    // モーダル初期化
    if (nameEl) nameEl.textContent = name;
    input.value = "";
    if (hint) hint.textContent = "";
    setDeleteBtnEnabled(false);

    // 入力一致で削除ボタンを有効化 (照合は最新名 _delSeedName)
    input.oninput = () => {
        const match = input.value === _delSeedName;
        setDeleteBtnEnabled(match);
        if (hint) {
            hint.textContent = input.value && !match ? "大会名が一致していません" : (match ? "✓ 一致しました" : "");
            hint.style.color = match ? "#00e676" : "#e9883a";
        }
    };
    input.onkeydown = (e) => { if (e.key === "Enter" && input.value === _delSeedName) window.confirmDeleteSeed(); };

    modal.style.display = "flex";
    setTimeout(() => input.focus(), 60);
}

function setDeleteBtnEnabled(on) {
    const btn = document.getElementById("del-seed-confirm");
    if (!btn) return;
    btn.disabled = !on;
    btn.style.cursor = on ? "pointer" : "not-allowed";
    btn.style.background = on ? "#e91916" : "#5a1414";
    btn.style.color = on ? "#fff" : "#777";
}

window.closeDeleteSeedModal = function () {
    const modal = document.getElementById("delete-seed-modal");
    if (modal) modal.style.display = "none";
};

window.confirmDeleteSeed = async function () {
    if (!currentSeedId) return;
    const input = document.getElementById("del-seed-input");
    if (!input || input.value !== _delSeedName) return; // 二重ガード (最新名で照合)
    const btn = document.getElementById("del-seed-confirm");
    if (btn) { btn.disabled = true; btn.textContent = "削除中..."; }
    try {
        await Logic.deleteSeed(currentSeedId);
        currentSeedId = null;
        currentSeedData = null;
        window.closeDeleteSeedModal();
        // 削除後は大会一覧(ダッシュボード)へ
        location.href = "dashboard.html";
    } catch (e) {
        console.error("deleteSeed failed:", e);
        alert("削除に失敗しました: " + e.message);
        if (btn) { btn.disabled = false; btn.textContent = "🗑️ 完全に削除する"; }
    }
};

function generateBracket() {
    if(!currentSeedId) return alert("シードがありません");
    const n = document.getElementById("player-count").value;
    const t = document.getElementById("bracket-type-select").value;
    const p = document.getElementById("points-to-win").value;
    Logic.generateBracketLogic(currentSeedId, parseInt(n), parseInt(p), t);
}

// ==========================================
// Matches ロード & 監視ロジック (超高速化版)
// ==========================================
function loadMatches(sid) {
    if(unsubscribeMatches) unsubscribeMatches();
    const q = query(collection(db, "matches"), where("seedId", "==", sid));
    
    unsubscribeMatches = onSnapshot(q, (snap) => {
        // 1. 最新データのリストを作成 (JSでの配列操作は高速なので毎回作り直してOK)
        let allMatches = [];
        snap.forEach(d => allMatches.push({docId:d.id, ...d.data()}));
        
        // ソート (重要)
        allMatches.sort((a, b) => {
            const typeOrder = { "WINNERS": 1, "LOSERS": 2, "FINAL": 3, "SWISS": 4 };
            const tA = typeOrder[a.bracketType] || 9;
            const tB = typeOrder[b.bracketType] || 9;
            if (tA !== tB) return tA - tB;
            const rDiff = (parseInt(a.round)||0) - (parseInt(b.round)||0);
            if (rDiff !== 0) return rDiff;
            return (parseInt(a.index)||0) - (parseInt(b.index)||0);
        });

        lastMatchesData = allMatches;
        // window.lastMatchesData は line 17 で getter として既定義 (Object.defineProperty)。
        // 上の代入によりクロージャ内の lastMatchesData が更新されれば getter 経由で外部からも読める。

        // 2. 変更検知 (ここが高速化の肝)
        const changes = snap.docChanges();
        
        // 「構造変化」かどうかを判定
        // (追加・削除があった場合、または初回ロードの場合は全描画が必要)
        const isStructuralChange = changes.some(c => c.type === 'added' || c.type === 'removed');
        
        // DOM要素が空っぽ(初回)の場合も全描画
        const isFirstRender = document.getElementById("bracket-tree").children.length === 0;

        if (isStructuralChange || isFirstRender) {
            // 構造が変わった -> 全リセットして再描画 (重い処理だが頻度は低い)
            renderTree(lastMatchesData);
            // ラウンドチップ等の依存 UI にツリー構造の変化を通知
            document.dispatchEvent(new CustomEvent('matchesStructureChanged'));
        } else {
            // 中身の変更のみ -> 対象のカードだけピンポイント更新 (爆速)
            changes.forEach(change => {
                if (change.type === 'modified') {
                    const newData = allMatches.find(x => x.docId === change.doc.id);
                    if (newData) {
                        // 画面上に存在するカードなら中身だけ書き換える
                        updateMatchCardDOM(newData);
                    }
                }
            });
        }

        // 3. 共通パーツの更新
        updatePublishButtonVisibility(lastMatchesData);
        renderScheduleList();
        // ⚠️ 要対応ウィジェットの数値を更新 (エラーがあっても描画は止めない)
        try { updateAttentionWidget(); } catch(e) { console.warn("[attention] widget update failed:", e); }
    });
}

// ==========================================
// ⚠️ 要対応ナビゲーション
//   getAttentionInfo で要対応と判定された matches を集めてウィジェットの数を更新。
//   gotoAttention(dir) で次/前のセルへ画面スクロール+フォーカス強調。
// ==========================================
let _attnList = []; // [{docId, reason}]
let _attnIndex = -1;

function updateAttentionWidget() {
    if (!Array.isArray(lastMatchesData)) lastMatchesData = [];
    _attnList = lastMatchesData
        .filter(m => {
            const info = (typeof getAttentionInfo === "function") ? getAttentionInfo(m) : { needs: false };
            return info.needs;
        })
        .map(m => {
            const info = getAttentionInfo(m);
            return {
                docId: m.docId,
                reason: info.reason,
                manual: m.attentionFlag === true,
                p1: m.p1 || "Wait...",
                p2: m.p2 || "Wait...",
                bracketType: m.bracketType,
                round: m.round,
                scheduledTime: m.scheduledTime || "",
                updatedAt: m.updatedAt || 0
            };
        });

    const w = document.getElementById("attn-nav-widget");
    const c = document.getElementById("attn-nav-count");
    if (w && c) {
        c.textContent = _attnList.length;
        w.classList.toggle("active", _attnList.length > 0);
        // 件数が 0 になったらドロップダウンも閉じる
        if (_attnList.length === 0) w.classList.remove("list-open");
    }
    // インデックスは範囲外なら 0 に
    if (_attnIndex >= _attnList.length) _attnIndex = -1;

    // 既存のフォーカス強調を整理 (もはや要対応でないセルからクラス除去)
    document.querySelectorAll(".match-card.attention-focus").forEach(c => {
        const did = (c.id || "").replace("card-", "");
        if (!_attnList.some(a => a.docId === did)) c.classList.remove("attention-focus");
    });

    // 一覧ドロップダウンが開いていれば中身を再描画
    const w2 = document.getElementById("attn-nav-widget");
    if (w2 && w2.classList.contains("list-open")) renderAttentionList();
}
window.updateAttentionWidget = updateAttentionWidget;

// 一覧ドロップダウンの中身を描画
function renderAttentionList() {
    const body = document.getElementById("attn-list-body");
    if (!body) return;
    if (_attnList.length === 0) {
        body.innerHTML = '<div class="attn-list-empty">現在、対応が必要なセルはありません 🎉</div>';
        return;
    }

    const fmtTime = (iso) => {
        if (!iso) return "";
        try {
            const d = new Date(iso);
            return `${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
        } catch(e) { return ""; }
    };
    const fmtBracket = (a) => {
        const t = a.bracketType === "FINAL" ? "GF" : (a.bracketType || "").charAt(0);
        return `${t}-R${a.round || "?"}`;
    };
    const esc = (s) => String(s||"").replace(/[<>&"]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]));

    body.innerHTML = _attnList.map((a, idx) => `
        <div class="attn-list-item" data-doc-id="${a.docId}" data-index="${idx}">
            <div class="ali-top">
                <span class="ali-players">${esc(a.p1)} vs ${esc(a.p2)}</span>
                <span class="ali-tag ${a.manual ? 'ali-flag-manual' : ''}">${a.manual ? '手動' : '自動'}</span>
            </div>
            <div class="ali-reason">⚠ ${esc(a.reason || '要対応')}</div>
            <div class="ali-meta">
                <span>${fmtBracket(a)}</span>
                ${a.scheduledTime ? `<span>📅 ${fmtTime(a.scheduledTime)}</span>` : ''}
            </div>
        </div>
    `).join('');

    // 各アイテムにクリックで遷移
    body.querySelectorAll(".attn-list-item").forEach(el => {
        el.addEventListener("click", () => {
            const idx = parseInt(el.dataset.index);
            if (Number.isFinite(idx)) {
                _attnIndex = idx - 1; // gotoAttention(1) で目的の index に
                window.gotoAttention(1);
                // 自動でドロップダウンは閉じる (画面集中のため)
                const w = document.getElementById("attn-nav-widget");
                if (w) w.classList.remove("list-open");
            }
        });
    });
}

// ドロップダウンの開閉
window.toggleAttentionList = function(force) {
    const w = document.getElementById("attn-nav-widget");
    if (!w) return;
    const willOpen = (typeof force === "boolean") ? force : !w.classList.contains("list-open");
    w.classList.toggle("list-open", willOpen);
    if (willOpen) renderAttentionList();
};

// 外側クリックでドロップダウンを閉じる
document.addEventListener("click", (e) => {
    const w = document.getElementById("attn-nav-widget");
    if (!w || !w.classList.contains("list-open")) return;
    if (!w.contains(e.target)) w.classList.remove("list-open");
});

window.gotoAttention = function(dir) {
    if (_attnList.length === 0) return;
    _attnIndex = (_attnIndex + (dir || 1) + _attnList.length) % _attnList.length;
    const target = _attnList[_attnIndex];
    if (!target) return;
    const el = document.getElementById("card-" + target.docId);
    if (!el) return;
    // 一時的なフォーカス強調
    document.querySelectorAll(".match-card.attention-focus").forEach(c => c.classList.remove("attention-focus"));
    el.classList.add("attention-focus");
    // スクロール (auto smooth)
    try {
        el.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    } catch(e) {
        el.scrollIntoView();
    }
    setTimeout(() => el.classList.remove("attention-focus"), 3000);
};

// 時間経過で要対応になる試合 (予定時刻オーバー等) を 60 秒ごとに再評価
setInterval(() => {
    try {
        if (!Array.isArray(lastMatchesData) || lastMatchesData.length === 0) return;
        lastMatchesData.forEach(m => {
            const card = document.getElementById("card-" + m.docId);
            if (!card) return;
            const info = getAttentionInfo(m);
            const wasOn = card.classList.contains("needs-attention");
            if (info.needs && !wasOn) {
                card.classList.add("needs-attention");
                card.dataset.attentionReason = info.reason;
                card.title = "⚠️ " + info.reason;
                if (!card.querySelector(".attention-badge")) {
                    const badge = document.createElement("div");
                    badge.className = "attention-badge";
                    badge.title = info.reason;
                    badge.textContent = "⚠";
                    card.appendChild(badge);
                }
            } else if (!info.needs && wasOn) {
                card.classList.remove("needs-attention", "attention-focus");
                const b = card.querySelector(".attention-badge");
                if (b) b.remove();
                if (card.title && card.title.startsWith("⚠️")) card.title = "";
            }
        });
        updateAttentionWidget();
    } catch(e) { console.warn("[attention] interval failed:", e); }
}, 60 * 1000);

// ★新規追加: 公開ボタンの表示制御だけを行う関数
function updatePublishButtonVisibility(matches) {
    const btnAll = document.getElementById("btn-publish-all");
    if(btnAll) {
        // 全件チェックはJS処理のみなので500件でも一瞬
        const anyChange = matches.some(m => hasMatchChanged(m));
        btnAll.style.display = anyChange ? "flex" : "none";
    }
}
// ▼▼▼ js/tourney.js : renderTree をこれで上書き ▼▼▼

// ==========================================
// Tree 描画ロジック (シンプル化)
// ==========================================
function renderTree(matches) {
    // フォーカス維持
    const activeEl = document.activeElement;
    let focusState = null;
    if (activeEl && (activeEl.classList.contains('name-input') || activeEl.classList.contains('stream-input-mini'))) {
        const docId = activeEl.getAttribute('data-doc-id');
        const slot = activeEl.getAttribute('data-slot');
        if (docId && slot) focusState = { docId, slot, start: activeEl.selectionStart, end: activeEl.selectionEnd };
    }

    const con = document.getElementById("bracket-tree");
    // ※ diff更新ロジックは loadMatches に移動したので削除しました

    con.innerHTML = "";
    
    if(matches.length === 0) { 
        con.innerHTML = "<div style='color:#666; padding:40px; text-align:center; width:100%; white-space:nowrap;'>データなし<br>ツリー作成を押してください</div>"; 
        ["tab-btn-winners", "tab-btn-losers", "tab-btn-final"].forEach(id => {
            const el = document.getElementById(id);
            if(el) el.style.display = "block";
        });
        document.querySelectorAll(".swiss-tab-btn").forEach(e => e.remove());
        return; 
    }

    // --- ここから下は既存のDOM構築ロジックと同じ ---
    const isSwiss = matches.some(m => m.bracketType === "SWISS");
    const tabContainer = document.querySelector(".bracket-tabs");

    if (isSwiss) {
        ["tab-btn-winners", "tab-btn-losers", "tab-btn-final"].forEach(id => {
            const el = document.getElementById(id);
            if(el) el.style.display = "none";
        });
        document.querySelectorAll(".swiss-tab-btn").forEach(e => e.remove());

        let maxR = 0;
        matches.forEach(m => { if(m.round > maxR) maxR = m.round; });

        for(let r=1; r<=maxR; r++) {
            const btn = document.createElement("button");
            btn.className = "bracket-tab-btn swiss-tab-btn";
            btn.id = `tab-btn-round_${r}`;
            btn.innerText = `ROUND ${r}`;
            btn.onclick = () => window.switchBracketTab(`ROUND_${r}`);
            if(tabContainer) tabContainer.appendChild(btn);
        }

        const swissControls = document.getElementById("swiss-controls");
        if(swissControls) swissControls.style.display = "flex";

        if (!currentBracketTab.startsWith("ROUND_")) currentBracketTab = "ROUND_" + maxR;

        const targetRound = parseInt(currentBracketTab.replace("ROUND_", ""));
        const sub = matches.filter(m => m.round === targetRound);
        
        const sec = document.createElement("div");
        sec.className = "bracket-section";
        sec.id = `section-round-${targetRound}`; 
        sec.innerHTML = `<h3>ROUND ${targetRound}</h3><div class='tree-flex'></div>`;
        con.appendChild(sec);
        
        renderSubTree(sub, sec.querySelector(".tree-flex"), "SWISS");
        
        document.querySelectorAll('.bracket-tab-btn').forEach(b => b.classList.remove('active'));
        const btnId = `tab-btn-${currentBracketTab.toLowerCase()}`;
        const btn = document.getElementById(btnId);
        if(btn) btn.classList.add("active");

    } else {
        ["tab-btn-winners", "tab-btn-losers", "tab-btn-final"].forEach(id => {
            const el = document.getElementById(id);
            if(el) el.style.display = "block";
        });
        document.querySelectorAll(".swiss-tab-btn").forEach(e => e.remove());
        
        const swissControls = document.getElementById("swiss-controls");
        if(swissControls) swissControls.style.display = "none";
        
        if (currentBracketTab.startsWith("ROUND_")) currentBracketTab = "WINNERS";

        const types = ["WINNERS", "LOSERS", "FINAL"];
        const titles = ["WINNERS BRACKET", "LOSERS BRACKET", "GRAND FINAL"];

        types.forEach((t, i) => {
            const sub = matches.filter(x => x.bracketType === t);
            if(sub.length === 0) return;
            const sec = document.createElement("div");
            sec.className = "bracket-section";
            sec.id = "section-" + t.toLowerCase();
            sec.innerHTML = `<h3>${titles[i]}</h3><div class='tree-flex'></div>`;
            con.appendChild(sec);
            renderSubTree(sub, sec.querySelector(".tree-flex"), t);
        });
        
        if(window.switchBracketTab) window.switchBracketTab(currentBracketTab, true);
    }

    const treeEl = document.getElementById("bracket-tree");
    if(treeEl) treeEl.style.transform = `scale(${zoomScale})`;
    
    if (focusState && treeEl) {
        const selector = `input[data-doc-id="${focusState.docId}"][data-slot="${focusState.slot}"]`;
        const el = treeEl.querySelector(selector);
        if (el) {
            el.focus();
            try { el.setSelectionRange(focusState.start, focusState.end); } catch(e){}
        }
    }
    
    // ★ラウンドナビウィジェット更新
    updateAdminRoundWidget();
}

// ★新規追加: 既存のカードDOMを直接書き換える高速化関数
function updateMatchCardDOM(m) {
    const card = document.getElementById(`card-${m.docId}`);
    if(!card) return;

    // 1. テーマ・クラス更新 (必要な場合のみ)
    // 現在のクラスを維持しつつ、cell-theme- だけ入れ替える
    let currentThemeClass = "";
    card.classList.forEach(c => { if(c.startsWith("cell-theme-")) currentThemeClass = c; });
    
    const newThemeClass = (m.cellTheme && m.cellTheme !== "default") ? `cell-theme-${m.cellTheme}` : "";
    
    if (currentThemeClass !== newThemeClass) {
        if(currentThemeClass) card.classList.remove(currentThemeClass);
        if(newThemeClass) card.classList.add(newThemeClass);
    }

    // ★セルテンプレート再適用（アニメーション即時反映）
    applyCellTemplate(card, m);

    if(m.isLive) card.classList.add("is-live"); else card.classList.remove("is-live");

    // ⚠️ 要対応状態の更新 (勝者確定で消える / フラグ変更で出現)
    try {
        const _attn = (typeof getAttentionInfo === "function") ? getAttentionInfo(m) : { needs: false, reason: "" };
        card.classList.toggle("needs-attention", _attn.needs);
        if (_attn.needs) {
            card.dataset.attentionReason = _attn.reason;
            card.title = "⚠️ " + _attn.reason;
            // バッジが無ければ追加
            if (!card.querySelector(".attention-badge")) {
                const badge = document.createElement("div");
                badge.className = "attention-badge";
                badge.title = _attn.reason;
                badge.textContent = "⚠";
                card.appendChild(badge);
            } else {
                card.querySelector(".attention-badge").title = _attn.reason;
            }
        } else {
            const b = card.querySelector(".attention-badge");
            if (b) b.remove();
            if (card.title && card.title.startsWith("⚠️")) card.title = "";
            card.classList.remove("attention-focus");
        }
    } catch(e) { console.warn("[attention] update failed:", e); }

    // 2. クラウドアイコン (同期状態)
    const hasChg = hasMatchChanged(m);
    const cloudBtn = card.querySelector('.cloud-btn');
    if(cloudBtn) {
        // クラス更新
        if (hasChg && !cloudBtn.classList.contains('cloud-unsynced')) {
            cloudBtn.classList.remove('cloud-synced');
            cloudBtn.classList.add('cloud-unsynced');
            cloudBtn.title = '未保存の変更があります';
            // アイコンの中身も更新 (未保存用)
            cloudBtn.innerHTML = `
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 5.5-5.5 5.5 5.5 0 0 0-5.5-4.5z"></path>
                    <polyline points="16 16 12 12 8 16"></polyline><line x1="12" y1="12" x2="12" y2="21"></line>
                </svg>`;
        } else if (!hasChg && !cloudBtn.classList.contains('cloud-synced')) {
            cloudBtn.classList.remove('cloud-unsynced');
            cloudBtn.classList.add('cloud-synced');
            cloudBtn.title = '同期済み';
            // アイコンの中身も更新 (同期済み用)
            cloudBtn.innerHTML = `
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 5.5-5.5 5.5 5.5 0 0 0-5.5-4.5z"></path>
                    <polyline points="9 11 12 14 22 4"></polyline>
                </svg>`;
        }
    }

    // 3. 入力欄の更新 (フォーカス中は書き換えない)
    const updateInputVal = (slot, val) => {
        const el = card.querySelector(`input[data-slot="${slot}"]`);
        if (el && el.value !== val && document.activeElement !== el) {
            el.value = val;
        }
    };

    updateInputVal('stream', (m.d_stream !== undefined ? m.d_stream : (m.stream||'')));
    updateInputVal('info', (m.d_info !== undefined ? m.d_info : (m.info||'')));

    // 4. プレイヤー情報 (名前・スコア・勝者)
    [1, 2].forEach(p => {
        const pk = "p"+p;
        const sk = "p"+p+"Score";
        const rows = card.querySelectorAll('.player-row');
        const row = rows[p-1];
        if(!row) return;

        const nameVal = (m["d_"+pk] !== undefined) ? m["d_"+pk] : (m[pk]||"");
        const sc = (m["d_"+sk] !== undefined) ? m["d_"+sk] : (m[sk]||0);
        const winName = (m["d_winner"] !== undefined) ? m["d_winner"] : m.winner;
        const isWin = (winName === nameVal && nameVal !== "");
        const isBye = (nameVal === "Bye");

        // 勝者ハイライト
        if(isWin) row.classList.add('winner'); else row.classList.remove('winner');

        // 名前入力欄
        const nameInput = row.querySelector(`input[data-slot="${pk}"]`);
        if(nameInput) {
            if(nameInput.value !== nameVal && document.activeElement !== nameInput) {
                nameInput.value = nameVal;
            }
            
            // ByeのReadonly制御
            if(isBye) {
                if(!nameInput.hasAttribute('readonly')) {
                    nameInput.setAttribute('readonly', 'true');
                    nameInput.setAttribute('tabindex', '-1');
                    nameInput.style.color = '#555';
                    nameInput.style.pointerEvents = 'none';
                }
            } else {
                if(nameInput.hasAttribute('readonly')) {
                    nameInput.removeAttribute('readonly');
                    nameInput.removeAttribute('tabindex');
                    nameInput.style.color = '';
                    nameInput.style.pointerEvents = '';
                }
            }
        }

        // スコア表示
        const scoreEl = row.querySelector('.score-area');
        if(scoreEl && scoreEl.innerText !== String(sc)) {
            scoreEl.innerText = sc;
        }
    });
}

function renderSubTree(matches, target, type) {
    const rounds = {};
    matches.forEach(m => { if(!rounds[m.round]) rounds[m.round]=[]; rounds[m.round].push(m); });
    
    // ラウンド順にソート
    const allRoundKeys = Object.keys(rounds).sort((a,b) => parseInt(a) - parseInt(b));
    
    // ★Admin側ラウンドキャッシュ更新（現在のブラケットタブのラウンド一覧）
    if (type === currentBracketTab || (type === "FINAL" && currentBracketTab === "FINAL")) {
        adminAllRoundKeys = allRoundKeys.map(k => parseInt(k));
    }
    
    // ★ラウンド範囲フィルタリング
    const roundKeys = allRoundKeys.filter(rKey => {
        const r = parseInt(rKey);
        if (adminRoundStart !== null && r < adminRoundStart) return false;
        if (adminRoundEnd !== null && r > adminRoundEnd) return false;
        return true;
    });
    
    const UNIT_H = 120; // 基本の高さ

    // ★修正: マージ回数カウント方式による高さ計算
    const roundPowers = {};
    
    if (roundKeys.length > 0) {
        // 最初のラウンドの試合数を基準にする
        let currentMatchCount = rounds[roundKeys[0]].length;
        let currentPower = 0; // 倍率 (0=1倍, 1=2倍, 2=4倍...)

        // 各ラウンドを走査
        roundKeys.forEach((rKey, idx) => {
            if (type === "WINNERS") {
                // ★修正: 実際のラウンド番号に関わらず、表示中の最初の列を基準(Power=0)にして間隔を詰める
                roundPowers[rKey] = idx;
            } 
            else if (type === "LOSERS") {
                const count = rounds[rKey].length;
                
                // 最初のラウンドはPower=0
                if (idx === 0) {
                    currentPower = 0;
                } else {
                    // ★ここが重要: 「前のラウンドより試合数が減った時だけ」Powerを上げる
                    // 直前のラウンドのPowerを引き継ぎつつ、マージ発生時のみ加算
                    if (count < currentMatchCount) {
                        currentPower++;
                    }
                }
                
                roundPowers[rKey] = currentPower;
                currentMatchCount = count; // 次の比較用に更新
            } 
            else {
                // FINAL, SWISS など
                roundPowers[rKey] = 0;
            }
        });
    }

    roundKeys.forEach((rKey, rIndex) => {
        const roundNum = parseInt(rKey);
        const col = document.createElement("div");
        col.className = "round-col";
        
        // ヘッダー生成
        if (type !== "SWISS") {
            let defaultName = `${type.charAt(0) + type.slice(1).toLowerCase()} R${rKey}`;
            if (type === "FINAL") {
                if (roundNum === 999) defaultName = "Grand Final";
                if (roundNum === 1000) defaultName = "Grand Final Reset";
            }
            
            const nameKey = `${type}_${rKey}`;
            const savedName = (currentSeedData && currentSeedData.roundNames && currentSeedData.roundNames[nameKey]) || defaultName;
            const h = document.createElement("input");
            h.className = "round-header-input";
            h.value = savedName;
            if(window.updateRoundName) h.onchange = (e) => window.updateRoundName(type, rKey, e.target.value);
            
            const hDiv = document.createElement("div");
            hDiv.style.marginBottom = "10px";
            hDiv.appendChild(h);
            col.appendChild(hDiv);
        }

        const roundMatches = rounds[rKey];
        roundMatches.sort((a,b) => (a.index||0) - (b.index||0));

        // 線を引くかどうかの判定
        const hasConnectivity = roundMatches.some(m => m.nextMatchId && m.nextMatchId !== "null");
        const hasNextRound = (rIndex + 1) < roundKeys.length;
        
        const nextRoundKey = hasNextRound ? roundKeys[rIndex + 1] : null;
        const nextCount = nextRoundKey ? rounds[nextRoundKey].length : 0;
        const currentCount = roundMatches.length;
        
        // マージ判定（次ラウンドの試合数が半分ならマージ）
        const shouldMerge = hasNextRound && currentCount === nextCount * 2; 
        // ストレート判定（次ラウンドの試合数が同じなら直線）
        const shouldStraight = hasNextRound && currentCount === nextCount;

        // ★計算済みの高さPowerを適用
        let power = roundPowers[rKey] || 0;
        const spaceHeight = (type === "SWISS") ? UNIT_H : UNIT_H * Math.pow(2, power);

        roundMatches.forEach((m, idx) => {
            const wrap = document.createElement("div");
            wrap.className = "match-spacer";
            
            // ★重要: 高さをセット
            wrap.style.height = `${spaceHeight}px`; 

            if (typeof createCard === "function") wrap.appendChild(createCard(m));
            
            // 線を描画
            if (type !== "SWISS" && hasNextRound && hasConnectivity) {
                if (shouldMerge) {
                    // 2つを1つに (偶数indexから線を出してまとめる)
                    if (idx % 2 === 0) {
                        const conn = document.createElement("div");
                        conn.className = "bracket-connector-line";
                        conn.style.height = `${spaceHeight}px`; // 自分の高さ分だけコの字を描く
                        conn.style.top = "50%";
                        wrap.appendChild(conn);
                    }
                } else if (shouldStraight) {
                    // 1つを1つに (直線)
                    const straight = document.createElement("div");
                    straight.className = "bracket-connector-straight";
                    wrap.appendChild(straight);
                } else if (currentCount === 1) {
                    // 残り1試合なら直線
                    const straight = document.createElement("div");
                    straight.className = "bracket-connector-straight";
                    wrap.appendChild(straight);
                }
            }
            col.appendChild(wrap);
        });
        target.appendChild(col);
    });
}
// ==========================================
// ⚠️ 要対応判定 — admin 用
// 自動判定 (予定時刻を 30 分超過 / スコアあり勝者なし) + 手動フラグ (m.attentionFlag)
// ==========================================
function getAttentionInfo(m) {
    if (!m) return { needs: false, reason: "" };
    // 手動フラグ最優先
    if (m.attentionFlag === true) {
        return { needs: true, reason: m.attentionReason || "手動で「要対応」マーク済み" };
    }
    // 勝敗確定済みなら何もない
    if (m.winner != null && m.winner !== "") return { needs: false, reason: "" };
    // 両プレイヤーが揃っていない試合は対象外 (Wait... 状態)
    if (!m.p1 || !m.p2) return { needs: false, reason: "" };

    const now = Date.now();

    // 1. 予定時刻が 30 分以上前なのに勝者未確定
    if (m.scheduledTime) {
        const t = Date.parse(m.scheduledTime);
        if (Number.isFinite(t) && (now - t) > 30 * 60 * 1000) {
            return { needs: true, reason: "予定時刻を過ぎても勝敗未確定" };
        }
    }

    // 2. スコアの片方は入っているのに勝者未確定 (= 入力途中 or 返信不一致の疑い)
    const s1 = parseInt(m.p1Score || 0);
    const s2 = parseInt(m.p2Score || 0);
    if ((s1 > 0 || s2 > 0)) {
        // 結果送信開始から 15 分以上経過していたら警告 (updatedAt 基準)
        const u = parseInt(m.updatedAt || 0);
        if (Number.isFinite(u) && u > 0 && (now - u) > 15 * 60 * 1000) {
            return { needs: true, reason: "スコア入力途中で停滞 (片方の返信待ちの可能性)" };
        }
    }

    return { needs: false, reason: "" };
}
window.getAttentionInfo = getAttentionInfo;

function createCard(m) {
    const d = document.createElement("div");
    d.className = "match-card";

    // ★★★【重要】この1行を追加してください！ ★★★
    // これがないと、更新時にカードを見つけられません
    d.id = `card-${m.docId}`;

    // 右クリックメニュー
    d.oncontextmenu = (e) => {
        window.showContextMenu(e, m.docId);
        return false;
    };

    // ★スタイル一括モード時のクリックハンドラ (capture phase で確実に捕まえる)
    d.addEventListener('click', (e) => {
        if (!document.body.classList.contains('mode-theme-paint')) return;
        e.preventDefault();
        e.stopPropagation();
        window.applyTool(m.docId);
    }, true); // capture: true

    // ★セルテンプレート適用（Viewer同様のアニメーション表示）
    applyCellTemplate(d, m);

    if(m.bracketType === "FINAL") d.style.borderLeft = "4px solid #ff2a2a";
    if(m.isLive) d.classList.add("is-live");

    // ⚠️ 要対応セル: 赤いパルス + バッジ (エラーがあっても描画パイプラインは止めない)
    try {
        const att = getAttentionInfo(m);
        if (att.needs) {
            d.classList.add("needs-attention");
            d.dataset.attentionReason = att.reason;
            d.title = (d.title ? d.title + " | " : "") + "⚠️ " + att.reason;
            d.dataset.attentionBadge = "1";
        }
    } catch(e) { console.warn("[attention] getAttentionInfo failed:", e); }

    const hasChanges = hasMatchChanged(m);
    const cloudClass = hasChanges ? 'cloud-unsynced' : 'cloud-synced';
    const cloudTitle = hasChanges ? '未保存の変更があります' : '同期済み';

    // ★右クリックメニュー追加
    let overlayHtml = `<div class="paint-overlay" onclick="window.applyTool('${m.docId}')" oncontextmenu="window.showContextMenu(event, '${m.docId}'); return false;"></div>`;

    // ★テーマバッジ表示
    const themeBadge = '';

    let ph1 = "Wait...", ph2 = "Wait...";
    if (m.bracketType === "WINNERS" && m.round === 1) {
        ph1 = `Player ${m.index * 2 + 1}`;
        ph2 = `Player ${m.index * 2 + 2}`;
    }

    d.innerHTML += `
        ${overlayHtml}
        <div class="stream-bar">
            <span style="font-size:10px;margin-right:2px">📺</span>
            <input class="stream-input-mini" value="${m.d_stream !== undefined ? m.d_stream : (m.stream||'')}" placeholder="Ch"
                tabindex="-1" data-doc-id="${m.docId}" data-slot="stream"
                style="width: 40px; margin-right:5px; text-align:center;" 
                onchange="window.updM('${m.docId}','stream',this.value)">
            
            <input class="stream-input-mini" value="${m.d_info !== undefined ? m.d_info : (m.info||'')}" placeholder="Map/Char..."
                tabindex="-1" data-doc-id="${m.docId}" data-slot="info"
                style="flex:1; border-left:1px solid #444; padding-left:6px; color:#bf94ff;"
                onchange="window.updM('${m.docId}','info',this.value)">
            
            <button class="btn-icon-mini" onclick="window.resetMatch('${m.docId}')" title="リセット">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path></svg>
            </button>
            <button class="btn-icon-mini btn-announcer ${m.isLive?'active':''}" onclick="window.toggleLiveMatch('${m.docId}')" title="実況(Live)">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line></svg>
            </button>
            
            <button class="btn-icon-mini cloud-btn ${cloudClass}" onclick="window.publishMatch('${m.docId}')" title="${cloudTitle}">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 5.5-5.5 5.5 5.5 0 0 0-5.5-4.5z"></path>
                    ${hasChanges ? '<polyline points="16 16 12 12 8 16"></polyline><line x1="12" y1="12" x2="12" y2="21"></line>' : '<polyline points="9 11 12 14 22 4"></polyline>'}
                </svg>
            </button>
        </div>`;
    
    [1, 2].forEach(p => {
        const pk = "p"+p;
        const sk = "p"+p+"Score";
        
        const nameVal = (m["d_"+pk] !== undefined) ? m["d_"+pk] : (m[pk]||"");
        const sc = (m["d_"+sk] !== undefined) ? m["d_"+sk] : (m[sk]||0);
        const winName = (m["d_winner"] !== undefined) ? m["d_winner"] : m.winner;
        
        const isWin = (winName === nameVal && nameVal !== "");
        const ph = (p === 1) ? ph1 : ph2;
        const isBye = (nameVal === "Bye");
        const inputAttrs = isBye ? 'readonly tabindex="-1" style="color:#555; pointer-events:none;"' : '';

        const row = document.createElement("div");
        row.className = `player-row ${isWin?'winner':''}`;

        // ★追加: ドラッグ＆ドロップ用の属性を付与
        row.draggable = true;
        row.dataset.docId = m.docId;
        row.dataset.slot = pk;

        row.innerHTML = `
            <div class="name-area">
                <input class="name-input" value="${nameVal}" placeholder="${ph}"
                    data-doc-id="${m.docId}" data-slot="${pk}"
                    ${inputAttrs}
                    onchange="window.updM('${m.docId}','${pk}',this.value)"
                    onkeydown="window.handleInputKey(event, this)">
            </div>
            <div class="score-area">${sc}</div>
            <div class="ctrl-overlay">
                <button class="ctrl-btn btn-plus" onclick="window.addScore('${m.docId}','${pk}',${sc},${m.pointsToWin},'${nameVal}')">+</button>
                <button class="ctrl-btn btn-win" onclick="window.setWin('${m.docId}','${nameVal}')">W</button>
            </div>
        `;
        d.appendChild(row);
    });

    // ⚠️ 要対応バッジ — innerHTML 完了後に DOM 要素として差し込む (壊さないため)
    if (d.dataset.attentionBadge) {
        const badge = document.createElement("div");
        badge.className = "attention-badge";
        badge.title = d.dataset.attentionReason || "要対応";
        badge.textContent = "⚠";
        d.appendChild(badge);
    }

    // 画面外セルのアニメを paused にして CPU/GPU 負荷を抑える
    observeCellVisibility(d);

    return d;
}
// ==========================================
// ★修正: 左クリックパン機能 (ガード判定強化)
// ==========================================
function setupPan() {
    const wrapper = document.getElementById("bracket-wrapper");
    if (!wrapper) return;

    let isPanning = false;
    let startPageX, startPageY, initialScrollLeft, initialScrollTop;

    const onMouseMove = (e) => {
        if (!isPanning) return;
        e.preventDefault();
        const deltaX = e.pageX - startPageX;
        const deltaY = e.pageY - startPageY;
        wrapper.scrollLeft = initialScrollLeft - deltaX;
        wrapper.scrollTop = initialScrollTop - deltaY;
    };

    const onMouseUp = (e) => {
        if (e.button === 0) { 
            if (isPanning) {
                isPanning = false;
                wrapper.style.cursor = 'grab'; 
                document.body.classList.remove('is-panning');
                window.removeEventListener('mousemove', onMouseMove);
                window.removeEventListener('mouseup', onMouseUp);
            }
        }
    };

    wrapper.addEventListener('mousedown', (e) => {
        if(e.target.closest('input') || e.target.closest('button') || e.target.closest('select')) return;
        if(isPaintMode || isEraserMode || isSchedulingMode) return; 

        if (e.button === 0) { 
            isPanning = true;
            document.body.classList.add('is-panning');
            
            startPageX = e.pageX;
            startPageY = e.pageY;
            initialScrollLeft = wrapper.scrollLeft;
            initialScrollTop = wrapper.scrollTop;
            
            wrapper.style.cursor = 'grabbing';

            window.addEventListener('mousemove', onMouseMove);
            window.addEventListener('mouseup', onMouseUp);
        }
    });

    wrapper.addEventListener('wheel', (e) => {
        if (e.ctrlKey) {
            e.preventDefault();
            const delta = e.deltaY * -0.001;
            const newScale = Math.min(Math.max(0.5, zoomScale + delta), 2.0);
            if (newScale !== zoomScale) {
                zoomScale = newScale;
                document.getElementById("bracket-tree").style.transform = `scale(${zoomScale})`;
            }
        }
    }, { passive: false });
}

// ★ 現在の試合を「アナウンス中」として保存する関数
window.setAnnouncerMatch = async (matchId) => {
    if (!matchId) return;
    
    // Firestoreの config/appSettings に currentMatchId を書き込む
    try {
        const { doc, setDoc } = await import("https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js");
        const { db } = await import("./config.js");
        
        await setDoc(doc(db, "config", "appSettings"), {
            currentMatchId: matchId,
            updatedAt: Date.now()
        }, { merge: true });
        
        alert("この試合をアナウンス中に設定しました！");
    } catch(e) {
        console.error("Announcer set error:", e);
        alert("設定に失敗しました");
    }
};

// ★ アナウンスを解除する関数
window.clearAnnouncerMatch = async () => {
    try {
        const { doc, setDoc } = await import("https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js");
        const { db } = await import("./config.js");
        
        await setDoc(doc(db, "config", "appSettings"), {
            currentMatchId: null
        }, { merge: true });
        
        alert("アナウンスを解除しました");
    } catch(e) {
        console.error("Clear error:", e);
    }
};

// 順位表を表示する関数 (Buchholz式タイブレーカー対応)
window.showStandings = () => {
    if (!lastMatchesData || lastMatchesData.length === 0) return alert("データがありません");

    // --- 集計ロジック (既存と同じ) ---
    const stats = {}; 
    lastMatchesData.forEach(m => {
        if (!m.winner) return;
        const p1 = m.p1; const p2 = m.p2;
        if (!p1 || !p2) return;
        if (!stats[p1]) stats[p1] = { name: p1, wins: 0, opponents: [] };
        if (!stats[p2]) stats[p2] = { name: p2, wins: 0, opponents: [] };
        if (m.winner === p1) stats[p1].wins += 1;
        if (m.winner === p2) stats[p2].wins += 1;
        if (p2 !== "Bye") stats[p1].opponents.push(p2);
        if (p1 !== "Bye") stats[p2].opponents.push(p1);
    });

    const players = Object.values(stats);
    players.forEach(p => {
        let omw = 0;
        p.opponents.forEach(opName => {
            if (stats[opName]) omw += stats[opName].wins;
        });
        p.omw = omw;
    });

    players.sort((a, b) => {
        if (b.wins !== a.wins) return b.wins - a.wins;
        return b.omw - a.omw;
    });

    // ★ここで計算結果をグローバル変数に保持
    tempStandingsData = players;

    // --- 表示ロジック ---
    const tbody = document.getElementById("standings-list");
    if(!tbody) return;
    tbody.innerHTML = "";

    players.forEach((p, idx) => {
        const tr = document.createElement("tr");
        tr.style.borderBottom = "1px solid #333";
        let rankColor = "#ddd";
        if(idx === 0) rankColor = "#ffd700"; 
        if(idx === 1) rankColor = "#c0c0c0"; 
        if(idx === 2) rankColor = "#cd7f32"; 

        tr.innerHTML = `
            <td style="padding:10px 15px; color:${rankColor}; font-weight:bold;">${idx + 1}</td>
            <td style="padding:10px; font-weight:bold;">${p.name}</td>
            <td style="padding:10px; text-align:center; color:#00e676; font-weight:bold;">${p.wins}</td>
            <td style="padding:10px; text-align:center; color:#777;">${p.omw}</td>
        `;
        tbody.appendChild(tr);
    });

    // ★Adminモーダルに「公開ボタン」を追加 (HTML側に追加してもいいですが、JSで動的に挿入)
    const modalFooter = document.querySelector("#standings-modal div[style*='text-align:right']");
    if(modalFooter) {
        // 既存のボタンをクリアしないように注意しつつ、公開ボタンがなければ追加
        if(!document.getElementById("btn-pub-standings")) {
            const pubBtn = document.createElement("button");
            pubBtn.id = "btn-pub-standings";
            pubBtn.innerText = "📡 視聴者に公開";
            pubBtn.style.cssText = "background:#9147ff; color:#fff; border:none; padding:8px 20px; border-radius:4px; cursor:pointer; font-weight:bold; margin-right:10px;";
            pubBtn.onclick = window.publishStandings; // 関数割り当て
            modalFooter.insertBefore(pubBtn, modalFooter.firstChild);
        }
    }

    document.getElementById("standings-modal").style.display = "flex";
};


window.publishStandings = async () => {
    if(!currentSeedId || tempStandingsData.length === 0) return;
    
    if(!confirm("現在の順位表を視聴者画面に反映しますか？")) return;

    try {
        // 現在のラウンド数も推定して保存（最大ラウンド数）
        let currentRound = 0;
        lastMatchesData.forEach(m => { if(m.round > currentRound) currentRound = m.round; });

        // seedsドキュメントの一部として保存
        await updateDoc(doc(db, "seeds", currentSeedId), {
            standings: tempStandingsData,
            standingsRound: currentRound,
            updatedAt: Date.now()
        });
        
        alert("公開しました！\nViewer側の「順位表」ボタンから見られます。");
        
    } catch(e) {
        console.error(e);
        alert("保存エラー: " + e.message);
    }
};

// ==========================================
// ★Admin側ラウンド範囲表示
// ==========================================
function updateAdminRoundWidget() {
    const widget = document.getElementById('admin-round-widget');
    if (!widget) return;

    const keys = adminAllRoundKeys;
    if (keys.length <= 2) { widget.style.display = 'none'; return; }
    widget.style.display = 'flex';

    const label = document.getElementById('adm-rnw-label');
    const prevBtn = document.getElementById('adm-rnw-prev');
    const nextBtn = document.getElementById('adm-rnw-next');
    const changeBtn = document.getElementById('adm-rnw-change');
    if (!label) return;

    // 表示中のラウンド
    const visibleKeys = keys.filter(k => {
        if (adminRoundStart !== null && k < adminRoundStart) return false;
        if (adminRoundEnd !== null && k > adminRoundEnd) return false;
        return true;
    });

    if (visibleKeys.length === keys.length) {
        label.textContent = '全ラウンド表示中';
    } else {
        const sName = getRoundName(currentBracketTab, visibleKeys[0]);
        const eName = getRoundName(currentBracketTab, visibleKeys[visibleKeys.length - 1]);
        label.textContent = `${sName} 〜 ${eName}`;
    }

    // ◀▶ボタン
    const startIdx = keys.indexOf(visibleKeys[0]);
    const endIdx = keys.indexOf(visibleKeys[visibleKeys.length - 1]);

    if (prevBtn) {
        prevBtn.disabled = startIdx <= 0;
        prevBtn.onclick = startIdx > 0 ? () => shiftAdminRound(-1) : null;
    }
    if (nextBtn) {
        nextBtn.disabled = endIdx >= keys.length - 1;
        nextBtn.onclick = endIdx < keys.length - 1 ? () => shiftAdminRound(1) : null;
    }
    if (changeBtn) {
        changeBtn.onclick = () => openAdminRoundModal();
    }

    // ★ドロップダウンも同期更新
    syncAdminRoundDropdown();
}

// ==========================================
// ★ラウンド範囲ドロップダウン（即時変更）
// ==========================================
function syncAdminRoundDropdown() {
    const ddWrap = document.getElementById('admin-round-dropdown');
    if (!ddWrap) return;

    const keys = adminAllRoundKeys;
    if (keys.length <= 2) { ddWrap.style.display = 'none'; return; }
    ddWrap.style.display = 'flex';

    const selFrom = document.getElementById('adm-dd-from');
    const selTo = document.getElementById('adm-dd-to');
    const resetBtn = document.getElementById('adm-dd-reset');
    const shiftLeft = document.getElementById('adm-dd-shift-left');
    const shiftRight = document.getElementById('adm-dd-shift-right');
    if (!selFrom || !selTo) return;

    // 現在のselect値を保持してから再構築
    const curFrom = adminRoundStart ?? keys[0];
    const curTo = adminRoundEnd ?? keys[keys.length - 1];

    // オプション再構築（ラウンド一覧が変わった場合に対応）
    selFrom.innerHTML = '';
    selTo.innerHTML = '';
    keys.forEach(k => {
        const name = getRoundName(currentBracketTab, k);
        selFrom.add(new Option(name, k));
        selTo.add(new Option(name, k));
    });

    selFrom.value = curFrom;
    selTo.value = curTo;

    // 「全表示」ボタンのハイライト
    const isAll = adminRoundStart === null && adminRoundEnd === null;
    if (resetBtn) resetBtn.classList.toggle('active', isAll);

    // ◀▶シフトボタンの有効/無効
    const startIdx = keys.indexOf(curFrom);
    const endIdx = keys.indexOf(curTo);
    if (shiftLeft) {
        shiftLeft.disabled = startIdx <= 0;
        shiftLeft.onclick = () => shiftAdminRoundDD(-1);
    }
    if (shiftRight) {
        shiftRight.disabled = endIdx >= keys.length - 1;
        shiftRight.onclick = () => shiftAdminRoundDD(1);
    }

    // イベントリスナー（毎回再設定して重複防止）
    selFrom.onchange = onAdminDdChange;
    selTo.onchange = onAdminDdChange;
    if (resetBtn) resetBtn.onclick = onAdminDdReset;
}

function shiftAdminRoundDD(dir) {
    const keys = adminAllRoundKeys;
    if (keys.length === 0) return;

    const start = adminRoundStart ?? keys[0];
    const end = adminRoundEnd ?? keys[keys.length - 1];
    const startIdx = keys.indexOf(start);
    const endIdx = keys.indexOf(end);

    const newStartIdx = startIdx + dir;
    const newEndIdx = endIdx + dir;
    if (newStartIdx < 0 || newEndIdx > keys.length - 1) return;

    adminRoundStart = keys[newStartIdx];
    adminRoundEnd = keys[newEndIdx];

    if (lastMatchesData.length > 0) renderTree(lastMatchesData);
}

function onAdminDdChange() {
    const selFrom = document.getElementById('adm-dd-from');
    const selTo = document.getElementById('adm-dd-to');
    if (!selFrom || !selTo) return;

    let f = parseInt(selFrom.value), t = parseInt(selTo.value);
    if (f > t) [f, t] = [t, f];

    const keys = adminAllRoundKeys;
    // 全範囲選択なら null に戻す
    if (f === keys[0] && t === keys[keys.length - 1]) {
        adminRoundStart = null;
        adminRoundEnd = null;
    } else {
        adminRoundStart = f;
        adminRoundEnd = t;
    }

    if (lastMatchesData.length > 0) renderTree(lastMatchesData);
}

function onAdminDdReset() {
    adminRoundStart = null;
    adminRoundEnd = null;
    if (lastMatchesData.length > 0) renderTree(lastMatchesData);
}

function getRoundName(type, roundNum) {
    if (type === 'FINAL') return roundNum >= 1000 ? 'GF Reset' : 'Grand Final';
    const prefix = type === 'WINNERS' ? 'W' : 'L';
    return `${prefix} R${roundNum}`;
}

function shiftAdminRound(dir) {
    const keys = adminAllRoundKeys;
    if (keys.length === 0) return;
    
    const start = adminRoundStart ?? keys[0];
    const end = adminRoundEnd ?? keys[keys.length - 1];
    const startIdx = keys.indexOf(start);
    const endIdx = keys.indexOf(end);
    
    const newStartIdx = Math.max(0, Math.min(keys.length - 1, startIdx + dir));
    const newEndIdx = Math.max(0, Math.min(keys.length - 1, endIdx + dir));
    
    adminRoundStart = keys[newStartIdx];
    adminRoundEnd = keys[newEndIdx];
    
    if (lastMatchesData.length > 0) renderTree(lastMatchesData);
}

window.openAdminRoundModal = () => {
    const modal = document.getElementById('admin-round-modal');
    if (!modal) return;
    const keys = adminAllRoundKeys;
    if (keys.length === 0) return;
    
    const selFrom = document.getElementById('adm-round-from');
    const selTo = document.getElementById('adm-round-to');
    if (!selFrom || !selTo) return;
    
    selFrom.innerHTML = '';
    selTo.innerHTML = '';
    keys.forEach(k => {
        const name = getRoundName(currentBracketTab, k);
        selFrom.add(new Option(name, k));
        selTo.add(new Option(name, k));
    });
    
    selFrom.value = adminRoundStart ?? keys[0];
    selTo.value = adminRoundEnd ?? keys[keys.length - 1];
    
    const updatePreview = () => {
        const pv = document.getElementById('adm-round-preview');
        if (!pv) return;
        const fIdx = selFrom.selectedIndex, tIdx = selTo.selectedIndex;
        const count = Math.abs(tIdx - fIdx) + 1;
        pv.innerHTML = `表示範囲: ${selFrom.options[fIdx]?.text} 〜 ${selTo.options[tIdx]?.text}（${count}ラウンド）`;
    };
    selFrom.onchange = updatePreview;
    selTo.onchange = updatePreview;
    updatePreview();
    
    modal.classList.add('open');
};

window.closeAdminRoundModal = () => {
    const modal = document.getElementById('admin-round-modal');
    if (modal) modal.classList.remove('open');
};

window.applyAdminRound = () => {
    const selFrom = document.getElementById('adm-round-from');
    const selTo = document.getElementById('adm-round-to');
    if (!selFrom || !selTo) return;
    
    let f = parseInt(selFrom.value), t = parseInt(selTo.value);
    if (f > t) [f, t] = [t, f];
    adminRoundStart = f;
    adminRoundEnd = t;
    
    window.closeAdminRoundModal();
    if (lastMatchesData.length > 0) renderTree(lastMatchesData);
};

window.resetAdminRound = () => {
    adminRoundStart = null;
    adminRoundEnd = null;
    window.closeAdminRoundModal();
    if (lastMatchesData.length > 0) renderTree(lastMatchesData);
};

// ==========================================
// ★Admin側 プレイヤー名前検索
// ==========================================
let adminSearchSelectedPlayer = null;

window.toggleAdminSearch = () => {
    const panel = document.getElementById('admin-search-panel');
    if (!panel) return;
    if (panel.classList.contains('open')) {
        window.closeAdminSearch();
    } else {
        window.openAdminSearch();
    }
};

window.openAdminSearch = () => {
    const panel = document.getElementById('admin-search-panel');
    if (!panel) return;
    panel.classList.add('open');
    document.getElementById('adm-search-toggle')?.classList.add('active');
    adminSearchSelectedPlayer = null;
    const input = document.getElementById('adm-ps-input');
    if (input) { input.value = ''; input.focus(); }
    adminRenderSearchCandidates('');
};

window.closeAdminSearch = () => {
    const panel = document.getElementById('admin-search-panel');
    if (!panel) return;
    panel.classList.remove('open');
    document.getElementById('adm-search-toggle')?.classList.remove('active');
    adminSearchSelectedPlayer = null;
    adminClearSearchHighlights();
};

window.resetAdminPlayerSearch = () => {
    adminSearchSelectedPlayer = null;
    const input = document.getElementById('adm-ps-input');
    if (input) input.value = '';
    adminRenderSearchCandidates('');
    adminClearSearchHighlights();
};

function adminCollectAllPlayerNames() {
    const names = new Set();
    lastMatchesData.forEach(m => {
        if (m.p1 && m.p1.trim() !== '' && m.p1 !== 'Bye') names.add(m.p1);
        if (m.p2 && m.p2.trim() !== '' && m.p2 !== 'Bye') names.add(m.p2);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'ja'));
}

function adminRenderSearchCandidates(queryStr) {
    const content = document.getElementById('adm-ps-content');
    const hitCount = document.getElementById('adm-ps-hit-count');
    if (!content) return;

    const allNames = adminCollectAllPlayerNames();
    const q = queryStr.toLowerCase().trim();
    const filtered = q === '' ? allNames : allNames.filter(n => n.toLowerCase().includes(q));

    if (hitCount) hitCount.textContent = `${filtered.length} 名`;

    content.innerHTML = `<div class="ps-candidates" id="adm-ps-candidates"></div>`;
    const container = document.getElementById('adm-ps-candidates');

    filtered.forEach(name => {
        const chip = document.createElement('div');
        chip.className = 'ps-name-chip';
        chip.textContent = name;
        chip.onclick = () => adminSelectPlayer(name);
        container.appendChild(chip);
    });

    if (filtered.length === 0) {
        container.innerHTML = '<div style="padding:12px; color:#555; font-size:12px; text-align:center;">該当なし</div>';
    }

    adminClearSearchHighlights();
}

function adminSelectPlayer(playerName) {
    adminSearchSelectedPlayer = playerName;
    const content = document.getElementById('adm-ps-content');
    const hitCount = document.getElementById('adm-ps-hit-count');
    if (!content) return;

    const matches = lastMatchesData.filter(m => m.p1 === playerName || m.p2 === playerName);
    if (hitCount) hitCount.textContent = `${matches.length} 試合`;

    let html = `
        <div class="ps-match-header">
            <span class="ps-selected-name">${playerName}</span>
            <span class="ps-selected-label">の試合一覧</span>
            <button class="ps-reset-btn" onclick="window.resetAdminPlayerSearch()" title="検索をリセット">✕</button>
        </div>
        <div class="ps-match-list">
    `;

    matches.forEach(m => {
        const hasStream = m.stream && m.stream.trim() !== '';
        const isTarget1 = m.p1 === playerName;
        const isTarget2 = m.p2 === playerName;
        const w = m.winner;

        const rName = getRoundName(m.bracketType, m.round);

        // 範囲外チェック
        const isOutOfRange = adminIsRoundOutOfRange(m.bracketType, m.round);
        const rangeBadgeClass = isOutOfRange ? 'ps-round-badge out-of-range' : 'ps-round-badge';
        const rangeLabel = isOutOfRange ? `${rName}（範囲外）` : rName;

        html += `
            <div class="ps-result-item">
                <div class="ps-result-card" style="${isOutOfRange ? 'opacity:0.6;' : ''}">
                    <div class="ps-rc-status ${hasStream ? 'has-stream' : ''}">${hasStream ? '📺' : '—'}</div>
                    <div class="ps-rc-row ${w === m.p1 && m.p1 ? 'winner' : ''}">
                        <div class="ps-rc-bar ${w === m.p1 && m.p1 ? 'win' : ''}"></div>
                        <div class="ps-rc-name ${isTarget1 ? 'target' : ''}">${m.p1 || 'Wait...'}</div>
                        <div class="ps-rc-score ${w === m.p1 && m.p1 ? 'win-score' : ''}">${m.p1Score || 0}</div>
                    </div>
                    <div class="ps-rc-row ${w === m.p2 && m.p2 ? 'winner' : ''}">
                        <div class="ps-rc-bar ${w === m.p2 && m.p2 ? 'win' : ''}"></div>
                        <div class="ps-rc-name ${isTarget2 ? 'target' : ''}">${m.p2 || 'Wait...'}</div>
                        <div class="ps-rc-score ${w === m.p2 && m.p2 ? 'win-score' : ''}">${m.p2Score || 0}</div>
                    </div>
                </div>
                <div class="ps-result-meta">
                    <span class="${rangeBadgeClass}">${rangeLabel}</span>
                </div>
                <div class="ps-result-actions">
                    <button class="ps-btn-jump" onclick="event.stopPropagation(); adminSearchJump('${m.docId}', '${m.bracketType}', ${m.round})">📍 移動</button>
                </div>
            </div>
        `;
    });

    html += '</div>';
    content.innerHTML = html;
    adminApplySearchHighlights(playerName);
}

function adminIsRoundOutOfRange(bracketType, round) {
    if (bracketType !== currentBracketTab) return true;
    if (adminRoundStart !== null && round < adminRoundStart) return true;
    if (adminRoundEnd !== null && round > adminRoundEnd) return true;
    return false;
}

window.adminSearchJump = (docId, bracketType, round) => {
    // ブラケットタブ切替
    if (bracketType && bracketType !== currentBracketTab) {
        switchBracketTab(bracketType);
    }

    // ラウンド範囲外なら自動拡張
    if (adminRoundStart !== null || adminRoundEnd !== null) {
        let expanded = false;
        if (adminRoundStart !== null && round < adminRoundStart) { adminRoundStart = round; expanded = true; }
        if (adminRoundEnd !== null && round > adminRoundEnd) { adminRoundEnd = round; expanded = true; }
        if (expanded && lastMatchesData.length > 0) renderTree(lastMatchesData);
    }

    // スクロール + ハイライト
    setTimeout(() => {
        const card = document.getElementById(`card-${docId}`);
        if (card) {
            card.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
            card.classList.remove('blink-highlight');
            void card.offsetWidth;
            card.classList.add('blink-highlight');
        }
    }, 350);

    // 試合一覧を再描画（範囲外バッジ更新）
    if (adminSearchSelectedPlayer) {
        setTimeout(() => adminSelectPlayer(adminSearchSelectedPlayer), 100);
    }
};

function adminApplySearchHighlights(playerName) {
    adminClearSearchHighlights();
    if (!playerName) return;

    document.querySelectorAll('#bracket-tree .match-card').forEach(card => {
        const inputs = card.querySelectorAll('.name-input');
        let found = false;
        inputs.forEach(inp => {
            if (inp.value.trim() === playerName) {
                found = true;
                inp.classList.add('search-target-name');
            }
        });
        if (found) {
            card.classList.add('search-highlighted');
        } else {
            card.classList.add('search-dimmed');
        }
    });
}

function adminClearSearchHighlights() {
    document.querySelectorAll('#bracket-tree .search-highlighted').forEach(el => el.classList.remove('search-highlighted'));
    document.querySelectorAll('#bracket-tree .search-dimmed').forEach(el => el.classList.remove('search-dimmed'));
    document.querySelectorAll('#bracket-tree .search-target-name').forEach(el => el.classList.remove('search-target-name'));
}

// 入力イベント（デバウンス付き）
let adminSearchDebounce = null;
document.addEventListener('input', (e) => {
    if (e.target.id !== 'adm-ps-input') return;
    clearTimeout(adminSearchDebounce);
    adminSearchDebounce = setTimeout(() => {
        const val = e.target.value;
        if (adminSearchSelectedPlayer) {
            adminSearchSelectedPlayer = null;
            adminClearSearchHighlights();
        }
        adminRenderSearchCandidates(val);
    }, 150);
});

// renderTree後に検索ハイライトを再適用
const _origUpdateAdminRoundWidget = updateAdminRoundWidget;
updateAdminRoundWidget = function() {
    _origUpdateAdminRoundWidget();
    if (adminSearchSelectedPlayer) {
        adminApplySearchHighlights(adminSearchSelectedPlayer);
    }
};

// ==========================================
// 右クリックメニュー
// ==========================================
let contextMenuTarget = null;

window.showContextMenu = (e, docId) => {
    e.preventDefault();
    contextMenuTarget = docId;
    
    let menu = document.getElementById('match-context-menu');
    if (menu) menu.remove(); // 毎回再生成
    
    menu = document.createElement('div');
    menu.id = 'match-context-menu';
    menu.className = 'context-menu';
    
    const presets = window._cellTemplatePresets || {
        default:{name:'デフォルト',colors:{}},
        flame:{name:'🔥 炎',colors:{bgColor:'#1a0800',borderColor:'#ff6600',accentColor:'#ff6600'}},
        sakura:{name:'🌸 桜',colors:{bgColor:'#1a0f18',borderColor:'#f48fb1',accentColor:'#f48fb1'}},
        ice:{name:'❄ 氷',colors:{bgColor:'#0a1a2a',borderColor:'#64b5f6',accentColor:'#64b5f6'}},
        cloud:{name:'☁ 雲',colors:{bgColor:'#0d1f38',borderColor:'#4fc3f7',accentColor:'#4fc3f7'}},
        electric:{name:'⚡ 電撃',colors:{bgColor:'#0a0a1a',borderColor:'#ffeb3b',accentColor:'#ffeb3b'}},
        neon:{name:'🌈 ネオン',colors:{bgColor:'#0a0a0f',borderColor:'#9147ff',accentColor:'#9147ff'}},
        dark:{name:'💀 ダーク',colors:{bgColor:'#0a0505',borderColor:'#b71c1c',accentColor:'#b71c1c'}}
    };
    let tplItems = '';
    // sortOrder で並べ替え (heavy テンプレも自然に末尾へ並ぶ)
    const entries = Object.entries(presets).sort(([,a],[,b]) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
    for (const [id, tmpl] of entries) {
        const co = tmpl.colors||{};
        const bg = co.bgGradient||co.bgColor||'#1a1a1d';
        const bd = co.borderColor||'#444';
        const ac = co.accentColor||bd;
        const heavyMark = tmpl.heavy ? '<span style="margin-left:auto;font-size:9px;color:#ffb347;padding:1px 4px;border:1px solid #ffb347;border-radius:2px;">⚠ 重</span>' : '';
        const pv = id==='default'
            ? '<div style="width:18px;height:12px;border-radius:2px;background:#1a1a1d;border:1px solid #444;flex-shrink:0;"></div>'
            : `<div style="width:18px;height:12px;border-radius:2px;background:${bg};border:1px solid ${bd};box-shadow:0 0 4px ${ac}44;flex-shrink:0;"></div>`;
        tplItems += `<div class="context-menu-item ctx-tpl-item" onclick="window.applyTemplateFromMenu('${id}')" style="display:flex;align-items:center;gap:8px;">${pv}<span class="ctx-tpl-name">${tmpl.name||id}</span>${heavyMark}</div>`;
    }
    // 枠線サブメニュー (このセル単体の枠線モード上書き)
    const frameItems = `
        <div class="context-menu-item" onclick="window.applyFrameModeFromMenu(null)" style="display:flex;align-items:center;gap:8px;">
            <div style="width:18px;height:12px;border-radius:2px;background:transparent;border:1px dashed #666;flex-shrink:0;"></div>
            <span>既定 (全体設定に従う)</span>
        </div>
        <div class="context-menu-item" onclick="window.applyFrameModeFromMenu('bordered')" style="display:flex;align-items:center;gap:8px;">
            <div style="width:18px;height:12px;border-radius:2px;background:#1a1a1d;border:1px solid #888;flex-shrink:0;"></div>
            <span>枠あり</span>
        </div>
        <div class="context-menu-item" onclick="window.applyFrameModeFromMenu('none')" style="display:flex;align-items:center;gap:8px;">
            <div style="width:18px;height:12px;border-radius:2px;background:transparent;border:none;outline:1px dotted #555;flex-shrink:0;"></div>
            <span>枠なし</span>
        </div>
    `;

    // 現在の試合の要対応状態 (フラグ + 自動判定)
    const _curMatch = (lastMatchesData || []).find(x => x.docId === docId) || {};
    const _attnNow = (typeof getAttentionInfo === "function") ? getAttentionInfo(_curMatch) : { needs:false };
    const _flagOn = _curMatch.attentionFlag === true;
    const attnLabel = _flagOn
        ? "✅ 要対応マークを解除"
        : (_attnNow.needs ? "⚠️ 要対応として手動マーク (自動検出済み)" : "⚠️ 要対応としてマーク");

    menu.innerHTML = `
        <div class="context-menu-item context-menu-submenu">
            🎨 テンプレート変更
            <div class="context-submenu ctx-tpl-grid">${tplItems}</div>
        </div>
        <div class="context-menu-item context-menu-submenu">
            🔲 枠線
            <div class="context-submenu" style="min-width:200px;">${frameItems}</div>
        </div>
        <div class="context-menu-divider"></div>
        <div class="context-menu-item" onclick="window.toggleAttentionFromMenu()">${attnLabel}</div>
        <div class="context-menu-divider"></div>
        <div class="context-menu-item" onclick="resetMatchFromMenu()">🔄 試合リセット</div>
    `;
    document.body.appendChild(menu);

    // position:fixed なので viewport 座標 (clientX/Y) で配置
    const PAD = 6;
    let x = e.clientX, y = e.clientY;
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';
    menu.classList.add('visible');

    // メインメニューを画面内にクランプ (右/下にはみ出したら寄せる・左上端も0以上)
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth - PAD) x = Math.max(PAD, window.innerWidth - rect.width - PAD);
    if (rect.bottom > window.innerHeight - PAD) y = Math.max(PAD, window.innerHeight - rect.height - PAD);
    menu.style.left = x + 'px';
    menu.style.top = y + 'px';

    // サブメニュー(▶展開)を画面内に収める: hover 時に右/下の空きを見て反転・上シフト
    menu.querySelectorAll('.context-menu-submenu').forEach(item => {
        item.addEventListener('mouseenter', () => {
            const sub = item.querySelector('.context-submenu');
            if (!sub) return;
            // リセット
            item.classList.remove('flip-left');
            sub.style.top = '0';
            // 右に空きが無ければ左へ展開
            const itemR = item.getBoundingClientRect();
            const subW = sub.offsetWidth || 180;
            if (itemR.right + subW > window.innerWidth - PAD) item.classList.add('flip-left');
            // 下にはみ出すなら上方向へシフト (max-height で高さは 70vh 以内)
            requestAnimationFrame(() => {
                const r = sub.getBoundingClientRect();
                if (r.bottom > window.innerHeight - PAD) {
                    const shift = r.bottom - (window.innerHeight - PAD);
                    sub.style.top = (-shift) + 'px';
                }
            });
        });
    });
};

window.hideContextMenu = () => {
    const menu = document.getElementById('match-context-menu');
    if (menu) menu.classList.remove('visible');
    contextMenuTarget = null;
};

window.applyTemplateFromMenu = async (templateId) => {
    if (!contextMenuTarget) return;
    // 派手テンプレなら警告 (今後非表示にチェックすると以降スキップ)
    if (window.cellTplUI && window.cellTplUI.isHeavy && window.cellTplUI.isHeavy(templateId)) {
        const ok = await window.cellTplUI.confirmHeavyIfNeeded(templateId, 1);
        if (!ok) { hideContextMenu(); return; }
    }
    const val = (templateId === 'default') ? null : templateId;
    await updateDoc(doc(db, "matches", contextMenuTarget), { cellTemplateId: val, cellTheme: null });
    hideContextMenu();
};

// このセル単体に枠線モードを上書き設定 (null = 全体設定に従う)
window.applyFrameModeFromMenu = async (mode) => {
    if (!contextMenuTarget) return;
    const val = (mode === 'bordered' || mode === 'none') ? mode : null;
    await updateDoc(doc(db, "matches", contextMenuTarget), { frameMode: val });
    hideContextMenu();
};

// 要対応フラグをトグル (右クリックメニュー)
window.toggleAttentionFromMenu = async () => {
    if (!contextMenuTarget) return;
    const m = (lastMatchesData || []).find(x => x.docId === contextMenuTarget);
    const next = !(m && m.attentionFlag === true);
    let reason = null;
    if (next) {
        reason = prompt("要対応とする理由 (任意・空でも OK)", (m && m.attentionReason) || "");
        if (reason === null) { hideContextMenu(); return; } // キャンセル
    }
    const payload = { attentionFlag: next };
    if (next) payload.attentionReason = (reason || "").trim();
    else      payload.attentionReason = "";
    try {
        await updateDoc(doc(db, "matches", contextMenuTarget), payload);
    } catch(e) {
        console.error("attention flag update failed:", e);
        alert("更新に失敗しました: " + e.message);
    }
    hideContextMenu();
};

// 旧テーマ互換
window.applyThemeFromMenu = async (theme) => {
    window.applyTemplateFromMenu(theme === 'default' ? 'default' : theme);
};

window.resetMatchFromMenu = async () => {
    if (!contextMenuTarget) return;
    if (!confirm("この試合をリセットしますか？")) return;
    await updateDoc(doc(db, "matches", contextMenuTarget), { 
        d_p1Score: 0, d_p2Score: 0, d_winner: null 
    });
    hideContextMenu();
};

// クリックで閉じる
document.addEventListener('click', (e) => {
    if (!e.target.closest('.context-menu')) {
        hideContextMenu();
    }
});



// ==========================================
// ★新規追加: テーマ一括適用機能 (デフォルト対応版)
// ==========================================
window.batchApplyTheme = async (mode) => {
    if (!lastMatchesData || lastMatchesData.length === 0) return alert("データがありません");

    // 1. デザイン設定モーダル内の選択中テーマを取得
    const selectedRadio = document.querySelector('input[name="cell-theme"]:checked');
    const themeLabel = selectedRadio ? selectedRadio.parentElement.querySelector('.theme-name').innerText : "デフォルト";
    const themeVal = selectedRadio ? selectedRadio.value : "default";
    
    // ★重要: 「デフォルト」も一つのテーマとして扱い、DB値は null で統一する
    const targetTheme = (themeVal === 'default') ? null : themeVal;

    // バリデーション
    // 'fill' (未設定に適用) の場合、適用したいテーマが「デフォルト」だと
    // 「未設定(デフォルト)にデフォルトを適用する」ことになり無意味なので警告を出す
    if (mode === 'fill' && targetTheme === null) {
        return alert("「デフォルト」は未設定状態と同じです。\n未設定セルに適用しても見た目は変わりません。");
    }

    // 2. 確認メッセージ
    let msg = "";
    if (mode === 'all') msg = `すべての試合のテーマを「${themeLabel}」に統一しますか？`;
    else if (mode === 'fill') msg = `現在テーマが設定されていない試合に「${themeLabel}」を適用しますか？\n(既に設定済みの場所は変更されません)`;
    else if (mode === 'reset') msg = "すべての試合のテーマ設定をリセット（デフォルトに戻す）しますか？";

    if (!confirm(msg)) return;

    // 3. 更新対象のリストアップ
    let updates = [];
    
    lastMatchesData.forEach(m => {
        let shouldUpdate = false;
        let newVal = null;

        // ★現在のテーマを正規化 (undefined や "default" 文字列も null 扱いにする)
        const currentTheme = (m.cellTheme && m.cellTheme !== 'default') ? m.cellTheme : null;

        if (mode === 'reset') {
            // リセット: 何か設定されていれば null に戻す
            if (currentTheme !== null) {
                shouldUpdate = true;
                newVal = null;
            }
        } else if (mode === 'all') {
            // 全適用: 現在の状態とターゲットが違えば更新
            // ※「デフォルト」を選択して全適用した場合も、ここで null に更新される
            if (currentTheme !== targetTheme) {
                shouldUpdate = true;
                newVal = targetTheme;
            }
        } else if (mode === 'fill') {
            // 未設定のみ: 現在が null (デフォルト) の場合だけ、ターゲット(非null)を適用
            if (currentTheme === null) {
                shouldUpdate = true;
                newVal = targetTheme;
            }
        }

        if (shouldUpdate) {
            updates.push({ docId: m.docId, data: { cellTheme: newVal } });
        }
    });

    if (updates.length === 0) return alert("変更が必要な箇所はありませんでした");

    // 4. バッチ書き込み実行 (分割処理)
    const chunkSize = 450; 
    let successCount = 0;

    try {
        for (let i = 0; i < updates.length; i += chunkSize) {
            const chunk = updates.slice(i, i + chunkSize);
            const batch = writeBatch(db);
            
            chunk.forEach(item => {
                const ref = doc(db, "matches", item.docId);
                batch.update(ref, item.data);
            });
            
            await batch.commit();
            successCount += chunk.length;
        }
        
        // 完了メッセージ
        alert(`${successCount}件のテーマを更新しました！`);
        
    } catch(e) {
        console.error(e);
        alert("更新中にエラーが発生しました: " + e.message);
    }
};

//console.log(`[Theme Debug] ${m.docId} にテーマ "${m.cellTheme}" を適用`);

// ==========================================
// ★新規追加: ドラッグ＆ドロップでのプレイヤー入れ替え
// ==========================================
let draggedPlayerInfo = null;

document.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.player-row');
    if (!row || !row.draggable) return;

    const input = row.querySelector('.name-input');
    draggedPlayerInfo = {
        docId: row.dataset.docId,
        slot: row.dataset.slot,
        name: input ? input.value : "",
        el: row
    };
    row.classList.add('dragging');
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
});

document.addEventListener('dragover', (e) => {
    const row = e.target.closest('.player-row');
    if (!row || !draggedPlayerInfo || row === draggedPlayerInfo.el) return;
    e.preventDefault();
    row.classList.add('drag-over');
});

document.addEventListener('dragleave', (e) => {
    const row = e.target.closest('.player-row');
    if (row) row.classList.remove('drag-over');
});

document.addEventListener('dragend', () => {
    if (draggedPlayerInfo && draggedPlayerInfo.el) draggedPlayerInfo.el.classList.remove('dragging');
    document.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
    draggedPlayerInfo = null;
});

document.addEventListener('drop', async (e) => {
    e.preventDefault();
    const targetRow = e.target.closest('.player-row');
    if (!targetRow || !draggedPlayerInfo || targetRow === draggedPlayerInfo.el) return;

    targetRow.classList.remove('drag-over');

    const targetInput = targetRow.querySelector('.name-input');
    const targetInfo = {
        docId: targetRow.dataset.docId,
        slot: targetRow.dataset.slot,
        name: targetInput ? targetInput.value : ""
    };

    const nameA = draggedPlayerInfo.name || "";
    const nameB = targetInfo.name || "";

    const dispA = nameA === "" ? "空枠" : nameA;
    const dispB = nameB === "" ? "空枠" : nameB;
    if (!confirm(`「${dispA}」と「${dispB}」の場所を入れ替えますか？`)) return;

    try {
        window.updM(draggedPlayerInfo.docId, draggedPlayerInfo.slot, nameB);
        window.updM(targetInfo.docId, targetInfo.slot, nameA);
        console.log(`[Swap] ${dispA} <-> ${dispB} の入れ替え完了`);
    } catch (err) {
        console.error("入れ替えエラー:", err);
        alert("入れ替えに失敗しました。");
    }
});