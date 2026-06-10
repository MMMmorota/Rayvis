import { collection, onSnapshot, query, orderBy, doc, where, getDoc } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";
import { db } from "./config.js";
import { applyZoom, changeChannel,getSpoilerState } from "./viewer.js";
import { PRESET_TEMPLATES } from "./cellTemplates.js";
import { applyCellTemplate, resolveTemplate } from "./cellTemplateRenderer.js";
import { observeCellVisibility } from "./cellVisibility.js";

let currentSeedId = null;
let currentSeedData = null;
let unsubscribeMatches = null;
let unsubscribeSeed = null; // ★seed doc リスナー (タブ切替時のリーク防止)

let lastMatchesData = [];
let currentView = "WINNERS"; 

// ★ PICK UP テキスト設定（長い場合はマーキースクロール）
const MAX_STATIC_LEN = 35; // この文字数以下なら静止表示
function setNowPlaying(text) {
    const el = document.getElementById("now-playing");
    if (!el) return;
    if (text.length > MAX_STATIC_LEN) {
        // テキストを2回繰り返してシームレスループ
        el.innerHTML = `<span class="status-text-inner">${text}\u00A0\u00A0\u00A0\u00A0\u00A0${text}\u00A0\u00A0\u00A0\u00A0\u00A0</span>`;
        el.classList.add('scrolling');
    } else {
        el.textContent = text;
        el.innerHTML = text;
        el.classList.remove('scrolling');
    }
} 
let vfxEnabled = false; 
let announcerMatchId = null;

// ★セルテンプレートキャッシュ
let cellTemplateCache = {};   // { templateId: templateData }
let currentSeedTemplateId = null; // 大会デフォルトのテンプレートID

// ★表示ラウンド範囲 (null = 全表示)
let roundRangeStart = null;
let roundRangeEnd = null;
let allRoundKeysCache = [];  // 現在表示中のbracketTypeの全ラウンドキー

// ★コンパクト表示モード (現在の回戦=未完了の最小回戦 以降のみ表示)
//   true  = 各ブラケットで「決着済みの前半回戦」を自動で畳む (初期値)
//   false = 全ラウンド or 手動範囲 (ユーザーが ◀▶/🎯 を操作 or トグルOFF)
//   viewer ユーザーごとの個人設定として localStorage に記憶。
let compactMode = (function () {
    try {
        const v = localStorage.getItem("rayvis_bracket_compact");
        return v === null ? true : v === "1"; // 初回はコンパクト
    } catch (e) { return true; }
})();
// 直近に描画したブラケットの可視ラウンド範囲 (◀▶でコンパクト解除する時の起点に使う)
let lastVisibleStartKey = null;
let lastVisibleEndKey = null;
export function initTourneyData() {
    const qSeeds = query(collection(db, "seeds"), orderBy("createdAt"));
    
    // 1. 大会シード一覧の監視
    onSnapshot(qSeeds, (snap) => {
        const nav = document.getElementById("sub-nav");
        if(!nav) return;
        const container = document.getElementById("bracket-container");
        if(!container) return;

        nav.innerHTML = "";
        let seeds = [];
        snap.forEach(d => seeds.push({id: d.id, ...d.data()}));
        
        // ★追加: URLパラメータで大会を絞り込む
        const urlParams = new URLSearchParams(window.location.search);
        const targetId = urlParams.get('id');

        if (targetId) {
            seeds = seeds.filter(s => s.id === targetId);
        }

        if(seeds.length === 0) { 
            container.innerHTML = "<div style='color:#555; padding:20px; text-align:center;'>データがありません</div>"; 
            return; 
        }
        
        seeds.forEach((s, idx) => {
            const btn = document.createElement("div");
            btn.className = `sub-tab ${s.id === currentSeedId ? 'active' : ''}`;
            btn.innerText = s.name;
            btn.onclick = () => switchSeed(s.id, s.name);
            nav.appendChild(btn);
            
            // 最初の1個（または指定された大会）を自動で開く
            if (!currentSeedId && idx === 0) switchSeed(s.id, s.name);
        });
    });

    // 2. 設定(appSettings)の監視
    onSnapshot(doc(db, "config", "appSettings"), (snap) => {
        const data = snap.data() || {};
        vfxEnabled = data.vfxEnabled === true;
        
        // アナウンスIDの取得と反映
        announcerMatchId = data.currentMatchId || null;
        
        if(lastMatchesData.length > 0) {
            renderBracket(lastMatchesData);
            if(typeof renderViewerSchedule === "function") renderViewerSchedule();
            updateHeaderText();
        }
    });
    
    window.switchViewerTab = switchViewerTab;

    // ★表示ラウンド選択ウィジェットの生成
    const navWrapper = document.querySelector(".nav-wrapper");
    if (navWrapper && !document.getElementById('round-nav-widget')) {
        const widget = document.createElement("div");
        widget.id = "round-nav-widget";
        widget.className = "round-nav-widget";
        widget.style.display = "none";
        widget.innerHTML = `
            <button class="rnw-change" id="rnw-compact" title="現在の回戦以降だけを表示 / 全体表示を切替">📐 コンパクト</button>
            <button class="rnw-arrow" id="rnw-prev" title="前のラウンドへ">◀</button>
            <span class="rnw-range" id="rnw-range-label">全ラウンド表示中</span>
            <button class="rnw-arrow" id="rnw-next" title="次のラウンドへ">▶</button>
            <button class="rnw-change" id="rnw-change" title="表示ラウンド選択">🎯 変更</button>
        `;
        navWrapper.appendChild(widget);
        widget.querySelector('#rnw-change').onclick = (e) => { e.stopPropagation(); openRoundSelectModal(); };
        widget.querySelector('#rnw-compact').onclick = (e) => { e.stopPropagation(); toggleBracketCompact(); };
    }

    // ★ラウンド選択モーダルの生成
    if (!document.getElementById('round-select-modal')) {
        const modal = document.createElement("div");
        modal.id = "round-select-modal";
        modal.className = "round-select-overlay";
        modal.innerHTML = `
            <div class="round-select-box">
                <div class="round-select-title">🎯 表示ラウンド選択</div>
                <div class="round-select-row">
                    <div class="round-select-label">開始</div>
                    <select class="round-select-sel" id="round-sel-from" onchange="updateRoundSelectPreview()"></select>
                </div>
                <div class="round-select-row">
                    <div class="round-select-label">終了</div>
                    <select class="round-select-sel" id="round-sel-to" onchange="updateRoundSelectPreview()"></select>
                </div>
                <div class="round-select-preview"></div>
                <div class="round-select-actions">
                    <button class="round-select-btn reset" onclick="resetRoundSelect()">リセット</button>
                    <button class="round-select-btn secondary" onclick="closeRoundSelectModal()">キャンセル</button>
                    <button class="round-select-btn primary" onclick="applyRoundSelect()">表示</button>
                </div>
            </div>
        `;
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeRoundSelectModal();
        });
        document.body.appendChild(modal);
    }

    // ★プレイヤー検索パネルの生成
    // ★プレイヤー検索パネルの生成
        if (!document.getElementById('player-search-panel')) {
            const controlsArea = document.querySelector('.controls-area');
            if (controlsArea) {
                // ★追加: 概要ページへ戻るリンクを生成 (a要素にして右クリック「新しいタブで開く」を可能に)
                const _backId = new URLSearchParams(window.location.search).get('id');
                const backBtn = document.createElement("a");
                backBtn.className = "ctrl-btn";
                backBtn.innerHTML = "🏠 概要へ戻る";
                backBtn.href = _backId ? `detail.html?id=${_backId}` : `index.html`;
                // 目立つように少し紫の背景色をつける
                backBtn.style.cssText = "border-color:#9147ff; color:#fff; background:rgba(145,71,255,0.2); font-weight:bold; margin-right:15px; text-decoration:none; display:inline-flex; align-items:center; justify-content:center;";
                
                // コントロールエリアの一番左に配置
                controlsArea.insertBefore(backBtn, controlsArea.firstChild);

                const searchBtn = document.createElement("button");
                searchBtn.id = "btn-player-search";
                searchBtn.className = "ctrl-btn";
                searchBtn.innerHTML = "🔍 検索";
                searchBtn.style.cssText = "border-color:#9147ff; color:#bf94ff; background:rgba(145,71,255,0.1);";
                searchBtn.onclick = () => togglePlayerSearch();
                
                const nowPlaying = controlsArea.querySelector('.status-text');
                if (nowPlaying) {
                    nowPlaying.after(searchBtn);
                } else {
                    backBtn.after(searchBtn); // 戻るボタンの横に配置
                }
            }

        const panel = document.createElement("div");
        panel.id = "player-search-panel";
        panel.className = "player-search-panel";
        panel.innerHTML = `
            <div class="ps-input-row">
                <div class="ps-input-box">
                    <span style="color:#888;">🔍</span>
                    <input type="text" id="ps-input" placeholder="プレイヤー名を入力..." autocomplete="off">
                </div>
                <span class="ps-hit-count" id="ps-hit-count"></span>
                <button class="ps-close-btn" onclick="closePlayerSearch()">✕</button>
            </div>
            <div class="ps-content" id="ps-content">
                <div class="ps-candidates" id="ps-candidates"></div>
            </div>
        `;
        const menuWrap = document.getElementById('bracket-menu-wrapper');
        if (menuWrap) {
            menuWrap.after(panel);
        } else {
            const navWrap = document.querySelector('.nav-wrapper');
            if (navWrap) navWrap.after(panel);
        }
    }

    // Ctrl+F ショートカット
    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
            const container = document.getElementById("view-tourney");
            if (container && container.classList.contains("active")) {
                e.preventDefault();
                openPlayerSearch();
            }
        }
    });

    // Tabキーでのタブ切り替え
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab') return;
        const active = document.activeElement;
        if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) return;

        const container = document.getElementById("view-tourney");
        if (!container || !container.classList.contains("active")) return;
        e.preventDefault();

        let modeList = [];
        const swissTabs = document.querySelectorAll(".swiss-tab-btn");
        if (swissTabs.length > 0) {
            swissTabs.forEach(btn => { modeList.push(btn.innerText.replace(" ", "_")); });
        } else {
            modeList = ["WINNERS", "LOSERS", "FINAL"];
        }

        let currIdx = modeList.indexOf(currentView);
        if (currIdx === -1) currIdx = 0;

        let nextIdx;
        if (e.shiftKey) nextIdx = (currIdx - 1 + modeList.length) % modeList.length;
        else nextIdx = (currIdx + 1) % modeList.length;
        
        window.switchViewerTab(modeList[nextIdx]);
    });
}

// ★追加: ヘッダーの「視聴中」テキストを更新する関数
function updateHeaderText() {
    if (!announcerMatchId || lastMatchesData.length === 0) return;
    
    const m = lastMatchesData.find(x => x.docId === announcerMatchId);
    if (m) {
        const p1 = m.p1 || "Wait...";
        const p2 = m.p2 || "Wait...";
        setNowPlaying(`PICK UP: ${p1} vs ${p2}`);
    }
}
export function switchViewerTab(mode) {
    // ★ bracketType変更時はラウンド範囲をリセット
    if (mode !== currentView) {
        roundRangeStart = null;
        roundRangeEnd = null;
    }
    currentView = mode;
    document.querySelectorAll('.bracket-tab-btn').forEach(btn => btn.classList.remove('active'));
    const activeBtn = document.getElementById(`v-tab-${mode.toLowerCase()}`);
    if(activeBtn) activeBtn.classList.add('active');
    
    if(lastMatchesData.length > 0) renderBracket(lastMatchesData);
}

// ==========================================
// ★高速化: 試合データの差分更新ロジック
// ==========================================
function switchSeed(id, name) {
    currentSeedId = id;
    document.querySelectorAll(".sub-tab").forEach(el => el.classList.toggle("active", el.innerText === name));
    
    // シード情報（順位表・スケジュール・アナウンス）
    // ★前タブの seed リスナーを解除してから張り直す (リーク防止)
    if (unsubscribeSeed) unsubscribeSeed();
    unsubscribeSeed = onSnapshot(doc(db, "seeds", id), async (docSnap) => {
        currentSeedData = docSnap.data();
        if(typeof renderViewerSchedule === "function") renderViewerSchedule();

        // ★追加: 全体アナウンスの表示制御 (クリックで閉じれる・テキスト変化で再表示)
        const banner = document.getElementById("global-announcement-banner");
        const bannerText = document.getElementById("global-announcement-text");
        if (banner && bannerText && currentSeedData) {
            const annText = (currentSeedData.announcement || "").trim();
            if (annText !== "") {
                bannerText.innerText = annText;
                // 同テキストを閉じていたら再表示しない (運営がテキストを変えたら自動復活)
                let dismissed = "";
                try { dismissed = localStorage.getItem("rayvis_dismissed_announcement") || ""; } catch(e) {}
                banner.style.display = (dismissed === annText) ? "none" : "block";
                // 一度だけクリックハンドラを登録 (既に付いていれば再登録しない)
                if (!banner.dataset.dismissBound) {
                    banner.dataset.dismissBound = "1";
                    banner.addEventListener("click", () => {
                        const cur = (bannerText.innerText || "").trim();
                        try { localStorage.setItem("rayvis_dismissed_announcement", cur); } catch(e) {}
                        banner.style.opacity = "0";
                        banner.style.transform = "translateY(-6px)";
                        setTimeout(() => {
                            banner.style.display = "none";
                            banner.style.opacity = "";
                            banner.style.transform = "";
                        }, 200);
                    });
                }
            } else {
                banner.style.display = "none";
            }
        }

        // ★セルテンプレート読み込み
        const tmplId = currentSeedData?.cellTemplateId || "default";
        if (tmplId !== currentSeedTemplateId) {
            currentSeedTemplateId = tmplId;
            // PRESET_TEMPLATESはimport済み
            // テンプレート変更時は全再描画
            if (lastMatchesData.length > 0) renderBracket(lastMatchesData);
        }
        
        // 順位表ボタン表示制御
        const btnStandings = document.getElementById("btn-standings-toggle");
        if(btnStandings) btnStandings.style.display = (currentSeedData && currentSeedData.type === "SWISS") ? "flex" : "none";
        
        // 順位表モーダル更新
        const modal = document.getElementById("viewer-standings-modal");
        if(modal && modal.classList.contains("open") && typeof renderViewerStandings === "function") {
            renderViewerStandings();
        }
    });
    
    if(unsubscribeMatches) unsubscribeMatches();
    const q = query(collection(db, "matches"), where("seedId", "==", id));
    
    unsubscribeMatches = onSnapshot(q, (snap) => {
        let allMatches = [];
        snap.forEach(d => allMatches.push({docId: d.id, ...d.data()}));
        
        // ソート
        allMatches.sort((a, b) => {
            const typeOrder = { "WINNERS": 1, "LOSERS": 2, "FINAL": 3 };
            if (a.bracketType !== b.bracketType) return (typeOrder[a.bracketType] || 9) - (typeOrder[b.bracketType] || 9);
            const rDiff = (parseInt(a.round) || 0) - (parseInt(b.round) || 0);
            if (rDiff !== 0) return rDiff;
            return (parseInt(a.index) || 0) - (parseInt(b.index) || 0);
        });
        
        lastMatchesData = allMatches;

        // ★差分検知
        const changes = snap.docChanges();
        const isStructuralChange = changes.some(c => c.type === 'added' || c.type === 'removed');
        const isFirstRender = document.getElementById("bracket-container").children.length === 0;

        if (isStructuralChange || isFirstRender) {
            // 構造変化（初回や追加削除）は全描画
            renderBracket(allMatches);
        } else {
            // ★中身の変更のみ（点数・名前）ならDOM直接更新！ (ここが軽量化のキモ)
            changes.forEach(change => {
                if (change.type === 'modified') {
                    const newData = allMatches.find(x => x.docId === change.doc.id);
                    if (newData) {
                        updateViewerCardDOM(newData);
                    }
                }
            });
        }

        if(typeof renderViewerSchedule === "function") renderViewerSchedule();
        updateHeaderText();
    });
}

// ==========================================
// ★新規追加: 視聴者側DOM更新関数 (Adminの軽量版)
// ==========================================
function updateViewerCardDOM(m) {
    const card = document.getElementById(`card-${m.docId}`);
    if(!card) return;

    // 1. テンプレート更新
    const newTmplId = m.cellTemplateId || m.cellTheme || currentSeedTemplateId || "default";
    const currentTmplId = card.getAttribute("data-cell-template") || "default";
    
    if (newTmplId !== currentTmplId) {
        applyCellTemplate(card, m);
    }

    // 2. 実況・アーカイブ状態
    const hasWinner = (m.winner !== null && m.winner !== undefined);
    const timeSinceEnd = m.endedAt ? (Date.now() - m.endedAt) : 999999999;
    const isArchive = (m.stream && hasWinner && timeSinceEnd > 15 * 60 * 1000);
    const hasStream = (m.stream && m.stream.trim() !== "");

    if (hasStream) card.classList.add('has-stream'); else card.classList.remove('has-stream');
    if (isArchive) card.classList.add('is-archive'); else card.classList.remove('is-archive');

    // 枠線オーバーライド (m.frameMode の変化を反映)
    card.classList.remove('frame-cell-bordered', 'frame-cell-none');
    if (m.frameMode === 'bordered') card.classList.add('frame-cell-bordered');
    else if (m.frameMode === 'none') card.classList.add('frame-cell-none');

    const streamBadge = isArchive ? '🔴 LOG' : '📺 LIVE';
    const btnLabel = isArchive ? 'ARCHIVE' : 'WATCH';
    
    // ストリームバッジ更新
    const statusDiv = card.querySelector('.stream-status div');
    if (statusDiv && statusDiv.firstElementChild) {
        statusDiv.firstElementChild.innerText = hasStream ? streamBadge : '';
    }
    
    const watchBtn = card.querySelector('.watch-btn');
    if(watchBtn) watchBtn.innerText = btnLabel;

    // ★重要: Infoバッジ (Map/Char) の更新処理を追加
    if (statusDiv) {
        let infoContainer = statusDiv.querySelector('.info-badge-container');
        const infoVal = m.info || "";

        if (infoVal) {
            const tooltipText = infoVal.replace(/\//g, '<br>');
            if (infoContainer) {
                // 既存があれば更新
                const span = infoContainer.querySelector('.match-info-badge');
                const tip = infoContainer.querySelector('.info-tooltip');
                if(span) span.innerText = infoVal;
                if(tip) tip.innerHTML = tooltipText;
            } else {
                // なければ新規追加
                const newHtml = `
                    <div class="info-badge-container" onclick="event.stopPropagation()" tabindex="0">
                        <span class="match-info-badge">${infoVal}</span>
                        <div class="info-tooltip">${tooltipText}</div>
                    </div>`;
                statusDiv.insertAdjacentHTML('beforeend', newHtml);
            }
        } else {
            // 値がなければ削除
            if (infoContainer) infoContainer.remove();
        }
    }

    // 3. プレイヤー行の更新
    const target = m.pointsToWin || 1;
    [1, 2].forEach(p => {
        const nameVal = (p===1) ? m.p1 : m.p2;
        const scoreVal = (p===1) ? (m.p1Score||0) : (m.p2Score||0);
        const winVal = m.winner;
        
        const rows = card.querySelectorAll('.p-row');
        const row = rows[p-1];
        if(!row) return;

        const nameEl = row.querySelector('.p-name');
        if(nameEl && nameEl.innerText !== nameVal) {
            nameEl.innerText = nameVal || "Wait...";
            // ★名前変更時にフォントサイズを再計算 (線形近似で1リフローに抑える)
            nameEl.style.fontSize = '';
            requestAnimationFrame(() => {
                const sw = nameEl.scrollWidth, cw = nameEl.clientWidth;
                if (cw > 0 && sw > cw) {
                    let target = Math.floor(13 * (cw / sw) * 0.97 * 2) / 2;
                    if (target < 8) target = 8;
                    if (target < 13) nameEl.style.fontSize = target + 'px';
                }
            });
        }

        const scoreEl = row.querySelector('.p-score');
        if(scoreEl && scoreEl.innerText !== String(scoreVal)) scoreEl.innerText = scoreVal;

        if(winVal === nameVal && nameVal) row.classList.add('winner'); else row.classList.remove('winner');

        const isReach = (scoreVal >= target - 1 && target > 1 && winVal !== nameVal);
        if(isReach) {
            row.classList.add('reach'); 
            if(scoreEl) scoreEl.classList.add('reach');
        } else {
            row.classList.remove('reach');
            if(scoreEl) scoreEl.classList.remove('reach');
        }
    });
    
    updateSpoilerStateForCard(card, m);
}

// ヘルパー: カード個別のネタバレクラス適用
function updateSpoilerStateForCard(card, m) {
    const isSpoilerOn = getSpoilerState();
    const hasPlayers = (m.p1 && m.p2);
    const isWinnersR1 = (m.bracketType === "WINNERS" && m.round === 1);

    card.classList.remove('spoiler-hidden', 'spoiler-names-only', 'no-spoiler');

    if (isSpoilerOn && hasPlayers) {
        if (isWinnersR1) card.classList.add('spoiler-names-only');
        else card.classList.add('spoiler-hidden');
    } else {
        card.classList.add('no-spoiler');
    }
}

// 2. ★新規追加: 順位表モーダルの開閉と描画
window.toggleStandingsModal = () => {
    const modal = document.getElementById("viewer-standings-modal");
    if(!modal) return;
    
    modal.classList.toggle("open");
    
    if(modal.classList.contains("open")) {
        renderViewerStandings();
    }
};

function renderViewerStandings() {
    const tbody = document.getElementById("viewer-standings-list");
    const roundSpan = document.getElementById("std-round-val");
    if(!tbody || !currentSeedData) return;
    
    const list = currentSeedData.standings || [];
    const round = currentSeedData.standingsRound || "-";
    
    if(roundSpan) roundSpan.innerText = round;
    tbody.innerHTML = "";
    
    if(list.length === 0) {
        tbody.innerHTML = "<tr><td colspan='4' style='text-align:center; padding:20px; color:#777;'>順位データはまだありません</td></tr>";
        return;
    }

    list.forEach((p, idx) => {
        const tr = document.createElement("tr");
        
        let rankClass = "";
        if(idx === 0) rankClass = "rank-1";
        if(idx === 1) rankClass = "rank-2";
        if(idx === 2) rankClass = "rank-3";

        tr.innerHTML = `
            <td class="${rankClass}">${idx + 1}</td>
            <td style="font-weight:bold;">${p.name}</td>
            <td style="text-align:center; color:#00e676;">${p.wins}</td>
            <td style="text-align:center; color:#aaa;">${p.omw}</td>
        `;
        tbody.appendChild(tr);
    });
}

function renderBracket(matches) {
    const container = document.getElementById("bracket-container");
    container.innerHTML = "";
    
    // ★ナビバーがcontainerの外にある場合も削除
    const oldNav = container.parentElement?.querySelector(':scope > .round-nav-bar');
    if (oldNav) oldNav.remove();
    
    if (vfxEnabled) container.classList.add('vfx-on');
    else container.classList.remove('vfx-on');

    const isSwiss = matches.some(m => m.bracketType === "SWISS");
    const menuBtn = document.getElementById("menu-toggle-btn");
    const tabContainer = document.querySelector(".bracket-tabs");

    if (isSwiss) {
        // メニューボタンを表示（スイスでも切り替え必要なので）
        if(menuBtn) {
            menuBtn.style.display = "block";
            menuBtn.innerText = "▼ 表示切り替え (ROUNDS)";
        }

        // 既存の固定タブを隠す
        const staticTabs = ["v-tab-winners", "v-tab-losers", "v-tab-final"];
        staticTabs.forEach(id => {
            const el = document.getElementById(id);
            if(el) el.style.display = "none";
        });
        
        // スイス用タブの再生成
        document.querySelectorAll(".swiss-tab-btn").forEach(e => e.remove());

        let maxR = 0;
        matches.forEach(m => { if(m.round > maxR) maxR = m.round; });

        // 初期表示設定
        if (!currentView.startsWith("ROUND_")) {
            currentView = "ROUND_" + maxR; 
        }

        // 動的タブ生成
        for(let r=1; r<=maxR; r++) {
            const btn = document.createElement("button");
            btn.className = "bracket-tab-btn swiss-tab-btn";
            btn.innerText = `ROUND ${r}`;
            // activeクラス付与
            if (currentView === `ROUND_${r}`) btn.classList.add("active");
            
            btn.onclick = () => switchViewerTab(`ROUND_${r}`);
            tabContainer.appendChild(btn);
        }

        // ★選択中のラウンドのみ描画
        const targetRound = parseInt(currentView.replace("ROUND_", ""));
        const sub = matches.filter(m => m.round === targetRound);
        
        const sec = document.createElement("div");
        sec.className = "bracket-section";
        sec.innerHTML = `<h3 style='margin:0 0 20px 0; font-size:14px; border-bottom:1px solid #333; padding-bottom:5px; width:100%; text-align:center;'>ROUND ${targetRound}</h3><div class='tree-flex'></div>`;
        container.appendChild(sec);
        
        renderSubTree(sub, sec.querySelector(".tree-flex"), "SWISS", currentSeedData);

    } else {
        // 通常トーナメント
        if(menuBtn) {
            menuBtn.style.display = "block";
            menuBtn.innerText = "▼ 表示切り替え (WINNERS / LOSERS / FINAL)";
        }
        
        // 固定タブを表示
        const staticTabs = ["v-tab-winners", "v-tab-losers", "v-tab-final"];
        staticTabs.forEach(id => {
            const el = document.getElementById(id);
            if(el) {
                el.style.display = "inline-block";
                el.classList.remove("active");
                // 現在のビューと一致すればactive
                const modeName = id.replace("v-tab-", "").toUpperCase();
                if(modeName === "FINAL" && currentView === "FINAL") el.classList.add("active");
                if(modeName === "WINNERS" && currentView === "WINNERS") el.classList.add("active");
                if(modeName === "LOSERS" && currentView === "LOSERS") el.classList.add("active");
            }
        });
        document.querySelectorAll(".swiss-tab-btn").forEach(e => e.remove());
        
        if (currentView.startsWith("ROUND_")) currentView = "WINNERS";

        // 全セクション描画 (display制御は switchViewerTab でやる想定だが、
        // renderBracket内でフィルタリングして描画するのが今のロジック)
        
        // ★修正: ここでは既存ロジック通り、currentView に一致するものだけ描画する
        const winners = matches.filter(m => m.bracketType === "WINNERS");
        const losers = matches.filter(m => m.bracketType === "LOSERS");
        const finals = matches.filter(m => m.bracketType === "FINAL");

        if (currentView === "WINNERS") {
            const wbDiv = document.createElement("div");
            wbDiv.className = "bracket-section";
            wbDiv.id = "section-winners";
            wbDiv.innerHTML = "<h3 style='...'>WINNERS BRACKET</h3><div class='tree-flex' id='wb-tree'></div>";
            container.appendChild(wbDiv);
            renderSubTreeFiltered(winners, wbDiv.querySelector("#wb-tree"), "WINNERS", currentSeedData, container);
        } 
        else if (currentView === "LOSERS") {
            const lbDiv = document.createElement("div");
            lbDiv.className = "bracket-section";
            lbDiv.id = "section-losers";
            lbDiv.innerHTML = "<h3 style='...'>LOSERS BRACKET</h3><div class='tree-flex' id='lb-tree'></div>";
            container.appendChild(lbDiv);
            renderSubTreeFiltered(losers, lbDiv.querySelector("#lb-tree"), "LOSERS", currentSeedData, container);
        } 
        else if (currentView === "FINAL") {
            const gfDiv = document.createElement("div");
            gfDiv.className = "bracket-section";
            gfDiv.id = "section-final";
            gfDiv.innerHTML = "<h3 style='...'>GRAND FINAL</h3><div class='tree-flex' id='gf-tree' style='justify-content:center;'></div>";
            container.appendChild(gfDiv);
            renderSubTreeFiltered(finals, gfDiv.querySelector("#gf-tree"), "FINAL", currentSeedData, container);
        }
    }
    
    applyZoom();
    // ★レンダリング後に名前の自動縮小を実行
    autoFitNames(container);
    // ★検索ハイライトを再適用
    if (searchSelectedPlayer) {
        applySearchHighlights(searchSelectedPlayer);
    }
}
// ============================================
// ★ プレイヤー名前検索システム
// ============================================

let searchSelectedPlayer = null; // 現在選択中のプレイヤー名

function togglePlayerSearch() {
    const panel = document.getElementById('player-search-panel');
    if (!panel) return;
    if (panel.classList.contains('open')) {
        closePlayerSearch();
    } else {
        openPlayerSearch();
    }
}

function openPlayerSearch() {
    const panel = document.getElementById('player-search-panel');
    if (!panel) return;
    panel.classList.add('open');
    searchSelectedPlayer = null;
    const input = document.getElementById('ps-input');
    if (input) { input.value = ''; input.focus(); }
    renderSearchCandidates('');
}

function closePlayerSearch() {
    const panel = document.getElementById('player-search-panel');
    if (!panel) return;
    panel.classList.remove('open');
    searchSelectedPlayer = null;
    clearSearchHighlights();
}

// 全プレイヤー名をユニークに収集
function collectAllPlayerNames() {
    const names = new Set();
    lastMatchesData.forEach(m => {
        if (m.p1 && m.p1.trim() !== '') names.add(m.p1);
        if (m.p2 && m.p2.trim() !== '') names.add(m.p2);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'ja'));
}

// Step1-2: 候補チップを表示（入力フィルタリング対応）
function renderSearchCandidates(query) {
    const content = document.getElementById('ps-content');
    const hitCount = document.getElementById('ps-hit-count');
    if (!content) return;

    const allNames = collectAllPlayerNames();
    const q = query.toLowerCase().trim();
    const filtered = q === '' ? allNames : allNames.filter(n => n.toLowerCase().includes(q));

    if (hitCount) hitCount.textContent = `${filtered.length} 名`;

    // 候補チップHTMLに切り替え（contentを丸ごと置換）
    content.innerHTML = `<div class="ps-candidates" id="ps-candidates"></div>`;
    const newContainer = document.getElementById('ps-candidates');

    filtered.forEach(name => {
        const chip = document.createElement('div');
        chip.className = 'ps-name-chip';
        chip.textContent = name;
        chip.onclick = () => selectPlayer(name);
        newContainer.appendChild(chip);
    });

    if (filtered.length === 0) {
        newContainer.innerHTML = '<div style="padding:12px; color:#555; font-size:12px; text-align:center;">該当なし</div>';
    }

    clearSearchHighlights();
}

// Step3: プレイヤーを選択 → 試合セル一覧を表示
function selectPlayer(playerName) {
    searchSelectedPlayer = playerName;
    const content = document.getElementById('ps-content');
    const hitCount = document.getElementById('ps-hit-count');
    if (!content) return;

    // このプレイヤーが出場する全試合を収集
    const matches = lastMatchesData.filter(m => m.p1 === playerName || m.p2 === playerName);

    if (hitCount) hitCount.textContent = `${matches.length} 試合`;

    // 試合セル一覧HTMLを生成
    let html = `
        <div class="ps-match-header">
            <span class="ps-selected-name">${playerName}</span>
            <span class="ps-selected-label">の試合一覧</span>
            <button class="ps-reset-btn" onclick="resetPlayerSearch()" title="検索をリセット">✕</button>
        </div>
        <div class="ps-match-list">
    `;

    matches.forEach(m => {
        const hasStream = m.stream && m.stream.trim() !== '';
        const hasWinner = m.winner !== null && m.winner !== undefined;
        const isArchive = hasStream && hasWinner;
        const isTarget1 = m.p1 === playerName;
        const isTarget2 = m.p2 === playerName;
        const w = m.winner;

        // ラウンド名取得
        const nameKey = `${m.bracketType}_${m.round}`;
        const rName = (currentSeedData && currentSeedData.roundNames && currentSeedData.roundNames[nameKey])
            || `${m.bracketType} R${m.round}`;

        // 範囲外チェック
        const isOutOfRange = isRoundOutOfRange(m.round);
        const rangeBadgeClass = isOutOfRange ? 'ps-round-badge out-of-range' : 'ps-round-badge';
        const rangeLabel = isOutOfRange ? `${rName}（範囲外）` : rName;

        // 視聴ボタン
        const watchHtml = hasStream
            ? `<button class="ps-btn-watch" onclick="event.stopPropagation(); searchWatchMatch('${m.docId}', '${m.stream}', '${(m.p1||'TBD').replace(/'/g,"\\'")}', '${(m.p2||'TBD').replace(/'/g,"\\'")}', ${isArchive})">${isArchive ? '🔴 アーカイブ' : '📺 視聴'}</button>`
            : `<button class="ps-btn-watch disabled" disabled>配信なし</button>`;

        html += `
            <div class="ps-result-item">
                <div class="ps-result-card" style="${isOutOfRange ? 'opacity:0.6;' : ''}">
                    <div class="ps-rc-status ${hasStream ? 'has-stream' : ''}">${hasStream ? (isArchive ? '🔴 LOG' : '📺 LIVE') : '—'}</div>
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
                    ${watchHtml}
                    <button class="ps-btn-jump" onclick="event.stopPropagation(); searchJumpToMatch('${m.docId}', '${m.bracketType}', ${m.round})">📍 移動</button>
                </div>
            </div>
        `;
    });

    html += '</div>';
    content.innerHTML = html;

    // ブラケット上のハイライト
    applySearchHighlights(playerName);
}

function isRoundOutOfRange(round) {
    if (roundRangeStart === null && roundRangeEnd === null) return false;
    if (roundRangeStart !== null && round < roundRangeStart) return true;
    if (roundRangeEnd !== null && round > roundRangeEnd) return true;
    return false;
}

// 候補一覧に戻る
function backToSearchCandidates() {
    searchSelectedPlayer = null;
    const input = document.getElementById('ps-input');
    renderSearchCandidates(input ? input.value : '');
}

// 視聴ボタン
function searchWatchMatch(docId, stream, p1, p2, isArchive) {
    const typeText = isArchive ? "ARCHIVE" : "LIVE";
    setNowPlaying(`${typeText}: ${p1} vs ${p2}`);
    changeChannel(stream);
}

// 移動ボタン（範囲自動拡張 + スクロール）
function searchJumpToMatch(docId, bracketType, round) {
    // 1. ブラケットタイプが違えば切り替え
    if (bracketType && currentView !== bracketType) {
        // タブ切り替え時にラウンド範囲はリセットされるが、
        // ここでは保持して拡張したいので一時的にリセット無効化
        const savedStart = roundRangeStart;
        const savedEnd = roundRangeEnd;
        window.switchViewerTab(bracketType);
        roundRangeStart = savedStart;
        roundRangeEnd = savedEnd;
    }

    // 2. ラウンド範囲外なら自動拡張
    if (roundRangeStart !== null || roundRangeEnd !== null) {
        let expanded = false;
        if (roundRangeStart !== null && round < roundRangeStart) {
            roundRangeStart = round;
            expanded = true;
        }
        if (roundRangeEnd !== null && round > roundRangeEnd) {
            roundRangeEnd = round;
            expanded = true;
        }
        if (expanded) {
            // 再レンダリング
            if (lastMatchesData.length > 0) renderBracket(lastMatchesData);
        }
    }

    // 3. セルにスクロール + ハイライト
    setTimeout(() => {
        const targetCard = document.getElementById(`card-${docId}`);
        if (targetCard) {
            targetCard.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
            targetCard.classList.remove('blink-highlight');
            void targetCard.offsetWidth;
            targetCard.classList.add('blink-highlight');
        }
    }, 350);

    // 試合一覧を再描画（範囲外バッジの更新）
    if (searchSelectedPlayer) {
        setTimeout(() => selectPlayer(searchSelectedPlayer), 100);
    }
}

// ブラケット上のハイライト
function applySearchHighlights(playerName) {
    clearSearchHighlights();
    if (!playerName) return;

    const allCards = document.querySelectorAll('.match-card');
    allCards.forEach(card => {
        const names = card.querySelectorAll('.p-name');
        let found = false;
        names.forEach(nameEl => {
            if (nameEl.textContent.trim() === playerName) {
                found = true;
                nameEl.classList.add('search-target-name');
            }
        });
        if (found) {
            card.classList.add('search-highlighted');
        } else {
            card.classList.add('search-dimmed');
        }
    });
}

function clearSearchHighlights() {
    document.querySelectorAll('.search-highlighted').forEach(el => el.classList.remove('search-highlighted'));
    document.querySelectorAll('.search-dimmed').forEach(el => el.classList.remove('search-dimmed'));
    document.querySelectorAll('.search-target-name').forEach(el => el.classList.remove('search-target-name'));
}

// 入力イベント（デバウンス付き）
let searchDebounceTimer = null;
document.addEventListener('input', (e) => {
    if (e.target.id !== 'ps-input') return;
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
        const val = e.target.value;
        if (searchSelectedPlayer) {
            // プレイヤー選択中に入力 → 候補一覧に戻る
            searchSelectedPlayer = null;
            clearSearchHighlights();
        }
        renderSearchCandidates(val);
    }, 150);
});

// 検索リセット（✕ボタン）→ 入力クリア + 候補一覧に戻る
function resetPlayerSearch() {
    searchSelectedPlayer = null;
    const input = document.getElementById('ps-input');
    if (input) input.value = '';
    renderSearchCandidates('');
    clearSearchHighlights();
}

// グローバル公開
window.togglePlayerSearch = togglePlayerSearch;
window.openPlayerSearch = openPlayerSearch;
window.closePlayerSearch = closePlayerSearch;
window.resetPlayerSearch = resetPlayerSearch;
window.searchWatchMatch = searchWatchMatch;
window.searchJumpToMatch = searchJumpToMatch;

// ★コンパクト表示用: このブラケットで「未完了の試合を含む最も早い回戦」の index を返す。
//   - 勝者未確定の試合が1つでもある回戦が「未完了」。
//   - 全回戦が決着済み(大会終了)なら最終回戦のみ表示 (チャンピオンが見える)。
//   - 1回戦が未完了(=未開始/進行中)なら index 0 → 実質全回戦表示 (前に畳む対象が無い)。
function computeCurrentRoundStartIdx(allKeys, rounds) {
    for (let i = 0; i < allKeys.length; i++) {
        const ms = rounds[allKeys[i]] || [];
        const hasUnfinished = ms.some(m => {
            const w = m.winner;
            return !(w !== null && w !== undefined && w !== "");
        });
        if (hasUnfinished) return i;
    }
    // 全部決着 → 最終回戦のみ
    return Math.max(0, allKeys.length - 1);
}

// コンパクト/全体 トグル (viewer ユーザー個人設定, localStorage 記憶)
function toggleBracketCompact() {
    compactMode = !compactMode;
    try { localStorage.setItem("rayvis_bracket_compact", compactMode ? "1" : "0"); } catch (e) {}
    // コンパクトへ戻す時は手動範囲をクリア (自動フォーカスが効くように)
    if (compactMode) { roundRangeStart = null; roundRangeEnd = null; }
    if (lastMatchesData.length > 0) renderBracket(lastMatchesData);
}
window.toggleBracketCompact = toggleBracketCompact;

// ★表示ラウンド範囲でフィルタリングしてからrenderSubTreeに渡す
function renderSubTreeFiltered(matches, treeContainer, type, seedData, bracketContainer) {
    // 全ラウンドキーを収集
    const rounds = {};
    matches.forEach(m => { if(!rounds[m.round]) rounds[m.round]=[]; rounds[m.round].push(m); });
    const allKeys = Object.keys(rounds).sort((a,b) => parseInt(a) - parseInt(b));
    allRoundKeysCache = allKeys;

    // フィルタリング
    let startIdx = 0;
    let endIdx = allKeys.length - 1;

    if (compactMode) {
        // ★コンパクト: このブラケットの「未完了の最小回戦」以降のみ表示。
        //   手動範囲(roundRangeStart/End)は無視し、ブラケット種別ごとに独立判定する。
        startIdx = computeCurrentRoundStartIdx(allKeys, rounds);
        endIdx = allKeys.length - 1;
    } else {
        // 全体 or 手動範囲
        if (roundRangeStart !== null) {
            const si = allKeys.indexOf(String(roundRangeStart));
            if (si !== -1) startIdx = si;
        }
        if (roundRangeEnd !== null) {
            const ei = allKeys.indexOf(String(roundRangeEnd));
            if (ei !== -1) endIdx = ei;
        }
    }

    // 範囲が有効か検証
    if (startIdx > endIdx) { startIdx = 0; endIdx = allKeys.length - 1; }

    const visibleKeys = allKeys.slice(startIdx, endIdx + 1);
    const filteredMatches = matches.filter(m => visibleKeys.includes(String(m.round)));

    // ◀▶でコンパクト解除する時の起点として可視範囲を記録
    lastVisibleStartKey = visibleKeys.length ? visibleKeys[0] : null;
    lastVisibleEndKey = visibleKeys.length ? visibleKeys[visibleKeys.length - 1] : null;

    // ★ナビバー廃止 → ウィジェットを更新
    // 既存ナビバーがあれば削除（旧バージョンとの互換）
    const existingNav = bracketContainer.querySelector('.round-nav-bar');
    if (existingNav) existingNav.remove();
    const existingNav2 = bracketContainer.parentElement?.querySelector(':scope > .round-nav-bar');
    if (existingNav2) existingNav2.remove();

    // ウィジェットを更新
    updateRoundNavWidget(allKeys, visibleKeys, startIdx, endIdx, type, seedData);

    // ★表示ラウンド選択ボタンの表示/非表示
    updateRoundSelectBtn(allKeys.length);

    // フィルタされた試合データでサブツリーをレンダリング
    renderSubTree(filteredMatches, treeContainer, type, seedData);
}

// ラウンド表示名を取得（admin設定のroundNamesを優先）
function getRoundDisplayName(type, roundKey, seedData) {
    const roundNum = parseInt(roundKey);
    let defaultName = `R${roundKey}`;
    if (type === "FINAL") {
        if (roundNum === 999) defaultName = "Grand Final";
        if (roundNum === 1000) defaultName = "GF Reset";
    }
    const nameKey = `${type}_${roundKey}`;
    return (seedData && seedData.roundNames && seedData.roundNames[nameKey]) || defaultName;
}

// ラウンド範囲をシフト（矢印ボタン用）
function shiftRoundRange(direction, allKeys) {
    // コンパクト中に ◀▶ を押したら、今見えている範囲を起点に手動モードへ移行
    if (compactMode) {
        compactMode = false;
        try { localStorage.setItem("rayvis_bracket_compact", "0"); } catch (e) {}
        if (lastVisibleStartKey !== null) roundRangeStart = parseInt(lastVisibleStartKey);
        if (lastVisibleEndKey !== null) roundRangeEnd = parseInt(lastVisibleEndKey);
    }

    let startIdx = 0;
    let endIdx = allKeys.length - 1;

    if (roundRangeStart !== null) {
        const si = allKeys.indexOf(String(roundRangeStart));
        if (si !== -1) startIdx = si;
    }
    if (roundRangeEnd !== null) {
        const ei = allKeys.indexOf(String(roundRangeEnd));
        if (ei !== -1) endIdx = ei;
    }

    const rangeSize = endIdx - startIdx;

    if (direction < 0) {
        // 前へ
        startIdx = Math.max(0, startIdx - 1);
        endIdx = startIdx + rangeSize;
        if (endIdx >= allKeys.length) endIdx = allKeys.length - 1;
    } else {
        // 次へ
        endIdx = Math.min(allKeys.length - 1, endIdx + 1);
        startIdx = endIdx - rangeSize;
        if (startIdx < 0) startIdx = 0;
    }

    roundRangeStart = parseInt(allKeys[startIdx]);
    roundRangeEnd = parseInt(allKeys[endIdx]);

    if (lastMatchesData.length > 0) renderBracket(lastMatchesData);
}

// 表示ラウンド選択ボタンの表示制御
function updateRoundSelectBtn(totalRounds) {
    const widget = document.getElementById('round-nav-widget');
    if (widget) {
        // 2回戦以上あればウィジェット表示 (コンパクトトグルを使えるように)
        widget.style.display = totalRounds >= 2 ? 'flex' : 'none';
    }
}

// ★ウィジェットの範囲表示と◀▶ボタンを更新
function updateRoundNavWidget(allKeys, visibleKeys, startIdx, endIdx, type, seedData) {
    const widget = document.getElementById('round-nav-widget');
    if (!widget) return;

    const rangeLabel = document.getElementById('rnw-range-label');
    const prevBtn = document.getElementById('rnw-prev');
    const nextBtn = document.getElementById('rnw-next');
    const compactBtn = document.getElementById('rnw-compact');
    if (!rangeLabel || !prevBtn || !nextBtn) return;

    // コンパクトトグルの見た目を状態に同期
    if (compactBtn) {
        compactBtn.innerHTML = compactMode ? '📐 コンパクト' : '📋 全体';
        compactBtn.style.background = compactMode ? 'rgba(0,230,118,0.2)' : '';
        compactBtn.style.borderColor = compactMode ? '#00e676' : '';
        compactBtn.style.color = compactMode ? '#00e676' : '';
        compactBtn.title = compactMode
            ? '現在は「現回戦以降のみ」表示中。クリックで全体表示へ'
            : 'クリックで「現回戦以降のみ」のコンパクト表示へ';
    }

    // 範囲ラベル
    if (compactMode) {
        if (visibleKeys.length === allKeys.length) {
            rangeLabel.innerHTML = `現回戦以降 (全${allKeys.length})`;
        } else {
            const startName = getRoundDisplayName(type, visibleKeys[0], seedData);
            rangeLabel.innerHTML = `<span>${startName}</span> 以降`;
        }
        rangeLabel.className = 'rnw-range';
    } else if (visibleKeys.length === allKeys.length) {
        rangeLabel.innerHTML = `全ラウンド表示中`;
        rangeLabel.className = 'rnw-range all';
    } else {
        const startName = getRoundDisplayName(type, visibleKeys[0], seedData);
        const endName = getRoundDisplayName(type, visibleKeys[visibleKeys.length - 1], seedData);
        rangeLabel.innerHTML = `<span>${startName}</span> 〜 <span>${endName}</span>`;
        rangeLabel.className = 'rnw-range';
    }

    // ◀ボタン
    if (startIdx > 0) {
        prevBtn.disabled = false;
        prevBtn.classList.remove('disabled');
        prevBtn.onclick = () => { shiftRoundRange(-1, allKeys); };
    } else {
        prevBtn.disabled = true;
        prevBtn.classList.add('disabled');
        prevBtn.onclick = null;
    }

    // ▶ボタン
    if (endIdx < allKeys.length - 1) {
        nextBtn.disabled = false;
        nextBtn.classList.remove('disabled');
        nextBtn.onclick = () => { shiftRoundRange(1, allKeys); };
    } else {
        nextBtn.disabled = true;
        nextBtn.classList.add('disabled');
        nextBtn.onclick = null;
    }
}

// ★モーダル: 表示ラウンド選択
function openRoundSelectModal() {
    const modal = document.getElementById('round-select-modal');
    if (!modal) return;

    const allKeys = allRoundKeysCache;
    if (allKeys.length === 0) return;

    const type = currentView;
    const selFrom = modal.querySelector('#round-sel-from');
    const selTo = modal.querySelector('#round-sel-to');
    if (!selFrom || !selTo) return;

    // オプションを生成
    selFrom.innerHTML = '';
    selTo.innerHTML = '';
    allKeys.forEach(rKey => {
        const name = getRoundDisplayName(type, rKey, currentSeedData);
        const optFrom = document.createElement('option');
        optFrom.value = rKey;
        optFrom.textContent = name;
        selFrom.appendChild(optFrom);

        const optTo = document.createElement('option');
        optTo.value = rKey;
        optTo.textContent = name;
        selTo.appendChild(optTo);
    });

    // 現在の選択状態を反映
    const currentStart = roundRangeStart !== null ? String(roundRangeStart) : allKeys[0];
    const currentEnd = roundRangeEnd !== null ? String(roundRangeEnd) : allKeys[allKeys.length - 1];
    selFrom.value = currentStart;
    selTo.value = currentEnd;

    updateRoundSelectPreview();
    modal.classList.add('open');
}

function closeRoundSelectModal() {
    const modal = document.getElementById('round-select-modal');
    if (modal) modal.classList.remove('open');
}

function applyRoundSelect() {
    const modal = document.getElementById('round-select-modal');
    if (!modal) return;

    const selFrom = modal.querySelector('#round-sel-from');
    const selTo = modal.querySelector('#round-sel-to');
    if (!selFrom || !selTo) return;

    const fromVal = parseInt(selFrom.value);
    const toVal = parseInt(selTo.value);

    if (fromVal > toVal) {
        // 開始 > 終了なら入れ替え
        roundRangeStart = toVal;
        roundRangeEnd = fromVal;
    } else {
        roundRangeStart = fromVal;
        roundRangeEnd = toVal;
    }

    // 手動で範囲を選んだらコンパクト自動フォーカスは解除 (手動優先)
    compactMode = false;
    try { localStorage.setItem("rayvis_bracket_compact", "0"); } catch (e) {}

    closeRoundSelectModal();
    if (lastMatchesData.length > 0) renderBracket(lastMatchesData);
}

function resetRoundSelect() {
    roundRangeStart = null;
    roundRangeEnd = null;
    closeRoundSelectModal();
    if (lastMatchesData.length > 0) renderBracket(lastMatchesData);
}

function updateRoundSelectPreview() {
    const modal = document.getElementById('round-select-modal');
    if (!modal) return;
    const selFrom = modal.querySelector('#round-sel-from');
    const selTo = modal.querySelector('#round-sel-to');
    const preview = modal.querySelector('.round-select-preview');
    if (!selFrom || !selTo || !preview) return;

    const fromName = selFrom.options[selFrom.selectedIndex]?.text || '';
    const toName = selTo.options[selTo.selectedIndex]?.text || '';
    const fromIdx = selFrom.selectedIndex;
    const toIdx = selTo.selectedIndex;
    const count = Math.abs(toIdx - fromIdx) + 1;

    preview.innerHTML = `表示範囲: <span>${fromName} 〜 ${toName}</span>（${count}ラウンド分）`;
}

// グローバル公開
window.openRoundSelectModal = openRoundSelectModal;
window.closeRoundSelectModal = closeRoundSelectModal;
window.applyRoundSelect = applyRoundSelect;
window.resetRoundSelect = resetRoundSelect;
window.updateRoundSelectPreview = updateRoundSelectPreview;

function renderSubTree(matches, container, type, seedData, currentLiveMatchId) {
    const rounds = {};
    matches.forEach(m => { if(!rounds[m.round]) rounds[m.round]=[]; rounds[m.round].push(m); });
    
    const roundKeys = Object.keys(rounds).sort((a,b)=>parseInt(a)-parseInt(b));
    
    const CARD_HEIGHT = 74;  
    const GAP = 8;           
    const UNIT_H = 84; // カード高さ + ギャップ
    
    // ★修正: マージ回数カウント方式による高さ計算
    const roundPowers = {};
    
    if (roundKeys.length > 0) {
        let currentMatchCount = rounds[roundKeys[0]].length;
        let currentPower = 0;

        roundKeys.forEach((rKey, idx) => {
            if (type === "WINNERS") {
                // ★リパック: 表示範囲の先頭をpower=0として相対計算
                // フィルタ後の配列indexを使うことで、R3が先頭でもpower=0になる
                roundPowers[rKey] = idx;
            } 
            else if (type === "LOSERS") {
                const count = rounds[rKey].length;
                if (idx === 0) {
                    currentPower = 0;
                } else {
                    // 試合数が減ったタイミングでのみPowerを上げる
                    if (count < currentMatchCount) {
                        currentPower++;
                    }
                }
                roundPowers[rKey] = currentPower;
                currentMatchCount = count;
            } 
            else {
                roundPowers[rKey] = 0;
            }
        });
    }
    
    roundKeys.forEach((rKey, rIndex) => {
        const roundNum = parseInt(rKey);
        const col = document.createElement("div");
        col.className = "round-col";
        
        let defaultName = `${type.charAt(0) + type.slice(1).toLowerCase()} R${rKey}`;
        if (type === "FINAL") {
            if (roundNum === 999) defaultName = "Grand Final";
            if (roundNum === 1000) defaultName = "Grand Final Reset";
        }
        
        const nameKey = `${type}_${rKey}`;
        const rName = (seedData && seedData.roundNames && seedData.roundNames[nameKey]) || defaultName;
        col.innerHTML = `<div class="round-header" style="color:#fff; font-size:14px; margin-bottom:10px; font-weight:900; text-align:center;">${rName}</div>`;

        const roundMatches = rounds[rKey];
        roundMatches.sort((a,b)=> (parseInt(a.index)||0) - (parseInt(b.index)||0));

        const hasConnectivity = roundMatches.some(m => m.nextMatchId && m.nextMatchId !== "null");
        const hasNextRound = (rIndex + 1) < roundKeys.length;
        
        const nextRoundKey = hasNextRound ? roundKeys[rIndex + 1] : null;
        const nextCount = nextRoundKey ? rounds[nextRoundKey].length : 0;
        const currentCount = roundMatches.length;
        
        // マージ・ストレート判定
        const shouldMerge = hasNextRound && currentCount === nextCount * 2; 
        const shouldStraight = hasNextRound && currentCount === nextCount;

        // ★計算済みの高さPowerを適用
        let power = roundPowers[rKey] || 0;
        const spaceHeight = (type === "SWISS") ? UNIT_H : UNIT_H * Math.pow(2, power);

        roundMatches.forEach((m, idx) => {
            const spacer = document.createElement("div");
            spacer.className = "match-spacer";
            
            // ★重要: 高さをセット
            spacer.style.height = `${spaceHeight}px`;
            spacer.style.display = "flex";
            spacer.style.alignItems = "center";
            spacer.style.justifyContent = "center";
            spacer.style.position = "relative";
            spacer.style.flexShrink = "0";
            
            spacer.appendChild(createCard(m, currentLiveMatchId, idx, roundMatches.length));
            
            // 線の描画ロジック
            if (type !== "SWISS" && hasConnectivity) {
                if (hasNextRound) {
                    if (shouldMerge) {
                        // 2つを1つに
                        if (idx % 2 === 0) {
                            const conn = document.createElement("div");
                            conn.className = "bracket-connector-line";
                            conn.style.height = `${spaceHeight}px`; 
                            conn.style.top = "50%";
                            // GFコネクタの非表示制御
                            if(type === "FINAL" && roundNum === 999 && typeof getSpoilerState === 'function' && getSpoilerState()) {
                                conn.style.display = "none";
                            }
                            spacer.appendChild(conn);
                        }
                    } else if (shouldStraight || currentCount === 1) {
                        // 1つを1つに
                        const straight = document.createElement("div");
                        straight.className = "bracket-connector-straight";
                        if(type === "FINAL" && roundNum === 999 && typeof getSpoilerState === 'function' && getSpoilerState()) {
                            straight.style.display = "none";
                        }
                        spacer.appendChild(straight);
                    }
                }
            }
            col.appendChild(spacer);
        });
        container.appendChild(col);
    });
}

// テーマスタイルをインラインで適用（CSS優先度問題を回避）
// ============================================
// ★ セルテンプレートシステム (cellTemplateRenderer.js使用)
// ============================================

// ★追加: レンダリング後に名前が溢れていたらフォントサイズを縮小する
function autoFitNames(container) {
    if (!container) return;
    // ★最適化: read/write を分離して layout thrashing を排除する。
    //   旧実装は要素ごとに「fontSize書込 → scrollWidth読込」をループ内で交互に行い、
    //   256セル×2名×最大10回 ＝ 数千回の強制同期リフローを発生させていた。
    //   新実装は (1) 全要素を一括リセット → (2) 全要素の overflow 比を一括読込
    //   → (3) 線形近似で必要フォントサイズを一発計算 → (4) 全要素へ一括書込、の4フェーズ。
    //   テキスト幅はフォントサイズにほぼ比例するので、ループせず ratio から直接求まる。
    const MIN_FONT = 8;
    const DEFAULT_FONT = 13;

    requestAnimationFrame(() => {
        const nameEls = Array.from(container.querySelectorAll('.p-name'));
        if (nameEls.length === 0) return;

        // (1) WRITE: 全要素をデフォルトサイズへリセット (CSS既定=13px)
        for (const el of nameEls) el.style.fontSize = '';

        // (2) READ: ここで一度だけリフローが走り、以降の読込はキャッシュされる
        //     (書込を挟まないので 512 要素読んでもリフローは 1 回)
        const plans = [];
        for (const el of nameEls) {
            const sw = el.scrollWidth;
            const cw = el.clientWidth;
            if (cw > 0 && sw > cw) {
                // (3) 線形近似: 収まるサイズ = 既定 × (clientWidth / scrollWidth)。
                //     0.97 の安全係数 + 0.5px 刻みに丸め、下限 MIN_FONT でクランプ。
                let target = Math.floor(DEFAULT_FONT * (cw / sw) * 0.97 * 2) / 2;
                if (target < MIN_FONT) target = MIN_FONT;
                if (target < DEFAULT_FONT) plans.push([el, target]);
            }
        }

        // (4) WRITE: 計算済みサイズを一括適用 (読込を挟まないのでリフローはまとめて1回)
        for (const [el, size] of plans) el.style.fontSize = size + 'px';
    });
}

function createCard(m, currentLiveMatchId, posIndex, totalInRound) {
    // posIndex: このラウンド内での上から何番目か (0始まり)
    // totalInRound: このラウンドの総セル数
    posIndex = posIndex ?? 0;
    totalInRound = totalInRound ?? 1;
    const hasStream = m.stream && m.stream.trim() !== "";
    const div = document.createElement("div");
    
    const hasWinner = (m.winner !== null && m.winner !== undefined);
    const timeSinceEnd = m.endedAt ? (Date.now() - m.endedAt) : 999999999;
    const AFTERGLOW_TIME = 15 * 60 * 1000;
    const isArchive = hasStream && hasWinner && (timeSinceEnd > AFTERGLOW_TIME);

    const isSpoilerOn = getSpoilerState();
    const hasPlayers = (m.p1 && m.p2 && m.p1 !== "" && m.p2 !== "");
    const isWinnersR1 = (m.bracketType === "WINNERS" && m.round === 1);
    
    let spoilerClass = "no-spoiler";
    if (isSpoilerOn && hasPlayers) {
        if (isWinnersR1) spoilerClass = "spoiler-names-only";
        else spoilerClass = "spoiler-hidden";
    }

    // セル個別の枠線モード上書き (右クリックメニュー由来) — null = 全体設定に従う
    const frameCls = m.frameMode === 'bordered' ? 'frame-cell-bordered'
                   : m.frameMode === 'none'     ? 'frame-cell-none' : '';

    div.className = `match-card ${hasStream ? 'has-stream' : ''} ${isArchive ? 'is-archive' : ''} ${spoilerClass} ${frameCls}`.trim();

    // ★セルテンプレート適用（新システム優先、旧cellThemeフォールバック）
    // ★セルテンプレート適用（新旧統合）
    applyCellTemplate(div, m);

    div.id = `card-${m.docId}`;
    
    if(m.bracketType === "FINAL" || (m.bracketType === "WINNERS" && (!m.nextMatchId || m.nextMatchId === "null"))) {
        div.classList.add("grand-final-card");
    }

    let ph1 = "Wait...", ph2 = "Wait...";
    if(m.bracketType === "WINNERS" && m.round == 1) { ph1 = `P${m.index*2+1}`; ph2 = `P${m.index*2+2}`; }
    
    const p1Val = m.p1;
    const p2Val = m.p2;
    const s1Val = m.p1Score || 0;
    const s2Val = m.p2Score || 0;
    const wVal  = m.winner;
    const target = m.pointsToWin || 1;
    
    // ★Infoバッジ生成
    const infoVal = m.info || "";
    let infoHtml = "";
    if (infoVal) {
        const tooltipText = infoVal.replace(/\//g, '<br>');
        infoHtml = `
            <div class="info-badge-container" onclick="event.stopPropagation()" tabindex="0">
                <span class="match-info-badge">${infoVal}</span>
                <div class="info-tooltip">${tooltipText}</div>
            </div>
        `;
    }
    
    const p1Reach = (s1Val >= target - 1 && target > 1 && wVal !== p1Val) ? 'reach' : '';
    const p2Reach = (s2Val >= target - 1 && target > 1 && wVal !== p2Val) ? 'reach' : '';

    const streamBadge = isArchive ? '🔴 LOG' : '📺 LIVE';
    const btnLabel = isArchive ? 'ARCHIVE' : 'WATCH';

    let overlaysHtml = "";
    if (isSpoilerOn && hasPlayers) {
        if (!isWinnersR1) {
            overlaysHtml += `
                <div class="spoiler-layer-matchup" 
                     onclick="event.stopPropagation(); this.parentElement.classList.remove('spoiler-hidden'); this.parentElement.classList.add('spoiler-names-only'); this.style.display='none';">
                    <div class="spoiler-label">
                        <span>Reveal Matchup</span>
                    </div>
                </div>
            `;
        }
        overlaysHtml += `
            <div class="spoiler-layer-result" title="Show Result"
                 onclick="event.stopPropagation(); 
                 var card = this.parentElement;
                 card.classList.remove('spoiler-hidden');
                 card.classList.remove('spoiler-names-only');
                 this.style.display='none';
                 var matchupMask = card.querySelector('.spoiler-layer-matchup');
                 if(matchupMask) matchupMask.style.display = 'none';
                 if('${m.bracketType}' === 'FINAL' && ${m.round} === 999) {
                     var line = document.getElementById('gf-connector');
                     if(line) line.style.display = 'block';
                 }">
                <span class="spoiler-result-btn">〇</span>
            </div>
        `;
    }

    // ★LIVEバッジとInfoバッジを並べる
    div.innerHTML += `
        ${overlaysHtml}
        <div class="stream-status">
            <div style="display:flex; align-items:center; gap:5px; overflow:visible;">
                
                ${infoHtml}
            </div>
            <button class="watch-btn">${btnLabel}</button>
        </div>
        
        <div class="p-row ${wVal===p1Val && p1Val ? 'winner' : ''} ${p1Reach}">
            <div class="win-bar"></div>
            <div class="p-name">${p1Val || ph1}</div>
            <div class="p-score ${p1Reach}">${s1Val}</div>
        </div>
        <div class="p-row ${wVal===p2Val && p2Val ? 'winner' : ''} ${p2Reach}">
            <div class="win-bar"></div>
            <div class="p-name">${p2Val || ph2}</div>
            <div class="p-score ${p2Reach}">${s2Val}</div>
        </div>
        
        <div class="match-hover-tooltip">
            <div class="tooltip-player ${wVal===p1Val && p1Val ? 'winner' : ''}">${p1Val || ph1}</div>
            <div class="tooltip-vs">VS</div>
            <div class="tooltip-player ${wVal===p2Val && p2Val ? 'winner' : ''}">${p2Val || ph2}</div>
            ${infoVal ? `<div class="tooltip-info">${infoVal}</div>` : ''}
        </div>
    `;

    // ★ツールチップ方向: ラウンド上半分なら下、下半分(または中央)なら上
    const tooltipEl = div.querySelector('.match-hover-tooltip');
    if (tooltipEl) {
        const half = Math.floor(totalInRound / 2); // 例: 4セルなら half=2
        if (posIndex < half) {
            // 上半分 → ツールチップは下に表示
            tooltipEl.classList.add('tooltip-below');
            tooltipEl.style.bottom = 'auto';
            tooltipEl.style.top = 'calc(100% + 8px)';
        }
        // posIndex >= half → デフォルト(上方向)のまま
    }

    // ★スマホ: タップでポップアップ表示（長押し不要）
    // PC: タップで視聴開始（ストリーム有りの場合）
    const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;

    if (isTouchDevice) {
        // スマホ: タップでポップアップ
        div.addEventListener('click', (e) => {
            if (div.classList.contains('spoiler-hidden')) return;
            if (document.body.classList.contains('obs-green') || document.body.classList.contains('obs-transparent')) return;
            e.stopPropagation();
            if (typeof window.showMatchDetailPopup === 'function') {
                window.showMatchDetailPopup({
                    p1: p1Val || ph1, p2: p2Val || ph2,
                    p1Score: s1Val, p2Score: s2Val,
                    winner: wVal, info: infoVal,
                    stream: m.stream || "", hasStream: hasStream, isArchive: isArchive
                });
            }
        });
    } else if (hasStream) {
        // PC: クリックで視聴開始
        div.onclick = () => {
            if (div.classList.contains('spoiler-hidden')) return;
            if (document.body.classList.contains('obs-green') || document.body.classList.contains('obs-transparent')) return;

            const n1 = p1Val || "TBD";
            const n2 = p2Val || "TBD";
            const typeText = isArchive ? "ARCHIVE" : "LIVE";
            setNowPlaying(`${typeText}: ${n1} vs ${n2}`);
            changeChannel(m.stream);
        };
    }
    // 画面外セルのアニメを paused にして CPU/GPU 負荷を抑える
    observeCellVisibility(div);
    return div;
}

function renderViewerSchedule() {
    const listContainer = document.getElementById("viewer-schedule-list");
    if (!listContainer) return;

    listContainer.innerHTML = "";
    
    // ▼▼▼ 修正: アナウンス枠（× で閉じれる・同じ試合は再表示しない） ▼▼▼
    if (announcerMatchId) {
        // 閉じた matchId を localStorage で記憶 — 別の試合のアナウンスに切り替わったら復活
        let dismissedAnn = null;
        try { dismissedAnn = localStorage.getItem("rayvis_dismissed_announcer"); } catch(e) {}
        if (dismissedAnn !== announcerMatchId) {
            const announceMatch = lastMatchesData.find(m => m.docId === announcerMatchId);
            if (announceMatch) {
                const annBlock = document.createElement("div");
                annBlock.className = "announcer-block";

                // ヘッダー + 閉じるボタン
                annBlock.innerHTML = `
                    <div class="announcer-header">
                        <span style="flex:1;">🔴 PICK UP / アナウンス中</span>
                        <button class="announcer-close" title="閉じる" aria-label="閉じる">×</button>
                    </div>
                `;

                // 試合セルを作成
                const item = document.createElement("div");
                item.className = "v-sched-item special-highlight";
                item.style.cursor = "pointer";

                const typeLabel = announceMatch.bracketType.charAt(0) + announceMatch.bracketType.slice(1).toLowerCase();
                const p1 = announceMatch.p1 || "Wait...";
                const p2 = announceMatch.p2 || "Wait...";

                item.innerHTML = `
                    <div class="v-sched-round">
                        <span style="color:#bf94ff;">${typeLabel} R${announceMatch.round}</span>
                        <span style="font-size:10px; color:#fff; opacity:0.7;">移動 ➡</span>
                    </div>
                    <div class="v-sched-match" style="font-size:14px; margin-top:4px;">
                        ${p1} vs ${p2}
                    </div>
                `;

                item.onclick = () => {
                    jumpToMatch(announceMatch.docId, announceMatch.bracketType);
                };

                annBlock.appendChild(item);
                listContainer.appendChild(annBlock);

                // 閉じるボタンのハンドラ
                const closeBtn = annBlock.querySelector(".announcer-close");
                if (closeBtn) {
                    closeBtn.onclick = (ev) => {
                        ev.stopPropagation();
                        try { localStorage.setItem("rayvis_dismissed_announcer", announcerMatchId); } catch(e) {}
                        annBlock.remove();
                    };
                }
            }
        }
    }
    // ▲▲▲ 修正ここまで ▲▲▲

    // --- 以下、通常のスケジュールリスト（変更なし） ---
    if (!currentSeedData || !currentSeedData.scheduleList || currentSeedData.scheduleList.length === 0) {
        const msg = document.createElement("div");
        msg.innerHTML = "<div style='color:#777; text-align:center; padding:20px; font-size:12px;'>スケジュール情報はありません</div>";
        listContainer.appendChild(msg);
        return;
    }

    const times = [...currentSeedData.scheduleList].sort();

    times.forEach(timeStr => {
        const matchesInTime = lastMatchesData.filter(m => m.scheduledTime === timeStr);
        if (matchesInTime.length === 0) return;

        let displayLabel = timeStr;
        if (timeStr.includes("-") && timeStr.includes(" ")) {
            try {
                const [dPart, tPart] = timeStr.split(" ");
                const [y, m, d] = dPart.split("-");
                displayLabel = `${parseInt(m)}月${parseInt(d)}日 ${tPart}`;
            } catch(e) {}
        }

        const block = document.createElement("div");
        block.className = "v-sched-block";

        const header = document.createElement("div");
        header.className = "v-sched-time";
        header.innerText = `📅 ${displayLabel}`; 
        block.appendChild(header);

        matchesInTime.forEach(m => {
            const item = document.createElement("div");
            item.className = "v-sched-item";
            
            const typeLabel = m.bracketType.charAt(0) + m.bracketType.slice(1).toLowerCase();
            const p1Name = m.p1 || "Wait...";
            const p2Name = m.p2 || "Wait...";

            item.innerHTML = `
                <div class="v-sched-round">
                    <span style="color:#bf94ff;">${typeLabel} R${m.round}</span>
                    ${m.stream ? '<span style="color:#00e676;">📺 LIVE</span>' : ''}
                </div>
                <div class="v-sched-match">
                    ${p1Name} vs ${p2Name}
                </div>
            `;
            
            item.onclick = () => {
                jumpToMatch(m.docId, m.bracketType);
            };

            block.appendChild(item);
        });

        listContainer.appendChild(block);
    });
}

function toggleScheduleModal() {
    const modal = document.getElementById("viewer-schedule-modal");

    const mainContent = document.getElementById("main-content");

    if (!modal) return;
    
    modal.classList.toggle("open");

    mainContent.classList.toggle("schedule-open");
    document.body.classList.toggle("is-schedule-open");
    
    if (modal.classList.contains("open")) {
        renderViewerSchedule(); // 開くたびに最新情報を描画
    }
}

function jumpToMatch(docId, bracketType) {
    if (bracketType && currentView !== bracketType) {
        window.switchViewerTab(bracketType);
    }
    
    if (window.innerWidth <= 1024) {
        const modal = document.getElementById("viewer-schedule-modal");
        const mainContent = document.getElementById("main-content");
        
        if(modal) modal.classList.remove("open");
        if(mainContent) mainContent.classList.remove("schedule-open");
    }
    // タブ切り替えやDOM生成を待つ
    setTimeout(() => {
        const targetCard = document.getElementById(`card-${docId}`);
        if (targetCard) {
            targetCard.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
            
            targetCard.classList.remove('blink-highlight');
            void targetCard.offsetWidth; // リフロー強制
            targetCard.classList.add('blink-highlight');
        }
    }, 300);
}

window.toggleScheduleModal = toggleScheduleModal;
window.jumpToMatch = jumpToMatch;
window.switchViewerTab = switchViewerTab;

document.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab') return;
        
        const active = document.activeElement;
        // 入力欄（もしあれば）での操作は阻害しない
        if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) return;

        // 現在のアクティブなビューコンテナを確認
        const container = document.getElementById("view-tourney");
        if (!container || !container.classList.contains("active")) return;

        e.preventDefault();

        // 画面に表示されているタブボタンを取得
        const allTabs = Array.from(document.querySelectorAll('.bracket-tab-btn')).filter(el => el.offsetParent !== null);
        
        if (allTabs.length === 0) return;

        const currIdx = allTabs.findIndex(el => el.classList.contains('active'));
        let nextIdx;

        if (e.shiftKey) {
            // Shift + Tab: 前へ
            nextIdx = (currIdx - 1 + allTabs.length) % allTabs.length;
        } else {
            // Tab: 次へ
            nextIdx = (currIdx + 1) % allTabs.length;
        }
        
        if (currIdx === -1) nextIdx = 0;
        
        // ボタンをクリック
        if (allTabs[nextIdx]) {
            allTabs[nextIdx].click();
        }
    });

export function injectStyles() {
    const style = document.createElement('style');
    style.innerHTML = `
        .match-spacer { transition: all 0.3s ease; }
        .bracket-connector-line { border-color: #444 !important; }
        .bracket-connector-straight { background: #444 !important; }
        .round-col { justify-content: flex-start; padding-top: 20px; } 
        
        /* ★追加: リセット戦強制隠しクラス */
        .force-hidden-reset { display: none !important; }
        
        @keyframes cloud-pulse {
            0% { filter: drop-shadow(0 0 2px rgba(255, 152, 0, 0.7)); transform: scale(1); }
            50% { filter: drop-shadow(0 0 8px rgba(255, 152, 0, 1)); transform: scale(1.1); }
            100% { filter: drop-shadow(0 0 2px rgba(255, 152, 0, 0.7)); transform: scale(1); }
        }
        .cloud-btn {
            background: none; border: none; cursor: pointer; padding: 2px;
            transition: all 0.2s ease; display: flex; align-items: center; justify-content: center;
        }
        .cloud-btn:hover { transform: scale(1.2); }
        .cloud-unsynced { color: #ff9800; animation: cloud-pulse 2s infinite; }
        .cloud-synced { color: #4caf50; opacity: 0.7; cursor: default; }
        .cloud-synced:hover { transform: none; }
        
        #btn-publish-all {
            display: none; margin-left: 15px; transform: scale(1.5); 
            background: none; border: none; cursor: pointer;
        }
    `;
    document.head.appendChild(style);
}