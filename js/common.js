import { doc, onSnapshot, setDoc, updateDoc, getDoc,writeBatch, collection, query, where, getDocs } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";
import { db } from "./config.js";
import { initTourneySystem } from "./tourney.js";
import { initBRSystem } from "./br.js";
import * as Importer from "./importer.js";

const WORKER_URL = "https://rayvis-uproader.morotasatoru.workers.dev";

// ▼▼▼ 【追加】自動同期用の変数と関数 ▼▼▼
let syncInterval = null;
let lastImportConfig = null; // 前回成功したインポート設定を記憶

// 公開関数
window.selectMode = selectMode;
window.applyVisibility = applyVisibility;
window.openBgModal = openBgModal;
window.closeBgModal = closeBgModal;
window.resetBackground = resetBackground;
window.uploadBgFile = uploadBgFile;
window.saveDesignSetting = saveDesignSetting;
window.toggleVfx = toggleVfx;
window.openImportModal = () => {
    document.getElementById("import-modal").style.display = "flex";
    
    // 保存された設定があれば復元
    if (localStorage.getItem("rayvis_import_config")) {
        const conf = JSON.parse(localStorage.getItem("rayvis_import_config"));
        document.getElementById("import-service").value = conf.service || "startgg";
        document.getElementById("import-api-key").value = conf.apiKey || "";
        document.getElementById("import-url").value = conf.url || "";
    }
    
    // 自動更新中ならチェックを入れておく
    const isSyncing = (syncInterval !== null);
    document.getElementById("modal-auto-sync").checked = isSyncing;
};
window.closeImportModal = () => { 
    document.getElementById("import-modal").style.display = "none"; 
};
window.executeImport = async (isAuto = false) => {
    // 設定値の取得
    let service, apiKey, url;

    if (isAuto && lastImportConfig) {
        service = lastImportConfig.service;
        apiKey = lastImportConfig.apiKey;
        url = lastImportConfig.url;
    } else {
        service = document.getElementById("import-service").value;
        apiKey = document.getElementById("import-api-key").value;
        url = document.getElementById("import-url").value;
    }

    const activeTab = document.querySelector('.seed-tab.active');
    let currentSeedId = activeTab ? activeTab.id.replace('seed-btn-', '') : null;

    if(!currentSeedId) return alert("シード(大会タブ)を選択してください");
    if(!apiKey || !url) return alert("API KeyとURLを入力してください");

    // UI: ロード中表示
    if (!isAuto) document.getElementById("loading-msg").style.display = "inline";

    // 設定保存
    const configToSave = { service, apiKey, url };
    localStorage.setItem("rayvis_import_config", JSON.stringify(configToSave));
    
    try {
        // ★実際にインポート処理を呼ぶ
        if(service === "startgg") await Importer.importFromStartGG(url, apiKey, currentSeedId);
        else await Importer.importFromChallonge(url, apiKey, currentSeedId);
        
        lastImportConfig = configToSave;
        
        // 成功したらUI更新
        const syncControls = document.getElementById("sync-controls");
        if(syncControls) {
            syncControls.style.display = "flex";
            document.getElementById("sync-service-name").innerText = (service === "startgg") ? "Start.gg" : "Challonge";
        }

        if (!isAuto) window.closeImportModal();

    } catch(e) { 
        console.error(e);
        if(!isAuto) alert("インポートエラー: " + e.message);
        
        // エラー時は自動更新を止める
        window.stopAutoSync(false);
    } 
    finally {
        if (!isAuto) document.getElementById("loading-msg").style.display = "none";
    }
};
window.stopAutoSync = (showAlert = true) => {
    if (syncInterval) {
        clearInterval(syncInterval);
        syncInterval = null;
    }

    // バッジ非表示
    const badge = document.getElementById("active-sync-badge");
    if(badge) badge.style.display = "none";

    // 入力ロック解除
    lockInputs(false);

    if (showAlert) alert("⏹️ 自動更新を停止しました。");
};

function startAutoSync() {
    // 既に動いていれば一旦クリア
    if (syncInterval) clearInterval(syncInterval);

    // バッジ表示
    const badge = document.getElementById("active-sync-badge");
    if(badge) badge.style.display = "flex";

    // 入力ロック
    lockInputs(true);

    console.log("🔄 Auto Sync Started");

    // タイマーセット (60秒)
    syncInterval = setInterval(() => {
        console.log("⏰ Auto-Sync: 実行中...");
        window.executeImport(true); // isAutoRun = true で呼ぶ
    }, 60000);
}

window.addPlaylistItem = addPlaylistItem;
window.clearPlaylist = clearPlaylist;
window.toggleBulkImport = toggleBulkImport;
window.executeBulkImport = executeBulkImport;
window.uploadStaticFile = uploadStaticFile;

// --- デザイン設定 ---
// デザイン設定モーダルを開く

async function openBgModal() {
    document.getElementById("bg-settings-modal").style.display = "flex";
    const snap = await getDoc(doc(db, "config", "appSettings"));
    
    const bgContainer = document.getElementById("playlist-editor");
    bgContainer.innerHTML = "";
    
    const logoContainer = document.getElementById("logo-list-editor");
    logoContainer.innerHTML = "";

    if (snap.exists()) {
        const d = snap.data();
        
        let bgItems = [];
        // 旧形式: fixedBgImage → リストの先頭に統合
        if (d.fixedBgImage && d.fixedBgImage.trim() !== "") {
            bgItems.push({ url: d.fixedBgImage, note: '固定背景', duration: 0, type: "" });
        }
        if (Array.isArray(d.bgPlaylist)) {
            d.bgPlaylist.forEach(item => {
                if (typeof item === 'string') {
                    bgItems.push({ url: item, note: '', duration: 10, type: "" });
                } else {
                    bgItems.push({ url: item.url, note: item.note || '', duration: item.duration ?? 10, type: item.type || "" });
                }
            });
        } else if (d.bgUrl && bgItems.length === 0) {
            bgItems.push({ url: d.bgUrl, note: '初期設定', duration: 10, type: "" });
        }
        bgItems.forEach(item => addPlaylistItem(item.url, item.note, item.duration ?? 10, item.type || ""));

        document.getElementById("bg-fit-select").value = d.bgFit || "cover";
        document.getElementById("global-cell-shape").value = d.globalShape || "default"; // ★この1行を追加
        const frameSel = document.getElementById("global-frame-mode");
        if (frameSel) frameSel.value = (d.frameMode === "none") ? "none" : "bordered";
        const connSel = document.getElementById("global-connector-style");
        if (connSel) connSel.value = d.connectorStyle || "default";
        // static-bg-input は統合UIに移行済み（不要）
        
        if(d.colors) {
            document.getElementById("color-winners").value = d.colors.winners || "#ffffff";
            document.getElementById("color-losers").value = d.colors.losers || "#448aff";
            document.getElementById("color-final").value = d.colors.final || "#ff2a2a";
        }

        let logoItems = [];
        if (Array.isArray(d.logoList)) {
            logoItems = d.logoList; 
        } else if (d.logoUrl) {
            logoItems = [{ url: d.logoUrl, link: "" }];
        }
        
        logoItems.forEach(item => {
            if(window.addLogoItem) window.addLogoItem(item.url, item.link || "");
        });
        
        if (logoContainer.children.length === 0 && window.addLogoItem) window.addLogoItem();

        const keepTickerCheck = document.getElementById("keep-ticker-check");
        if (keepTickerCheck) {
            keepTickerCheck.checked = d.keepTickerInObs === true;
            if (window.updateTickerUI) window.updateTickerUI();
        }
    }
    
    if (bgContainer.children.length === 0) addPlaylistItem();
    if (logoContainer && logoContainer.children.length === 0 && window.addLogoItem) window.addLogoItem();
}

// 1行追加する関数
function addPlaylistItem(url = "", note = "", duration = 10, type = "") {
    const container = document.getElementById("playlist-editor");
    const div = document.createElement("div");
    div.className = "playlist-row";
    // type を dataset に保持（保存時・表示時にそのまま使う）
    if (type) div.dataset.mediaType = type;
    div.innerHTML = `
        <span class="pl-handle">☰</span>
        <input type="text" class="pl-url" placeholder="https://..." value="${url}">
        <input type="number" class="pl-duration" min="0" value="${duration}" title="画像の表示秒数 (0=無限、動画は終了まで再生)">
        <span class="pl-duration-label">秒</span>
        <input type="text" class="pl-note" placeholder="メモ(任意)" value="${note}">
        <button class="pl-btn-del" onclick="this.parentElement.remove()">×</button>
    `;
    container.appendChild(div);
}

// 全クリア
function clearPlaylist() {
    if(!confirm("リストを空にしますか？")) return;
    document.getElementById("playlist-editor").innerHTML = "";
    addPlaylistItem(); // 空行を1つ追加
}

// ファイルアップロード (完了時に行を追加)

function closeBgModal() { document.getElementById("bg-settings-modal").style.display = "none"; }
function resetBackground() {
    if(!confirm("背景リストをクリアしますか？")) return;
    document.getElementById("bg-url-input").value = "";
    document.getElementById("file-name-preview").innerText = "";
    saveDesignSetting();
}

// ★ファイル名から日本語・空白・記号を取り除いて R2 セーフな名前を作る
function safeFilename(originalName) {
    const dotIdx = originalName.lastIndexOf('.');
    const ext = dotIdx >= 0 ? originalName.slice(dotIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, '') : 'bin';
    const rand = Math.random().toString(36).substring(2, 10);
    return `${rand}.${ext || 'bin'}`;
}

// ★修正: ファイル名表示＆自動保存
async function uploadBgFile(input) {
    const file = input.files[0];
    if (!file) return;

    const status = document.getElementById("upload-status");
    if(status) status.innerText = "アップロード中... (R2)";

    try {
        const filename = 'backgrounds/' + Date.now() + '_' + safeFilename(file.name);
        // R2ワーカーへ送信 (PUTメソッド)
        const res = await fetch(`${WORKER_URL}/${filename}`, {
            method: 'PUT',
            body: file,
            headers: { 'Content-Type': file.type }
        });
        const data = await res.json();

        // 行を追加 (メモに元ファイル名、動画なら秒数0=終了まで)
        const isVideo = file.type.startsWith('video/');
        addPlaylistItem(data.publicUrl, file.name, isVideo ? 0 : 10, isVideo ? "video" : "image");
        if(status) status.innerText = "完了! 保存ボタンを押してください";

    } catch (e) {
        console.error("Upload Error:", e);
        if(status) status.innerText = "エラー: " + e.message;
    }
}
async function uploadStaticFile(input) {
    const file = input.files[0];
    if (!file) return;
    
    const status = document.getElementById("static-upload-status");
    if(status) status.innerText = "アップロード中... (R2)";
    
    try {
        const filename = 'backgrounds/static_' + Date.now() + '_' + safeFilename(file.name);
        const res = await fetch(`${WORKER_URL}/${filename}`, {
            method: 'PUT',
            body: file,
            headers: { 'Content-Type': file.type }
        });
        const data = await res.json();

        document.getElementById("static-bg-input").value = data.publicUrl;
        if(status) status.innerText = "完了! 保存ボタンを押してください";

    } catch (e) {
        console.error("Upload Error:", e);
        if(status) status.innerText = "エラー: " + e.message;
    }
}

// 一括インポート画面の表示切替
function toggleBulkImport() {
    const area = document.getElementById("bulk-import-area");
    area.style.display = (area.style.display === "block") ? "none" : "block";
}

function executeBulkImport() {
    const text = document.getElementById("bulk-import-text").value;
    const lines = text.split(/[\r\n]+/).map(l => l.trim()).filter(l => l !== "");
    
    lines.forEach(line => {
        const isYT = /(?:youtube\.com|youtu\.be)/i.test(line);
        const isMp4 = /\.(mp4|webm)(\?.*)?$/i.test(line);
        const type = isYT ? "youtube" : (isMp4 ? "video" : "image");
        const dur = (isYT || isMp4) ? 0 : 10;
        addPlaylistItem(line, "", dur, type);
    });
    
    document.getElementById("bulk-import-text").value = "";
    toggleBulkImport(); // 閉じる
}

// 設定保存 (配列として保存)
// 設定保存
async function saveDesignSetting(isAutoSave = false) {
    const bgContainer = document.getElementById("playlist-editor");
    const bgRows = bgContainer.querySelectorAll(".playlist-row");
    const bgPlaylist = [];
    
    bgRows.forEach(row => {
        const url = row.querySelector(".pl-url").value.trim();
        const note = row.querySelector(".pl-note").value.trim();
        const durationInput = row.querySelector(".pl-duration");
        const duration = durationInput ? parseInt(durationInput.value) || 0 : 10;
        // type: 明示的に保持されていればそれを使い、なければURL末尾から推測
        let type = row.dataset.mediaType || "";
        if (!type && url) {
            if (/\.(mp4|webm)(\?.*)?$/i.test(url)) type = "video";
            else if (/(?:youtube\.com|youtu\.be)/i.test(url)) type = "youtube";
            else type = "image";
        }
        if (url) {
            bgPlaylist.push({ url: url, note: note, duration: duration, type: type });
        }
    });

    const logoContainer = document.getElementById("logo-list-editor");
    const logoRows = logoContainer.querySelectorAll(".logo-row"); 
    const logoList = [];
    
    logoRows.forEach(row => {
        const urlInput = row.querySelector(".logo-url-input");
        const linkInput = row.querySelector(".logo-link-input");
        
        if (urlInput) {
            const url = urlInput.value.trim();
            const link = linkInput ? linkInput.value.trim() : "";
            if (url) {
                logoList.push({ url: url, link: link });
            }
        }
    });

    const fit = document.getElementById("bg-fit-select").value;
    const globalShape = document.getElementById("global-cell-shape").value; // ★追加
    const frameSel = document.getElementById("global-frame-mode");
    const frameMode = frameSel ? (frameSel.value === "none" ? "none" : "bordered") : "bordered";
    const connSel = document.getElementById("global-connector-style");
    const allowedConn = new Set(["default","rainbow","energy","neon","minimal","thick"]);
    const connectorStyle = (connSel && allowedConn.has(connSel.value)) ? connSel.value : "default";
    const cWin = document.getElementById("color-winners").value;
    const cLose = document.getElementById("color-losers").value;
    const cFin = document.getElementById("color-final").value;
    const keepTicker = document.getElementById("keep-ticker-check").checked;

    try {
        await setDoc(doc(db, "config", "appSettings"), {
            bgPlaylist: bgPlaylist,
            bgUrl: bgPlaylist.length > 0 ? bgPlaylist[0].url : "",
            fixedBgImage: "",
            bgFit: fit,
            globalShape: globalShape, // ★この行を追加
            frameMode: frameMode,
            connectorStyle: connectorStyle,
            logoList: logoList,
            logoUrl: logoList.length > 0 ? logoList[0].url : "",
            keepTickerInObs: keepTicker,
            colors: { winners: cWin, losers: cLose, final: cFin }
        }, { merge: true });
        
        if (!isAutoSave) closeBgModal();
    } catch (e) { 
        console.error("Save Error:", e);
        alert("保存失敗: " + e.message); 
    }
}

window.updateTickerUI = function() {
    const checkbox = document.getElementById("keep-ticker-check");
    const container = document.getElementById("obs-ticker-container");
    const label = document.getElementById("obs-status-label");
    
    if (!checkbox || !container || !label) return;

    if (checkbox.checked) {
        // ONの状態：緑に光らせる
        container.classList.add("active");
        label.innerText = "ON: OBS時に下部のロゴを表示する";
    } else {
        // OFFの状態
        container.classList.remove("active");
        label.innerText = "OFF: OBS時に下部のロゴを表示しない";
    }
}

window.uploadLogoFile = uploadLogoFile;

async function uploadLogoFile(input) {
    const file = input.files[0];
    if (!file) return;
    
    const status = document.getElementById("logo-upload-status");
    if(status) status.innerText = "アップロード中...";
    
    try {
        // ロゴ専用フォルダに保存
        const storageRef = ref(storage, 'logos/' + Date.now() + '_' + file.name);
        await uploadBytes(storageRef, file);
        const url = await getDownloadURL(storageRef);
        
        // 入力欄にセット
        document.getElementById("logo-url-input").value = url;
        
        // プレビュー更新
        const img = document.getElementById("logo-preview-img");
        if(img) { 
            img.src = url; 
            img.style.display = "block"; 
        }

        if(status) status.innerText = "完了! 保存してください";
        
    } catch (e) { 
        console.error("Logo Upload Error:", e);
        if(status) status.innerText = "エラー: " + e.message; 
    }
}

// ▼▼▼ common.js: 新規追加 ▼▼▼
window.clearLogoSetting = clearLogoSetting;

function clearLogoSetting() {
    // 入力欄は空にする（これで保存すればDB上も空＝デフォルト扱いになる）
    document.getElementById("logo-url-input").value = "";
    
    // プレビューはデフォルト画像に戻す
    //   Vite ビルド対応: new URL(..., import.meta.url) を使うと、
    //   ビルド時にハッシュ付きアセットパスへ自動変換される。
    //   開発時 (Vite dev / Live Server) はそのまま相対解決される。
    const img = document.getElementById("logo-preview-img");
    if(img) {
        img.src = new URL("../rayvis_logo.png", import.meta.url).href;
        img.style.display = "block";
    }
}

// --- モード切替 ---
function selectMode(mode) {
    document.getElementById('mode-selector').style.display = 'none';
    document.querySelectorAll('.view-container').forEach(el => el.classList.remove('active'));
    if(mode === 'br') {
        document.getElementById('view-br').classList.add('active');
        initBRSystem();
    } else {
        document.getElementById('view-tourney').classList.add('active');
        initTourneySystem();
    }
}

// --- 公開設定 & VFX (レスポンシブ対応) ---
async function applyVisibility(source) {
    const tourneyPC = document.getElementById("check-tourney").checked;
    const tourneyMob = document.getElementById("check-tourney-m").checked;
    const isTourneyVisible = tourneyPC || tourneyMob;

    const brPC = document.getElementById("check-br").checked;
    const brMob = document.getElementById("check-br-m").checked;
    const isBrVisible = brPC || brMob;

    try {
        await setDoc(doc(db, "config", "appSettings"), { 
            showTourney: isTourneyVisible, 
            showBR: isBrVisible 
        }, { merge: true });
        
        const btns = document.querySelectorAll(".btn-apply");
        btns.forEach(b => {
            const originalText = b.innerText;
            b.innerText = "完了";
            b.style.backgroundColor = "#fff";
            setTimeout(() => {
                b.innerText = originalText;
                b.style.backgroundColor = "";
            }, 1000);
        });

    } catch(e) {
        console.error(e);
        alert("設定保存に失敗しました");
    }
}

async function toggleVfx(el) {
    await setDoc(doc(db, "config", "appSettings"), { vfxEnabled: el.checked }, { merge: true });
}

// localStorage の最終値を起動直後に body に反映 (Firestore 反映待ちのチラつき防止)
// Viewer 用グローバル設定 (デザインモーダルから保存される appSettings.frameMode / connectorStyle と同期)
try {
    const cached = localStorage.getItem("rayvis_frame_mode");
    if (cached === "none") document.body.classList.add("frame-none");
    const conn = localStorage.getItem("rayvis_conn_style");
    if (conn && conn !== "default") document.body.classList.add("conn-style-" + conn);
} catch(e) {}

// --- インポート ---
function openImportModal() { document.getElementById("import-modal").style.display = "flex"; }
function closeImportModal() { document.getElementById("import-modal").style.display = "none"; }
// async function executeImport() {
//     alert("インポート機能は準備中です");
//     closeImportModal();
// }

// --- 【上書き】インポート実行関数 (リロード対策版) ---
async function executeImport(isAuto = false) {
    // 自動実行の場合は、保存された設定を使う
    if (isAuto && lastImportConfig) {
        var service = lastImportConfig.service;
        var apiKey = lastImportConfig.apiKey;
        var url = lastImportConfig.url;
    } else {
        // 手動実行の場合はフォームから取得
        var service = document.getElementById("import-service").value;
        var apiKey = document.getElementById("import-api-key").value;
        var url = document.getElementById("import-url").value;
    }

    const activeTab = document.querySelector('.seed-tab.active');
    let currentSeedId = activeTab ? activeTab.id.replace('seed-btn-', '') : null;

    if(!currentSeedId) return alert("シード(大会タブ)を選択してください");
    if(!apiKey || !url) return alert("API KeyとURLを入力してください");

    if (!isAuto) document.getElementById("loading-msg").style.display = "inline";

    // ★重要: インポート実行「前」に設定を保存してしまう（リロード対策）
    const configToSave = { service, apiKey, url };
    localStorage.setItem("rayvis_import_config", JSON.stringify(configToSave));
    
    try {
        if(service === "startgg") await Importer.importFromStartGG(url, apiKey, currentSeedId);
        else await Importer.importFromChallonge(url, apiKey, currentSeedId);
        
        // メモリ上の設定も更新
        lastImportConfig = configToSave;
        
        // UI表示（リロードされなかった場合用）
        const syncControls = document.getElementById("sync-controls");
        if(syncControls) {
            syncControls.style.display = "flex";
            document.getElementById("sync-service-name").innerText = (service === "startgg") ? "Start.gg" : "Challonge";
        }

        if (!isAuto) closeImportModal();

    } catch(e) { 
        console.error(e);
        if(!isAuto) alert("インポートエラー: " + e.message);
        
        // ★失敗した場合は保存した設定を消す（間違った設定を残さないため）
        localStorage.removeItem("rayvis_import_config");
    } 
    finally {
        if (!isAuto) document.getElementById("loading-msg").style.display = "none";
    }
}


// リロード時の復元処理
window.addEventListener('DOMContentLoaded', () => {
    // 保存された設定を確認
    const savedString = localStorage.getItem("rayvis_import_config");
    if (savedString) {
        try {
            const conf = JSON.parse(savedString);
            lastImportConfig = conf;

            // 前回の状態で「自動更新ON」だった場合、再開する
            if (conf.autoSync) {
                // 初回は即時実行せず、タイマーだけセットする（画面表示直後の負荷軽減）
                // または即時実行してもOKです
                startAutoSync();
                
                // バッジを表示
                const badge = document.getElementById("active-sync-badge");
                if(badge) badge.style.display = "flex";
            }
        } catch(e) {
            console.error("Config restore failed", e);
        }
    }
    
    // ... (既存のinitAdminDragScroll等の呼び出し) ...
    if(window.initAdminDragScroll) window.initAdminDragScroll();
});


// 初期化リスナー
export function initCommon() {
    // 起動時に現在の設定を読み込んでチェックボックスに反映
    onSnapshot(doc(db, "config", "appSettings"), (snap) => {
        const data = snap.data() || {};
        
        // PC設定の反映
        if(document.getElementById("check-tourney")) document.getElementById("check-tourney").checked = data.showTourney;
        if(document.getElementById("check-br")) document.getElementById("check-br").checked = data.showBR;
        
        // Mobile設定の反映
        if(document.getElementById("check-tourney-m")) document.getElementById("check-tourney-m").checked = data.showTourney;
        if(document.getElementById("check-br-m")) document.getElementById("check-br-m").checked = data.showBR;
        
        // VFX設定の反映
        if(document.getElementById("vfx-toggle")) document.getElementById("vfx-toggle").checked = data.vfxEnabled;

        // 枠線モードの反映 (body クラス + localStorage キャッシュ)
        const frameMode = data.frameMode === "none" ? "none" : "bordered";
        document.body.classList.toggle("frame-none", frameMode === "none");
        try { localStorage.setItem("rayvis_frame_mode", frameMode); } catch(e) {}

        // 接続線スタイル (body.conn-style-* で適用)
        const allowedConn = ["default","rainbow","energy","neon","minimal","thick"];
        const connStyle = allowedConn.includes(data.connectorStyle) ? data.connectorStyle : "default";
        allowedConn.forEach(s => document.body.classList.remove("conn-style-" + s));
        if (connStyle !== "default") document.body.classList.add("conn-style-" + connStyle);
        try { localStorage.setItem("rayvis_conn_style", connStyle); } catch(e) {}

        // ▼▼▼ Admin背景プレビューロジック (固定画像優先に対応) ▼▼▼
        let url = "";

        // 優先度1: 固定画像 (fixedBgImage)
        if (data.fixedBgImage && data.fixedBgImage.trim() !== "") {
            url = data.fixedBgImage;
        } 
        // 優先度2: プレイリストの1曲目 (プレビュー用)
        else if (data.bgPlaylist && data.bgPlaylist.length > 0) {
            const firstItem = data.bgPlaylist[0];
            // オブジェクトならurlを取り出し、文字列ならそのまま使う
            url = (typeof firstItem === 'object' && firstItem.url) ? firstItem.url : firstItem;
        }
        // 優先度3: 旧データ (bgUrl)
        else {
            url = data.bgUrl || "";
        }
        // ▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲▲

        const bgImage = document.getElementById("bg-image");

        const bgBlur = document.getElementById("bg-image-blur"); // ★追加

        const bgVideo = document.getElementById("bg-video");
        const bgVideoBlur = document.getElementById("bg-video-blur"); // あれば取得
        const bgIframe = document.getElementById("bg-iframe");

        // 背景要素がなければ終了 (Admin画面外などでのエラー防止)
        if (!bgImage) return;

        // 一旦すべてリセット
        if(bgImage) bgImage.style.backgroundImage = "";

        if(bgBlur) { bgBlur.style.backgroundImage = ""; bgBlur.style.display = "none"; } // ★追加

        if(bgVideo) { bgVideo.style.display = "none"; bgVideo.pause(); }
        if(bgVideoBlur) { bgVideoBlur.style.display = "none"; bgVideoBlur.pause(); }
        if(bgIframe) { bgIframe.style.display = "none"; bgIframe.src = "about:blank"; }

        if (!url) return;

        const ytMatch = url.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/);
        const vimeoMatch = url.match(/vimeo\.com\/(?:channels\/(?:\w+\/)?|groups\/(?:[^\/]*)\/videos\/|album\/(?:\d+)\/video\/|video\/|)(\d+)/);
        const isVideoFile = url.match(/\.(mp4|webm)(\?.*)?$/i);

        if (ytMatch && ytMatch[1]) {
            const vid = ytMatch[1];
            const embedUrl = `https://www.youtube.com/embed/${vid}?autoplay=1&mute=1&controls=0&disablekb=1&fs=0&loop=1&playlist=${vid}&playsinline=1&showinfo=0&rel=0&iv_load_policy=3`;
            if(bgIframe) { bgIframe.style.display = "block"; bgIframe.src = embedUrl; }
        } else if (vimeoMatch && vimeoMatch[1]) {
            const vid = vimeoMatch[1];
            const embedUrl = `https://player.vimeo.com/video/${vid}?background=1&autoplay=1&loop=1&byline=0&title=0&muted=1`;
            if(bgIframe) { bgIframe.style.display = "block"; bgIframe.src = embedUrl; }
        } else if (isVideoFile) {
            // Adminプレビューなので、重くならないようメイン動画のみ再生でもOKですが、
            // 念のため同じ構成にします
            if(bgVideo) { 
                bgVideo.style.display = "block"; 
                bgVideo.src = url; 
                bgVideo.load(); 
                bgVideo.play().catch(e=>{}); 
            }
        } else {
            // 画像
            if(bgImage) { bgImage.style.backgroundImage = `url('${url}')`; }

            // ▼▼▼ 追加: Adminでもぼかし背景を表示 ▼▼▼
            if(bgBlur) {
                bgBlur.style.backgroundImage = `url('${url}')`;
                bgBlur.style.display = "block";
            }

        }
        
        // 文字色反映
        if (data.colors) {
            const r = document.documentElement;
            r.style.setProperty('--color-winners', data.colors.winners || '#ffffff');
            r.style.setProperty('--color-losers', data.colors.losers || '#448aff');
            r.style.setProperty('--color-final', data.colors.final || '#ff2a2a');
        }
        // ▼▼▼ 新規追加: 形状設定を body クラスに反映 ▼▼▼
        const shape = data.globalShape || "default";
        document.body.classList.remove("shape-default", "shape-round", "shape-slanted", "shape-hexagon", "shape-cloud");
        document.body.classList.add(`shape-${shape}`);
        // ▲▲▲ 追加ここまで ▲▲▲
    });
}

// 読み込み完了時に初期化実行
window.addEventListener('DOMContentLoaded', initCommon);

// ロゴリストに1行追加
window.addLogoItem = function(url = "", link = "") {
    const container = document.getElementById("logo-list-editor");
    const div = document.createElement("div");
    div.className = "playlist-row logo-row"; 
    // 入力欄を2段構え、または横並びにして「リンク」を入力可能にする
    div.innerHTML = `
        <span class="pl-handle">☰</span>
        <img src="${url || ''}" class="logo-thumb-preview" style="width:30px; height:30px; object-fit:contain; background:#333; margin-right:5px; ${url?'':'display:none'}">
        <div style="flex:1; display:flex; flex-direction:column; gap:2px;">
            <input type="text" class="pl-url logo-url-input" placeholder="画像 URL..." value="${url}" style="font-size:11px; padding:4px;" oninput="this.parentElement.previousElementSibling.src=this.value; this.parentElement.previousElementSibling.style.display=this.value?'block':'none'">
            <input type="text" class="pl-link logo-link-input" placeholder="🔗 飛び先リンク (任意)" value="${link}" style="font-size:10px; padding:2px 4px; background:#111; border:1px solid #444; color:#bf94ff;">
        </div>
        <button class="pl-btn-del" onclick="this.parentElement.remove()">×</button>
    `;
    container.appendChild(div);
}

// ロゴリスト全クリア
window.clearLogoList = function() {
    if(!confirm("ロゴリストを空にしますか？")) return;
    document.getElementById("logo-list-editor").innerHTML = "";
    window.addLogoItem();
}

// ロゴ画像アップロード
window.uploadLogoFile = async function(input) {
    const file = input.files[0];
    if (!file) return;

    // ★重要: 古い dynamic import を削除してスッキリさせます
    const status = document.getElementById("logo-upload-status");
    if(status) status.innerText = "アップロード中... (R2)";
    
    try {
        const filename = 'logos/' + Date.now() + '_' + safeFilename(file.name);
        const res = await fetch(`${WORKER_URL}/${filename}`, {
            method: 'PUT',
            body: file,
            headers: { 'Content-Type': file.type }
        });
        const data = await res.json();

        window.addLogoItem(data.publicUrl);
        if(status) status.innerText = "完了! 保存してください";
    } catch (e) {
        console.error("Logo Upload Error:", e);
        if(status) status.innerText = "エラー: " + e.message;
    }
}

function initAdminDragScroll() {
    // 対象: シードタブ(.seed-tabs) と 操作バー(.tourney-controls)
    const targets = document.querySelectorAll('.seed-tabs, .tourney-controls');

    targets.forEach(slider => {
        let isDown = false;
        let startX;
        let scrollLeft;
        let hasMoved = false; // 移動したかを判定するフラグ

        slider.addEventListener('mousedown', (e) => {
            // ボタン（タブ以外）や入力フォームの上ではドラッグを開始しない
            // ※ '.seed-tab' を除外リストから削除しました（タブ上でもドラッグ可能にするため）
            if (e.target.closest('button') || 
                e.target.closest('input') || 
                e.target.closest('select') || 
                e.target.closest('.mode-switch')) return;

            isDown = true;
            hasMoved = false; // リセット
            slider.style.cursor = 'grabbing';
            startX = e.pageX - slider.offsetLeft;
            scrollLeft = slider.scrollLeft;
        });

        const stopDrag = () => {
            isDown = false;
            slider.style.cursor = 'grab';
            
            // 少し遅延させてから hasMoved をリセット (clickイベント制御のため)
            setTimeout(() => { hasMoved = false; }, 0);
        };

        slider.addEventListener('mouseleave', stopDrag);
        slider.addEventListener('mouseup', stopDrag);

        slider.addEventListener('mousemove', (e) => {
            if (!isDown) return;
            e.preventDefault(); // 文字選択などを防止
            const x = e.pageX - slider.offsetLeft;
            const walk = (x - startX) * 2; // スクロール速度
            slider.scrollLeft = scrollLeft - walk;
            
            // 少しでも動いたら「移動済み」とみなす (誤操作防止の遊び: 5px)
            if (Math.abs(walk) > 5) {
                hasMoved = true;
            }
        });

        // ★重要: ドラッグ（移動）した場合は、その後のクリックイベント（タブ切り替え）を無効化する
        // useCapture: true でイベントを捕まえて止める
        slider.addEventListener('click', (e) => {
            if (hasMoved) {
                e.preventDefault();
                e.stopPropagation();
            }
        }, true);
    });
}

// ▼▼▼ ヘルプモーダル開閉関数 ▼▼▼
window.toggleHelpModal = () => {
    const modal = document.getElementById('help-modal');
    if (modal) {
        modal.classList.toggle('open');
    }
};


window.toggleAutoSync = (checkbox) => {
    if (checkbox.checked) {
        // ON: タイマー始動 (60秒 = 60000ms)
        if (!lastImportConfig) {
            alert("まだ一度もインポートしていません。先に手動でインポートを成功させてください。");
            checkbox.checked = false;
            return;
        }
        
        alert("🔄 自動更新を開始しました。\n60秒ごとに最新情報を取得します。\n(RAYVIS側での入力操作はロックされます)");
        
        // 初回即時実行
        executeImport(true);
        
        syncInterval = setInterval(() => {
            console.log("⏰ Auto-Sync: 実行中...");
            executeImport(true);
        }, 60000);
        
        lockInputs(true); // 入力ロック

    } else {
        // OFF: タイマー停止
        if (syncInterval) clearInterval(syncInterval);
        syncInterval = null;
        alert("⏹️ 自動更新を停止しました。");
        lockInputs(false); // ロック解除
    }
};


// 入力欄をロック/解除する関数
function lockInputs(isLocked) {
    const inputs = document.querySelectorAll('.name-input, .score-area, .btn-plus, .btn-win');
    inputs.forEach(el => {
        if (isLocked) {
            el.style.pointerEvents = "none";
            el.style.opacity = "0.5";
        } else {
            el.style.pointerEvents = "auto";
            el.style.opacity = "1";
        }
    });
    
    // 背景色などでロック状態を分かりやすくする
    const controls = document.querySelector('.tourney-controls');
    if(controls) {
        controls.style.borderBottom = isLocked ? "2px solid #00e676" : "1px solid #222";
    }
}
// ▲▲▲ 追加ここまで ▲▲▲
// 読み込み完了時に実行するようイベント登録
window.addEventListener('DOMContentLoaded', initAdminDragScroll);