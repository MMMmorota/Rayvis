// =========================================
// 🎮 ひまつぶしミニゲーム (2048) — Viewer専用
// =========================================
// 試合の合間にぼーっと遊ぶためのミニゲーム。
// 配信を見ながら遊べるよう、モーダルではなく
// 右下のフローティングパネル(ドラッグ移動可)で表示する。
//
// 操作:
//   PC    : 矢印キー
//   スマホ : 盤面をスワイプ
//
// ベストスコアは localStorage に保存。

const MG_SIZE = 4;
const MG_BEST_KEY = "rayvis_mg2048_best";

let mgBoard = [];        // 4x4 の数値配列 (0=空)
let mgScore = 0;
let mgBest = 0;
let mgIsOver = false;
let mgReached2048 = false; // 2048達成トーストを一度だけ出すフラグ

// -----------------------------------------
// パネル生成 (初回のみ)
// -----------------------------------------
function createMiniGamePanel() {
    if (document.getElementById("minigame-panel")) return;

    const panel = document.createElement("div");
    panel.id = "minigame-panel";
    panel.innerHTML = `
        <div class="mg-header" id="mg-header">
            <span class="mg-title">🎮 2048</span>
            <div class="mg-header-btns">
                <button class="mg-icon-btn" onclick="window.restartMiniGame()" title="新しいゲーム">↺</button>
                <button class="mg-icon-btn" onclick="window.toggleMiniGame()" title="閉じる">×</button>
            </div>
        </div>
        <div class="mg-score-row">
            <div class="mg-score-box">
                <span class="mg-score-label">SCORE</span>
                <span class="mg-score-val" id="mg-score">0</span>
            </div>
            <div class="mg-score-box">
                <span class="mg-score-label">BEST</span>
                <span class="mg-score-val" id="mg-best">0</span>
            </div>
        </div>
        <div class="mg-board" id="mg-board"></div>
        <div class="mg-hint is-desktop">⌨️ 矢印キーで操作</div>
        <div class="mg-hint is-mobile">👆 スワイプで操作</div>
    `;
    document.body.appendChild(panel);

    initMiniGameDrag(panel);
    initMiniGameSwipe(document.getElementById("mg-board"));
}

// -----------------------------------------
// ゲームロジック
// -----------------------------------------
function mgNewGame() {
    mgBoard = Array.from({ length: MG_SIZE }, () => Array(MG_SIZE).fill(0));
    mgScore = 0;
    mgIsOver = false;
    mgReached2048 = false;
    mgSpawnTile();
    mgSpawnTile();
    mgRender();
}

function mgSpawnTile() {
    const empty = [];
    for (let r = 0; r < MG_SIZE; r++) {
        for (let c = 0; c < MG_SIZE; c++) {
            if (mgBoard[r][c] === 0) empty.push([r, c]);
        }
    }
    if (empty.length === 0) return null;
    const [r, c] = empty[Math.floor(Math.random() * empty.length)];
    mgBoard[r][c] = Math.random() < 0.9 ? 2 : 4;
    return `${r},${c}`;
}

// 1ライン分を「先頭方向」に詰めてマージする
// 戻り値: { line: 結果, gained: 加算スコア, mergedIdx: マージが起きた位置 }
function mgSlideAndMerge(values) {
    const tiles = values.filter(v => v !== 0);
    const line = [];
    const mergedIdx = [];
    let gained = 0;
    for (let i = 0; i < tiles.length; i++) {
        if (i + 1 < tiles.length && tiles[i] === tiles[i + 1]) {
            const merged = tiles[i] * 2;
            mergedIdx.push(line.length);
            line.push(merged);
            gained += merged;
            i++; // 2枚消費
        } else {
            line.push(tiles[i]);
        }
    }
    while (line.length < MG_SIZE) line.push(0);
    return { line, gained, mergedIdx };
}

// 方向ごとに「詰める先 → 反対側」の順で座標ラインを返す
function mgGetLines(dir) {
    const lines = [];
    for (let i = 0; i < MG_SIZE; i++) {
        const line = [];
        for (let j = 0; j < MG_SIZE; j++) {
            if (dir === "left")  line.push([i, j]);
            if (dir === "right") line.push([i, MG_SIZE - 1 - j]);
            if (dir === "up")    line.push([j, i]);
            if (dir === "down")  line.push([MG_SIZE - 1 - j, i]);
        }
        lines.push(line);
    }
    return lines;
}

function mgMove(dir) {
    if (mgIsOver) return;

    let moved = false;
    const mergedCells = [];

    mgGetLines(dir).forEach(coords => {
        const values = coords.map(([r, c]) => mgBoard[r][c]);
        const { line, gained, mergedIdx } = mgSlideAndMerge(values);
        coords.forEach(([r, c], idx) => {
            if (mgBoard[r][c] !== line[idx]) moved = true;
            mgBoard[r][c] = line[idx];
        });
        mergedIdx.forEach(idx => {
            const [r, c] = coords[idx];
            mergedCells.push(`${r},${c}`);
        });
        mgScore += gained;
    });

    if (!moved) return;

    if (mgScore > mgBest) {
        mgBest = mgScore;
        try { localStorage.setItem(MG_BEST_KEY, String(mgBest)); } catch (e) {}
    }

    const spawned = mgSpawnTile();
    if (!mgHasMoves()) mgIsOver = true;

    mgRender(spawned, mergedCells);

    // 2048達成のお祝い (一度だけ)
    if (!mgReached2048 && mgBoard.some(row => row.some(v => v >= 2048))) {
        mgReached2048 = true;
        mgShowToast("🎉 2048達成！");
    }
}

function mgHasMoves() {
    for (let r = 0; r < MG_SIZE; r++) {
        for (let c = 0; c < MG_SIZE; c++) {
            const v = mgBoard[r][c];
            if (v === 0) return true;
            if (r + 1 < MG_SIZE && mgBoard[r + 1][c] === v) return true;
            if (c + 1 < MG_SIZE && mgBoard[r][c + 1] === v) return true;
        }
    }
    return false;
}

// -----------------------------------------
// 描画
// -----------------------------------------
function mgRender(spawnedKey, mergedCells) {
    const boardEl = document.getElementById("mg-board");
    if (!boardEl) return;

    const merged = new Set(mergedCells || []);
    let html = "";
    for (let r = 0; r < MG_SIZE; r++) {
        for (let c = 0; c < MG_SIZE; c++) {
            const v = mgBoard[r][c];
            const key = `${r},${c}`;
            let cls = "mg-cell";
            if (v > 0) cls += ` mg-v${v <= 2048 ? v : "big"}`;
            if (key === spawnedKey) cls += " pop";
            if (merged.has(key)) cls += " merge";
            html += `<div class="${cls}">${v > 0 ? v : ""}</div>`;
        }
    }

    // ゲームオーバー時は盤面の上にオーバーレイを被せる
    if (mgIsOver) {
        html += `
            <div class="mg-over">
                <span class="mg-over-text">GAME OVER</span>
                <button class="mg-retry-btn" onclick="window.restartMiniGame()">もう一回</button>
            </div>
        `;
    }

    boardEl.innerHTML = html;

    const scoreEl = document.getElementById("mg-score");
    const bestEl = document.getElementById("mg-best");
    if (scoreEl) scoreEl.textContent = mgScore;
    if (bestEl) bestEl.textContent = mgBest;
}

let mgToastTimer = null;
function mgShowToast(msg) {
    const panel = document.getElementById("minigame-panel");
    if (!panel) return;
    let toast = document.getElementById("mg-toast");
    if (!toast) {
        toast = document.createElement("div");
        toast.id = "mg-toast";
        panel.appendChild(toast);
    }
    toast.textContent = msg;
    toast.classList.remove("visible");
    void toast.offsetWidth; // アニメーションリセット
    toast.classList.add("visible");
    if (mgToastTimer) clearTimeout(mgToastTimer);
    mgToastTimer = setTimeout(() => toast.classList.remove("visible"), 2500);
}

// -----------------------------------------
// 入力 (キーボード / スワイプ)
// -----------------------------------------
function mgIsOpen() {
    const panel = document.getElementById("minigame-panel");
    return !!(panel && panel.classList.contains("open"));
}

document.addEventListener("keydown", (e) => {
    if (!mgIsOpen()) return;
    // 入力欄にフォーカスがある時は奪わない
    const tag = e.target && e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const map = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
    const dir = map[e.key];
    if (!dir) return;
    e.preventDefault(); // 画面スクロールを防ぐ
    mgMove(dir);
});

function initMiniGameSwipe(boardEl) {
    if (!boardEl) return;
    let startX = 0, startY = 0, tracking = false;

    boardEl.addEventListener("touchstart", (e) => {
        if (e.touches.length !== 1) return;
        tracking = true;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
    }, { passive: true });

    // 盤面上では画面スクロールさせない
    boardEl.addEventListener("touchmove", (e) => {
        if (tracking && e.cancelable) e.preventDefault();
    }, { passive: false });

    boardEl.addEventListener("touchend", (e) => {
        if (!tracking) return;
        tracking = false;
        const dx = e.changedTouches[0].clientX - startX;
        const dy = e.changedTouches[0].clientY - startY;
        const absX = Math.abs(dx), absY = Math.abs(dy);
        if (Math.max(absX, absY) < 24) return; // しきい値未満はタップ扱い
        if (absX > absY) mgMove(dx > 0 ? "right" : "left");
        else mgMove(dy > 0 ? "down" : "up");
    });
}

// -----------------------------------------
// パネルのドラッグ移動 (PiPと同じ操作感)
// -----------------------------------------
function initMiniGameDrag(panel) {
    const header = panel.querySelector("#mg-header");
    if (!header) return;

    let isDragging = false, startX, startY, initialLeft, initialTop;

    const startDrag = (e) => {
        if (e.target.tagName === "BUTTON") return;
        e.preventDefault();
        isDragging = true;
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        startX = clientX; startY = clientY;
        const rect = panel.getBoundingClientRect();
        initialLeft = rect.left; initialTop = rect.top;
        // 初期配置は right/bottom 指定なので left/top に切り替える
        panel.style.left = `${rect.left}px`; panel.style.top = `${rect.top}px`;
        panel.style.right = "auto"; panel.style.bottom = "auto";
        header.style.cursor = "grabbing";
    };

    const onDrag = (e) => {
        if (!isDragging) return;
        if (e.cancelable) e.preventDefault();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        let newLeft = initialLeft + (clientX - startX);
        let newTop = initialTop + (clientY - startY);
        const winW = window.innerWidth, winH = window.innerHeight;
        const elW = panel.offsetWidth, elH = panel.offsetHeight;
        if (newLeft < 0) newLeft = 0;
        if (newLeft + elW > winW) newLeft = winW - elW;
        if (newTop < 0) newTop = 0;
        if (newTop + elH > winH) newTop = winH - elH;
        panel.style.left = `${newLeft}px`;
        panel.style.top = `${newTop}px`;
    };

    const endDrag = () => {
        if (!isDragging) return;
        isDragging = false;
        header.style.cursor = "grab";
    };

    header.addEventListener("mousedown", startDrag);
    window.addEventListener("mousemove", onDrag);
    window.addEventListener("mouseup", endDrag);
    header.addEventListener("touchstart", startDrag, { passive: false });
    window.addEventListener("touchmove", onDrag, { passive: false });
    window.addEventListener("touchend", endDrag);
}

// -----------------------------------------
// 公開API (viewer.html のボタンから呼ばれる)
// -----------------------------------------
window.toggleMiniGame = () => {
    createMiniGamePanel();
    const panel = document.getElementById("minigame-panel");
    const isOpen = panel.classList.toggle("open");

    const btn = document.getElementById("btn-minigame");
    if (btn) btn.classList.toggle("active", isOpen);

    // 初回オープン時、または前回ゲームオーバーのまま閉じていた場合は新規開始
    if (isOpen && (mgBoard.length === 0)) {
        try { mgBest = parseInt(localStorage.getItem(MG_BEST_KEY), 10) || 0; } catch (e) { mgBest = 0; }
        mgNewGame();
    }
};

window.restartMiniGame = () => {
    mgNewGame();
};
