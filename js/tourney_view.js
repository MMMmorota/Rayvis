import { db } from "./config.js";
import { changeChannel, applyZoom } from "./viewer.js";
import { applyCellTemplate, resolveTemplate } from "./cellTemplateRenderer.js";

// ==========================================
// 🎨 Pure Renderer
// ==========================================

export function renderBracketView(matches, container, viewType, seedData, currentLiveMatchId, vfxEnabled) {
    container.innerHTML = "";
    
    if (vfxEnabled) container.classList.add('vfx-on');
    else container.classList.remove('vfx-on');
    
    if (!matches || matches.length === 0) {
        container.innerHTML = "<div style='color:#555; padding:20px; text-align:center;'>データがありません</div>";
        return;
    }

    const safeSeedData = seedData || { roundNames: {} };
    const winners = matches.filter(m => m.bracketType === "WINNERS");
    const losers = matches.filter(m => m.bracketType === "LOSERS");
    const finals = matches.filter(m => m.bracketType === "FINAL");

    if (viewType === "WINNERS") {
        const wbDiv = document.createElement("div");
        wbDiv.className = "bracket-section";
        wbDiv.innerHTML = "<h3 style='margin:0 0 20px 0; color:#aaa; font-size:14px; border-bottom:1px solid #333; padding-bottom:5px; width:100%; text-align:center;'>WINNERS BRACKET</h3><div class='tree-flex' id='wb-tree'></div>";
        container.appendChild(wbDiv);
        renderSubTree(winners, wbDiv.querySelector("#wb-tree"), "WINNERS", safeSeedData, currentLiveMatchId);
    } 
    else if (viewType === "LOSERS") {
        if(losers.length === 0) { container.innerHTML = "<div style='padding:20px; color:#555; text-align:center;'>Losersはありません</div>"; return; }
        const lbDiv = document.createElement("div");
        lbDiv.className = "bracket-section";
        lbDiv.innerHTML = "<h3 style='margin:0 0 20px 0; color:#e91916; font-size:14px; border-bottom:1px solid #333; padding-bottom:5px; width:100%; text-align:center;'>LOSERS BRACKET</h3><div class='tree-flex' id='lb-tree'></div>";
        container.appendChild(lbDiv);
        renderSubTree(losers, lbDiv.querySelector("#lb-tree"), "LOSERS", safeSeedData, currentLiveMatchId);
    } 
    else if (viewType === "FINAL") {
        if(finals.length === 0) { container.innerHTML = "<div style='padding:20px; color:#555; text-align:center;'>まだGrand Finalはありません</div>"; return; }
        const gfDiv = document.createElement("div");
        gfDiv.className = "bracket-section";
        gfDiv.innerHTML = "<h3 style='margin:0 0 20px 0; color:#ff2a2a; font-size:14px; border-bottom:1px solid #333; padding-bottom:5px; width:100%; text-align:center;'>GRAND FINAL</h3><div class='tree-flex' id='gf-tree' style='justify-content:center;'></div>";
        container.appendChild(gfDiv);
        renderSubTree(finals, gfDiv.querySelector("#gf-tree"), "FINAL", safeSeedData, currentLiveMatchId);
    }
    applyZoom();
    // ★レンダリング後に名前の自動縮小を実行
    autoFitNames(container);
}

function renderSubTree(matches, container, type, seedData, currentLiveMatchId) {
    const rounds = {};
    matches.forEach(m => { if(!rounds[m.round]) rounds[m.round]=[]; rounds[m.round].push(m); });
    
    const roundKeys = Object.keys(rounds).sort((a,b)=>parseInt(a)-parseInt(b));
    
    const CARD_HEIGHT = 74;  // viewer.cssのmatch-card heightと一致
    const GAP = 8;           // 間隔のみ狭く
    const UNIT_H = CARD_HEIGHT + GAP;
    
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
        const rName = (seedData.roundNames && seedData.roundNames[nameKey]) || defaultName;
        col.innerHTML = `<div class="round-header" style="color:#fff; font-size:14px; margin-bottom:10px; font-weight:900; text-align:center;">${rName}</div>`;

        const roundMatches = rounds[rKey];
        roundMatches.sort((a,b)=> (parseInt(a.index)||0) - (parseInt(b.index)||0));

        // ★追加: リンク情報の有無チェック
        const hasConnectivity = roundMatches.some(m => m.nextMatchId && m.nextMatchId !== "null");

        let power = 0;
        if (type === "WINNERS") {
            power = roundNum - 1;
        } else if (type === "LOSERS") {
            const isLast = (rIndex === roundKeys.length - 1);
            if (isLast && roundMatches.length === 1 && rIndex > 0) {
                power = Math.floor((roundNum - 2) / 2);
            } else {
                power = Math.floor((roundNum - 1) / 2);
            }
        }
        
        const spaceHeight = UNIT_H * Math.pow(2, power);

        roundMatches.forEach((m, idx) => {
            const spacer = document.createElement("div");
            spacer.className = "match-spacer";
            spacer.style.height = `${spaceHeight}px`;
            spacer.style.display = "flex";
            spacer.style.alignItems = "center";
            spacer.style.justifyContent = "center";
            spacer.style.position = "relative";
            spacer.style.flexShrink = "0";
            
            spacer.appendChild(createCard(m, currentLiveMatchId));
            
            // ★変更: hasConnectivity が true の時だけ線を引く
            if (type !== "SWISS" && hasConnectivity) {
                let drawBracket = false;
                let drawStraight = false;
                const hasNextRound = (rIndex + 1) < roundKeys.length;

                if (hasNextRound) {
                    if (roundMatches.length === 1) drawStraight = true;
                    else if (type === "WINNERS") {
                        if (idx % 2 === 0) drawBracket = true;
                    } else if (type === "LOSERS") {
                        const isOddRound = (roundNum % 2 !== 0);
                        if (isOddRound) drawStraight = true; 
                        else if (idx % 2 === 0) drawBracket = true;
                    }
                }

                if (drawBracket) {
                    const conn = document.createElement("div");
                    conn.className = "bracket-connector-line";
                    conn.style.height = `${spaceHeight}px`; 
                    conn.style.top = "50%";
                    if(type === "FINAL" && roundNum === 999) { 
                        conn.id = "gf-connector"; 
                        if(typeof getSpoilerState === 'function' && getSpoilerState()) conn.style.display = "none"; 
                    }
                    spacer.appendChild(conn);
                } else if (drawStraight) {
                    const straight = document.createElement("div");
                    straight.className = "bracket-connector-straight";
                    if(type === "FINAL" && roundNum === 999) { 
                        straight.id = "gf-connector"; 
                        if(typeof getSpoilerState === 'function' && getSpoilerState()) straight.style.display = "none"; 
                    }
                    spacer.appendChild(straight);
                }
            }
            col.appendChild(spacer);
        });
        container.appendChild(col);
    });
}

// ★追加: レンダリング後に名前が溢れていたらフォントサイズを縮小する
function autoFitNames(container) {
    if (!container) return;
    // 次フレームで実行（DOM描画完了後）
    requestAnimationFrame(() => {
        const nameEls = container.querySelectorAll('.p-name');
        nameEls.forEach(el => {
            // リセット
            el.style.fontSize = '';
            
            const MIN_FONT = 8;
            const DEFAULT_FONT = 13;
            let currentSize = DEFAULT_FONT;
            
            // scrollWidth > clientWidth なら溢れている
            while (currentSize > MIN_FONT && el.scrollWidth > el.clientWidth) {
                currentSize -= 0.5;
                el.style.fontSize = currentSize + 'px';
            }
        });
    });
}

function createCard(m) {
    const hasStream = m.stream && m.stream.trim() !== "";
    const div = document.createElement("div");
    
    // 余韻判定 (Afterglow Logic)
    const hasWinner = (m.winner !== null && m.winner !== undefined);
    const timeSinceEnd = m.endedAt ? (Date.now() - m.endedAt) : 999999999;
    const AFTERGLOW_TIME = 15 * 60 * 1000;
    const isArchive = hasStream && hasWinner && (timeSinceEnd > AFTERGLOW_TIME);

    div.className = `match-card ${hasStream ? 'has-stream' : ''} ${isArchive ? 'is-archive' : ''}`;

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
    
    // ★追加: Info情報の取得
    const infoVal = m.info || "";

    const target = m.pointsToWin || 1;
    
    const p1Reach = (s1Val >= target - 1 && target > 1 && wVal !== p1Val) ? 'reach' : '';
    const p2Reach = (s2Val >= target - 1 && target > 1 && wVal !== p2Val) ? 'reach' : '';

    const streamBadge = isArchive ? '🔴 LOG' : '📺 LIVE';
    const btnLabel = isArchive ? 'ARCHIVE' : 'WATCH';

    // ★修正: ヘッダー部分(.stream-status)のレイアウト変更
    div.innerHTML += `
        <div class="stream-status">
            <div style="display:flex; align-items:center; gap:5px; overflow:hidden;">
                <span>${hasStream ? streamBadge : ''}</span>
                ${infoVal ? `<span class="match-info-badge">${infoVal}</span>` : ''}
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

    // ★セルテンプレート適用（Admin側も viewer と同じアニメーションを適用）
    applyCellTemplate(div, m);

    // テンプレートが適用されていればバッジも表示（右上・コンテキストメニュー起動用）
    const tplId = m.cellTemplateId || m.cellTheme || null;
    if (tplId && tplId !== "default") {
        const tmpl = resolveTemplate(m);
        if (tmpl && tmpl.id !== "default") {
            const emojiMap = { flame:'🔥', sakura:'🌸', ice:'❄', cloud:'☁', electric:'⚡', neon:'🌈', dark:'💀' };
            const emoji = emojiMap[tmpl.id] || '🎨';
            const badge = document.createElement('div');
            badge.className = 'admin-tpl-badge';
            badge.innerHTML = `<span class="admin-tpl-icon">${emoji}</span>`;
            badge.title = `テンプレート: ${tmpl.name || tmpl.id}\nクリックで変更/削除`;
            badge.addEventListener('click', (e) => {
                e.stopPropagation();
                window.showContextMenu(e, m.docId);
            });
            div.appendChild(badge);
        }
    }

    // ★スマホ: タップでポップアップ表示 / PC: クリックで視聴
    const isTouchDevice = window.matchMedia('(pointer: coarse)').matches;

    if (isTouchDevice) {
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
        div.onclick = () => {
            if (document.body.classList.contains('obs-green') || document.body.classList.contains('obs-transparent')) return;

            const n1 = p1Val || "TBD";
            const n2 = p2Val || "TBD";
            const typeText = isArchive ? "アーカイブ再生" : "視聴中";
            document.getElementById("now-playing").innerText = `${typeText}: ${n1} vs ${n2}`;
            changeChannel(m.stream);
        };
    }
    return div;
}

export function hasChanges(m) {
    const fields = ['p1', 'p2', 'p1Score', 'p2Score', 'stream', 'winner'];
    for(let f of fields) {
        const dVal = m[`d_${f}`];
        const pVal = m[f];
        if (dVal !== undefined && dVal != pVal) return true;
    }
    return false;
}

export function injectStyles() {
    const style = document.createElement('style');
    style.innerHTML = `
        /* ▼▼▼ 修正: ラウンド間の距離を詰める ▼▼▼ */
        .round-col { 
            justify-content: flex-start; 
            padding-top: 20px; 
            margin-right: 15px !important;
        }
        
        .match-spacer { 
            transition: all 0.3s ease; 
            padding-right: 0px; 
        }

        /* 線の色 */
        .bracket-connector-line { border-color: #444 !important; }
        .bracket-connector-straight { background: #444 !important; }

        /* 運営画面用に追加補正 */
        #bracket-tree .round-col { margin-right: 10px !important; }
        
        /* クラウド同期ボタン */
        @keyframes cloud-pulse { 0% { filter: drop-shadow(0 0 2px rgba(255, 152, 0, 0.7)); transform: scale(1); } 50% { filter: drop-shadow(0 0 8px rgba(255, 152, 0, 1)); transform: scale(1.1); } 100% { filter: drop-shadow(0 0 2px rgba(255, 152, 0, 0.7)); transform: scale(1); } }
        .cloud-btn { background: none; border: none; cursor: pointer; padding: 2px; transition: all 0.2s ease; display: flex; align-items: center; justify-content: center; }
        .cloud-btn:hover { transform: scale(1.2); }
        .cloud-unsynced { color: #ff9800; animation: cloud-pulse 2s infinite; }
        .cloud-synced { color: #4caf50; opacity: 0.7; cursor: default; }
        .cloud-synced:hover { transform: none; }
        #btn-publish-all { display: none; margin-left: 15px; transform: scale(1.5); background: none; border: none; cursor: pointer; }
    `;
    document.head.appendChild(style);
}