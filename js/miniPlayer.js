/**
 * ============================================
 * Rayvis ミニ動画プレイヤー (共有モジュール)
 * ============================================
 * どのページ(index / dashboard / detail / viewer …)でも、
 * 大会の背景動画(config/appSettings.bgPlaylist)を再生できる
 * フローティング小窓プレイヤー。
 *
 *   ・小窓(mini): 右下に浮かぶ。ドラッグ移動・拡大・閉じる。
 *   ・大画面(large): オーバーレイ全画面。閉じると小窓に戻る(元のページのまま)。
 *                    大画面には「📺 viewerページへ」ボタンも置ける。
 *
 * 後から実装する「暇つぶし機能」の土台。任意のページから
 *   window.rayvisMiniPlayer.open({ playlist?, src?, viewerHref? })
 * で呼び出せる。引数なしなら config/appSettings の背景動画を再生。
 *
 * 使い方(各ページ <head> か末尾):
 *   <script type="module" src="./js/miniPlayer.js"></script>
 *   → 右下に 🎬 ランチャーボタンが出る。クリックで小窓再生。
 */

import { db } from "./config.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";

const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv)(\?|$)/i;

let _playlist = [];      // [{url, duration, type, isVideo}]
let _index = 0;
let _state = "hidden";   // hidden | mini | large
let _muted = true;
let _advanceTimer = null;
let _viewerHref = null;
let _initialized = false;
let _loadedSource = false;

// ---------- スタイル注入 (一度だけ) ----------
function ensureStyles() {
    if (document.getElementById("rv-mp-style")) return;
    const s = document.createElement("style");
    s.id = "rv-mp-style";
    s.textContent = `
    #rv-mp-launch {
        position: fixed; right: 18px; bottom: 18px; z-index: 99000;
        width: 46px; height: 46px; border-radius: 50%; border: none; cursor: pointer;
        background: linear-gradient(135deg,#9147ff,#5c2bd6); color: #fff; font-size: 20px;
        box-shadow: 0 4px 16px rgba(0,0,0,.5), 0 0 0 1px rgba(145,71,255,.4);
        transition: transform .15s, box-shadow .15s; line-height: 1;
    }
    #rv-mp-launch:hover { transform: translateY(-2px) scale(1.05); box-shadow: 0 8px 22px rgba(0,0,0,.6); }
    #rv-mp-launch.hidden { display: none; }

    #rv-mp-mini {
        position: fixed; right: 18px; bottom: 18px; z-index: 99001;
        width: 300px; background: #0c0c10; border: 1px solid #333; border-radius: 12px;
        box-shadow: 0 10px 34px rgba(0,0,0,.65); overflow: hidden; display: none;
        user-select: none;
    }
    #rv-mp-mini.show { display: block; }
    #rv-mp-bar {
        display: flex; align-items: center; gap: 6px; padding: 6px 8px;
        background: #15151c; cursor: grab; font-size: 11px; color: #bbb;
    }
    #rv-mp-bar.dragging { cursor: grabbing; }
    #rv-mp-bar .rv-mp-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: bold; color: #bf94ff; }
    .rv-mp-btn {
        flex: 0 0 auto; width: 24px; height: 24px; border: none; border-radius: 6px; cursor: pointer;
        background: #26262e; color: #ddd; font-size: 13px; line-height: 1; display: flex; align-items: center; justify-content: center;
        transition: background .12s, color .12s;
    }
    .rv-mp-btn:hover { background: #3a3a45; color: #fff; }
    #rv-mp-stage { position: relative; width: 100%; aspect-ratio: 16/9; background: #000; }
    #rv-mp-stage video, #rv-mp-stage img { width: 100%; height: 100%; object-fit: contain; display: block; background: #000; }
    #rv-mp-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #777; font-size: 12px; text-align: center; padding: 10px; }

    #rv-mp-large {
        position: fixed; inset: 0; z-index: 99002; background: rgba(0,0,0,.92);
        display: none; flex-direction: column; align-items: center; justify-content: center;
        backdrop-filter: blur(6px);
    }
    #rv-mp-large.show { display: flex; }
    #rv-mp-large-top {
        position: absolute; top: 0; left: 0; right: 0; height: 60px;
        display: flex; align-items: center; gap: 10px; padding: 0 18px;
        background: linear-gradient(180deg, rgba(0,0,0,.6), transparent);
    }
    #rv-mp-large-top .rv-mp-title { flex: 1; color: #fff; font-weight: bold; font-size: 15px; }
    #rv-mp-large-stage { width: min(92vw, 1600px); height: min(80vh, 900px); display: flex; align-items: center; justify-content: center; }
    #rv-mp-large-stage video, #rv-mp-large-stage img { max-width: 100%; max-height: 100%; object-fit: contain; background: #000; border-radius: 8px; box-shadow: 0 20px 60px rgba(0,0,0,.7); }
    .rv-mp-lbtn {
        border: 1px solid #555; background: rgba(255,255,255,.06); color: #fff; cursor: pointer;
        padding: 9px 16px; border-radius: 8px; font-size: 13px; font-weight: bold; transition: background .12s, transform .12s;
    }
    .rv-mp-lbtn:hover { background: rgba(255,255,255,.16); transform: translateY(-1px); }
    .rv-mp-lbtn.primary { background: #9147ff; border-color: #9147ff; }
    .rv-mp-lbtn.primary:hover { background: #a060ff; }
    #rv-mp-large-ctrls { position: absolute; bottom: 22px; left: 50%; transform: translateX(-50%); display: flex; gap: 12px; }
    `;
    (document.head || document.documentElement).appendChild(s);
}

// ---------- DOM 構築 (一度だけ) ----------
function ensureDom() {
    if (document.getElementById("rv-mp-mini")) return;
    ensureStyles();

    // ランチャー
    const launch = document.createElement("button");
    launch.id = "rv-mp-launch";
    launch.title = "動画プレイヤーを開く";
    launch.textContent = "🎬";
    launch.addEventListener("click", () => window.rayvisMiniPlayer.open());
    document.body.appendChild(launch);

    // 小窓
    const mini = document.createElement("div");
    mini.id = "rv-mp-mini";
    mini.innerHTML = `
        <div id="rv-mp-bar">
            <span class="rv-mp-title">🎬 動画</span>
            <button class="rv-mp-btn" id="rv-mp-mute" title="ミュート切替">🔇</button>
            <button class="rv-mp-btn" id="rv-mp-expand" title="大画面">⛶</button>
            <button class="rv-mp-btn" id="rv-mp-close" title="閉じる">✕</button>
        </div>
        <div id="rv-mp-stage"></div>
    `;
    document.body.appendChild(mini);

    // 大画面オーバーレイ
    const large = document.createElement("div");
    large.id = "rv-mp-large";
    large.innerHTML = `
        <div id="rv-mp-large-top">
            <span class="rv-mp-title">🎬 動画</span>
            <button class="rv-mp-lbtn" id="rv-mp-lmute">🔇 ミュート</button>
            <button class="rv-mp-lbtn" id="rv-mp-collapse">⤡ 小窓に戻す</button>
            <button class="rv-mp-lbtn" id="rv-mp-lclose">✕ 閉じる</button>
        </div>
        <div id="rv-mp-large-stage"></div>
        <div id="rv-mp-large-ctrls">
            <button class="rv-mp-lbtn" id="rv-mp-prev">⏮ 前へ</button>
            <button class="rv-mp-lbtn" id="rv-mp-next">次へ ⏭</button>
            <button class="rv-mp-lbtn primary" id="rv-mp-viewer" style="display:none;">📺 viewerページへ</button>
        </div>
    `;
    document.body.appendChild(large);

    // --- イベント ---
    mini.querySelector("#rv-mp-mute").addEventListener("click", toggleMute);
    mini.querySelector("#rv-mp-expand").addEventListener("click", () => setState("large"));
    mini.querySelector("#rv-mp-close").addEventListener("click", () => window.rayvisMiniPlayer.close());
    large.querySelector("#rv-mp-lmute").addEventListener("click", toggleMute);
    large.querySelector("#rv-mp-collapse").addEventListener("click", () => setState("mini"));
    large.querySelector("#rv-mp-lclose").addEventListener("click", () => window.rayvisMiniPlayer.close());
    large.querySelector("#rv-mp-prev").addEventListener("click", () => step(-1));
    large.querySelector("#rv-mp-next").addEventListener("click", () => step(1));
    large.querySelector("#rv-mp-viewer").addEventListener("click", () => { if (_viewerHref) window.location.href = _viewerHref; });
    // 大画面の背景クリックで小窓に戻す (中身クリックは除外)
    large.addEventListener("click", (e) => { if (e.target === large) setState("mini"); });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && _state === "large") setState("mini");
    });

    enableDrag(mini, mini.querySelector("#rv-mp-bar"));
    _initialized = true;
}

// ---------- 小窓ドラッグ ----------
function enableDrag(box, handle) {
    let sx, sy, ox, oy, dragging = false;
    handle.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".rv-mp-btn")) return; // ボタンはドラッグ対象外
        dragging = true; handle.classList.add("dragging");
        const r = box.getBoundingClientRect();
        ox = r.left; oy = r.top; sx = e.clientX; sy = e.clientY;
        box.style.left = ox + "px"; box.style.top = oy + "px";
        box.style.right = "auto"; box.style.bottom = "auto";
        handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        let nx = ox + (e.clientX - sx), ny = oy + (e.clientY - sy);
        nx = Math.max(4, Math.min(window.innerWidth - box.offsetWidth - 4, nx));
        ny = Math.max(4, Math.min(window.innerHeight - box.offsetHeight - 4, ny));
        box.style.left = nx + "px"; box.style.top = ny + "px";
    });
    const up = (e) => { if (dragging) { dragging = false; handle.classList.remove("dragging"); try { handle.releasePointerCapture(e.pointerId); } catch {} } };
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
}

// ---------- 再生ソースの読み込み ----------
function normalizeList(raw, bgUrl) {
    let list = Array.isArray(raw) ? raw.slice() : [];
    if (list.length === 0 && bgUrl) list = [bgUrl];
    return list.map(item => {
        let url, duration = 10, type = "";
        if (typeof item === "object" && item && item.url) { url = item.url; duration = item.duration ?? 10; type = item.type || ""; }
        else if (typeof item === "string") { url = item; }
        if (!url) return null;
        const isVideo = type === "video" || (!type && VIDEO_EXT.test(url)) || type.startsWith("video");
        return { url, duration, type, isVideo };
    }).filter(Boolean);
}

async function loadSourceFromConfig() {
    try {
        const snap = await getDoc(doc(db, "config", "appSettings"));
        const data = snap.exists() ? snap.data() : {};
        _playlist = normalizeList(data.bgPlaylist, data.bgUrl);
    } catch (e) {
        console.warn("[miniPlayer] 背景動画の取得に失敗:", e);
        _playlist = [];
    }
    _loadedSource = true;
}

// ---------- 再生制御 ----------
function currentStageEl() {
    return _state === "large" ? document.getElementById("rv-mp-large-stage") : document.getElementById("rv-mp-stage");
}

function renderCurrent() {
    clearTimeout(_advanceTimer);
    const stage = currentStageEl();
    if (!stage) return;
    stage.innerHTML = "";

    if (_playlist.length === 0) {
        const empty = document.createElement("div");
        empty.id = "rv-mp-empty";
        empty.innerHTML = "再生できる動画がありません。<br>大会のデザイン設定で背景動画を登録してください。";
        stage.appendChild(empty);
        return;
    }

    if (_index >= _playlist.length) _index = 0;
    if (_index < 0) _index = _playlist.length - 1;
    const item = _playlist[_index];

    if (item.isVideo) {
        const v = document.createElement("video");
        v.src = item.url;
        v.autoplay = true; v.loop = (_playlist.length === 1);
        v.muted = _muted; v.playsInline = true;
        v.controls = (_state === "large");
        v.addEventListener("ended", () => { if (_playlist.length > 1) step(1); });
        v.play().catch(() => {});
        stage.appendChild(v);
    } else {
        const img = document.createElement("img");
        img.src = item.url;
        stage.appendChild(img);
        if (_playlist.length > 1) {
            _advanceTimer = setTimeout(() => step(1), Math.max(2, item.duration || 10) * 1000);
        }
    }
    updateTitles();
}

function step(dir) {
    if (_playlist.length === 0) return;
    _index = (_index + dir + _playlist.length) % _playlist.length;
    renderCurrent();
}

function toggleMute() {
    _muted = !_muted;
    document.querySelectorAll("#rv-mp-stage video, #rv-mp-large-stage video").forEach(v => { v.muted = _muted; });
    const icon = _muted ? "🔇" : "🔊";
    const mm = document.getElementById("rv-mp-mute"); if (mm) mm.textContent = icon;
    const lm = document.getElementById("rv-mp-lmute"); if (lm) lm.textContent = (_muted ? "🔇 ミュート" : "🔊 音声ON");
}

function updateTitles() {
    const n = _playlist.length;
    const label = n > 1 ? `🎬 動画 (${_index + 1}/${n})` : "🎬 動画";
    document.querySelectorAll("#rv-mp-mini .rv-mp-title, #rv-mp-large-top .rv-mp-title").forEach(el => el.textContent = label);
}

// ---------- 状態遷移 ----------
function setState(next) {
    _state = next;
    const launch = document.getElementById("rv-mp-launch");
    const mini = document.getElementById("rv-mp-mini");
    const large = document.getElementById("rv-mp-large");
    if (!mini || !large) return;

    mini.classList.toggle("show", next === "mini");
    large.classList.toggle("show", next === "large");
    if (launch) launch.classList.toggle("hidden", next !== "hidden");

    // viewer ボタンの表示制御
    const vb = document.getElementById("rv-mp-viewer");
    if (vb) vb.style.display = _viewerHref ? "" : "none";

    if (next === "hidden") {
        clearTimeout(_advanceTimer);
        const ms = document.getElementById("rv-mp-stage"); if (ms) ms.innerHTML = "";
        const ls = document.getElementById("rv-mp-large-stage"); if (ls) ls.innerHTML = "";
        return;
    }
    // mini ↔ large 切替時は現在のステージに描き直す (再生位置はリセットされる簡易版)
    renderCurrent();
}

// ---------- 公開 API ----------
window.rayvisMiniPlayer = {
    async open(opts = {}) {
        ensureDom();
        if (opts.playlist) _playlist = normalizeList(opts.playlist);
        else if (opts.src) _playlist = normalizeList([opts.src]);
        else if (!_loadedSource || opts.reload) await loadSourceFromConfig();

        if (opts.viewerHref !== undefined) _viewerHref = opts.viewerHref;
        // viewerHref 未指定でも、URL に ?id= があれば viewer リンクを補完
        if (_viewerHref == null) {
            const id = new URLSearchParams(location.search).get("id");
            if (id) _viewerHref = `viewer.html?id=${encodeURIComponent(id)}`;
        }
        _index = 0;
        setState(opts.large ? "large" : "mini");
    },
    close() { setState("hidden"); },
    expand() { if (_state !== "hidden") setState("large"); },
    collapse() { if (_state !== "hidden") setState("mini"); },
    next() { step(1); },
    prev() { step(-1); },
    isOpen() { return _state !== "hidden"; },
};

// ランチャーボタンだけ先に出しておく (動画ソースは open 時に取得)
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", ensureDom);
} else {
    ensureDom();
}
