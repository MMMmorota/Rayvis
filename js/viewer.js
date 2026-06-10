import { onSnapshot, doc } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";
import { db } from "./config.js";
import { initTourneyData } from "./view_tourney.js";
import { initBRData } from "./view_br.js";
import "./minigame.js"; // 🎮 ひまつぶしミニゲーム (window.toggleMiniGame を提供)

let twitchPlayer = null;
let currentMode = 'tourney';
let isChatVisible = true;
let currentChannel = "twitch"; 
let currentProvider = "twitch"; 
let currentZoom = 1.0;
// グローバル変数に追加


// ★修正: 状態管理を window オブジェクトに移譲（モジュール二重読み込み対策）
if (typeof window.isGlobalSpoilerEnabled === 'undefined') {
    window.isGlobalSpoilerEnabled = true; // デフォルトON
}

// 枠線モード / 接続線スタイル の早期反映 (Firestore 反映前の初回描画ちらつき防止)
try {
    const apply = () => {
        const cached = localStorage.getItem("rayvis_frame_mode");
        if (cached === "none") document.body.classList.add("frame-none");
        const conn = localStorage.getItem("rayvis_conn_style");
        if (conn && conn !== "default") document.body.classList.add("conn-style-" + conn);
    };
    if (document.body) apply();
    else document.addEventListener("DOMContentLoaded", apply, { once: true });
} catch(e) {}


// ▼▼▼ グローバル変数定義 ▼▼▼
let bgPlaylist = [];     // [{url, duration}]
let bgCurrentIndex = 0;
let ytPlayer = null;     // YouTube APIインスタンス
let bgImageTimer = null; // 画像表示秒数タイマー

// YouTube APIをロード (初回のみ)
function loadYouTubeAPI() {
    if (window.YT && window.YT.Player) return;
    const tag = document.createElement('script');
    tag.src = "https://www.youtube.com/iframe_api";
    const firstScriptTag = document.getElementsByTagName('script')[0];
    firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
}


window.onload = () => {
    document.body.classList.remove('pip-mode');
    
    const chatBtn = document.getElementById("btn-chat-toggle");
    if(chatBtn) {
        chatBtn.classList.add("active");
        chatBtn.innerHTML = "💬 チャット ON";
    }
    // initTwitch();
    initSettingsListener(); 
    setMode(currentMode); 
    initZoomEvents();
    initVideoHoverEvents();
    initPipDragEvents();
    
    initDragScroll(); // ★これ（マウスドラッグ移動）を追加！
    // ボタンの初期状態を反映
    updateSpoilerButton();
};

function initTwitch() {
    const embedContainer = document.getElementById("twitch-embed");
    if(!embedContainer) return;

    // もし中身がYouTube(iframe)だったり、空っぽだったりしたらクリア
    if (embedContainer.querySelector('iframe') && !twitchPlayer) {
        embedContainer.innerHTML = "";
    }
    
    // ★既存プレイヤーがいるなら、作り直さずにチャンネル変更だけ試みる
    if (twitchPlayer && embedContainer.hasChildNodes()) {
        try {
            twitchPlayer.setChannel(currentChannel);
        } catch(e) {
            console.error("Twitch setChannel error:", e);
            twitchPlayer = null;
            embedContainer.innerHTML = "";
        }
        return;
    }

    // ★新規作成
    embedContainer.innerHTML = ""; 
    const hostname = window.location.hostname;
    const options = { 
        width: "100%", 
        height: "100%", 
        channel: currentChannel, 
        layout: "video", 
        autoplay: true, 
        muted: false, 
        parent: ["localhost", "127.0.0.1", hostname].filter(h => h) 
    };
    
    try {
        twitchPlayer = new Twitch.Embed("twitch-embed", options);
        twitchPlayer.addEventListener(Twitch.Embed.VIDEO_READY, () => {
            const player = twitchPlayer.getPlayer();
            if(player) { 
                player.play(); 
                player.setMuted(false); 
            }
        });
    } catch(e) {
        console.error("Twitch Embed Init Error:", e);
    }
}

function updateSpoilerButton() {
    const btn = document.getElementById("btn-spoiler-toggle");
    if (!btn) return;
    
    // ★修正: window.isGlobalSpoilerEnabled を参照
    if (window.isGlobalSpoilerEnabled) {
        // 現在：隠れている -> 「公開する」ボタン
        btn.innerHTML = "👁️ 戦績を一斉公開";
        btn.style.color = "#bf94ff";
        btn.style.borderColor = "#bf94ff";
        btn.style.backgroundColor = "rgba(191, 148, 255, 0.1)";
        btn.classList.remove("active");
    } else {
        // 現在：見えている -> 「隠す」ボタン
        btn.innerHTML = "🙈 戦績を隠す";
        btn.style.color = "#777";
        btn.style.borderColor = "#444";
        btn.style.backgroundColor = "transparent";
        btn.classList.add("active");
    }
}

export function getSpoilerState() {
    // 必ず window オブジェクトの状態を返すように修正
    return window.isGlobalSpoilerEnabled;
}

// ★追加: ネタバレ防止切り替え関数
window.toggleGlobalSpoiler = () => {
    window.isGlobalSpoilerEnabled = !window.isGlobalSpoilerEnabled;
    updateSpoilerButton();
    
    // 現在のタブを再選択させて強制的に再描画
    if (typeof window.switchViewerTab === 'function') {
        const activeBtn = document.querySelector('.bracket-tab-btn.active');
        if(activeBtn) {
            activeBtn.click();
        } else {
            window.switchViewerTab('WINNERS');
        }
    }
};

// ★修正: プロバイダに応じてチャットを切り替える関数
function updateChatFrame(provider, channelId) {
    const chatFrame = document.getElementById("twitch-chat-embed");
    if(!chatFrame) return;

    const hostname = window.location.hostname;

    if(provider === 'twitch') {
        chatFrame.style.display = "block";
        chatFrame.src = `https://www.twitch.tv/embed/${channelId}/chat?parent=${hostname}&darkpopout`;
    } 
    else if (provider === 'youtube') {
        // YouTube Live Chat
        // ※注意: YouTubeチャット埋め込みは embed_domain が必須で、ローカル環境等ではブロックされる場合があります
        chatFrame.style.display = "block";
        chatFrame.src = `https://www.youtube.com/live_chat?v=${channelId}&embed_domain=${hostname}`;
    }
    else {
        chatFrame.src = "about:blank";
    }
}

export function changeChannel(input) {
    if (!input) return;

    // プレイヤー枠を表示
    document.body.classList.add('is-player-active');
    const wrapper = document.getElementById('player-wrapper');
    if (wrapper) wrapper.style.display = 'flex'; 

    const { provider, id } = parseStreamInput(input);
    const embedContainer = document.getElementById("twitch-embed");
    
    // ▼▼▼ 【重要】修正ポイント ▼▼▼
    // 変数が同じでも「画面の中身が空っぽ(innerHTMLがない)」なら、
    // 「閉じた後だ」と判断して、強制的に再生処理を通します。
    const isEmpty = (embedContainer.innerHTML.trim() === "");
    
    // 「同じチャンネル」かつ「画面もちゃんとある」場合のみスキップ
    if (currentProvider === provider && currentChannel === id && !isEmpty) return;
    
    currentProvider = provider;
    currentChannel = id;

    if (provider === 'youtube') {
        twitchPlayer = null; 
        
        // 念のため一度空にして、確実に再描画させる
        embedContainer.innerHTML = ""; 
        
        // requestAnimationFrameを使って、ブラウザの描画タイミングに合わせてiframeを挿入
        // (これで「処理が早すぎて表示されない」問題を回避します)
        requestAnimationFrame(() => {
            embedContainer.innerHTML = `<iframe width="100%" height="100%" src="https://www.youtube.com/embed/${id}?autoplay=1&rel=0" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
        });
        
        updateChatFrame('youtube', id);

    } else {
        // Twitch
        initTwitch(); 
        updateChatFrame('twitch', currentChannel);
    }
}

function parseStreamInput(input) {
    const ytRegex = /(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?|live)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i;
    const match = input.match(ytRegex);
    if (match && match[1]) {
        return { provider: 'youtube', id: match[1] };
    }
    let clean = input;
    if (clean.includes('twitch.tv/')) {
        clean = clean.split('twitch.tv/')[1].split('/')[0].split('?')[0];
    }
    return { provider: 'twitch', id: clean };
}

window.toggleChat = () => {
    isChatVisible = !isChatVisible;
    const btn = document.getElementById("btn-chat-toggle");
    const body = document.body;
    if(isChatVisible) {
        btn.classList.add("active");
        btn.innerHTML = "💬 チャット ON";
        body.classList.remove("chat-hidden");
    } else {
        btn.classList.remove("active");
        btn.innerHTML = "💬 チャット OFF";
        body.classList.add("chat-hidden");
    }
};

window.toggleTheaterMode = (forceState) => {
    const body = document.body;
    if (body.classList.contains('pip-mode')) { window.togglePipMode(); return; }
    if (typeof forceState === 'boolean') {
        if(forceState) body.classList.add('theater-mode');
        else body.classList.remove('theater-mode');
    } else { body.classList.toggle('theater-mode'); }
};

window.togglePipMode = () => {
    const body = document.body;
    const isPip = body.classList.contains('pip-mode');
    const btn = document.querySelector('.pip-btn');
    const wrapper = document.getElementById('player-wrapper');

    if (isPip) {
        // ■ 小窓から戻る時
        body.classList.remove('pip-mode');
        // 文字は入れず、アイコンだけにする
        if(btn) btn.innerHTML = "↘"; 
        
        wrapper.style.top = ""; wrapper.style.left = ""; wrapper.style.bottom = ""; wrapper.style.right = ""; wrapper.style.transform = ""; 
    } else {
        // ■ 小窓にする時
        body.classList.add('pip-mode');
        if (body.classList.contains('theater-mode')) body.classList.remove('theater-mode');
        
        // ★ここが原因でした。文字を消してアイコンだけにします
        if(btn) btn.innerHTML = "↖"; 

        const winW = window.innerWidth; const winH = window.innerHeight;
        setTimeout(() => {
            const rect = wrapper.getBoundingClientRect();
            let initialX = winW - rect.width - 20; let initialY = winH - rect.height - 20;
            if (initialX < 0) initialX = 0; if (initialY < 0) initialY = 0;
            wrapper.style.bottom = 'auto'; wrapper.style.right = 'auto'; wrapper.style.left = `${initialX}px`; wrapper.style.top = `${initialY}px`;
        }, 100);
    }
};

let hoverTimeout;
function initVideoHoverEvents() {
    const area = document.getElementById("video-area");
    if(!area) return;
    const showControls = () => {
        area.classList.add("controls-visible");
        clearTimeout(hoverTimeout);
        hoverTimeout = setTimeout(() => { area.classList.remove("controls-visible"); }, 1000); 
    };
    area.addEventListener("mousemove", showControls); area.addEventListener("touchstart", showControls); area.addEventListener("click", showControls);
}

function initPipDragEvents() {
    const wrapper = document.getElementById('player-wrapper');
    let isDragging = false; let startX, startY, initialLeft, initialTop;
    const startDrag = (e) => {
        if (!document.body.classList.contains('pip-mode')) return;
        if (e.target.tagName === 'BUTTON') return;
        e.preventDefault(); isDragging = true;
        const clientX = e.touches ? e.touches[0].clientX : e.clientX; const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        startX = clientX; startY = clientY;
        const rect = wrapper.getBoundingClientRect(); initialLeft = rect.left; initialTop = rect.top;
        wrapper.style.transition = 'none'; wrapper.style.cursor = 'grabbing';
    };
    const onDrag = (e) => {
        if (!isDragging) return;
        if (e.cancelable) e.preventDefault();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX; const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        const dx = clientX - startX; const dy = clientY - startY;
        let newLeft = initialLeft + dx; let newTop = initialTop + dy;
        const winW = window.innerWidth; const winH = window.innerHeight; const elW = wrapper.offsetWidth; const elH = wrapper.offsetHeight;
        if (newLeft < 0) newLeft = 0; if (newLeft + elW > winW) newLeft = winW - elW;
        if (newTop < 0) newTop = 0; if (newTop + elH > winH) newTop = winH - elH;
        wrapper.style.left = `${newLeft}px`; wrapper.style.top = `${newTop}px`;
        wrapper.style.bottom = 'auto'; wrapper.style.right = 'auto';
    };
    const endDrag = () => { if (!isDragging) return; isDragging = false; wrapper.style.cursor = 'grab'; wrapper.style.transition = ''; };
    wrapper.addEventListener('mousedown', startDrag); window.addEventListener('mousemove', onDrag); window.addEventListener('mouseup', endDrag);
    wrapper.addEventListener('touchstart', startDrag, {passive: false}); window.addEventListener('touchmove', onDrag, {passive: false}); window.addEventListener('touchend', endDrag);
    window.addEventListener('resize', () => {
        if (!document.body.classList.contains('pip-mode')) return;
        const rect = wrapper.getBoundingClientRect(); const winW = window.innerWidth; const winH = window.innerHeight;
        let newLeft = rect.left; let newTop = rect.top;
        if (newLeft < 0) newLeft = 0; if (newLeft + rect.width > winW) newLeft = winW - rect.width;
        if (newTop < 0) newTop = 0; if (newTop + rect.height > winH) newTop = winH - rect.height;
        wrapper.style.left = `${newLeft}px`; wrapper.style.top = `${newTop}px`;
    });
}

function initSettingsListener() {
    loadYouTubeAPI();

    onSnapshot(doc(db, "config", "appSettings"), (docSnap) => {
        const data = docSnap.data() || { showTourney: true, showBR: true };
        
        // --- モード切替の同期 ---
        const btnTourney = document.getElementById("tab-tourney");
        const btnBR = document.getElementById("tab-br");
        
        if(data.showTourney) btnTourney.classList.remove("hidden"); else btnTourney.classList.add("hidden");
        if(data.showBR) btnBR.classList.remove("hidden"); else btnBR.classList.add("hidden");
        
        if(currentMode === 'tourney' && !data.showTourney && data.showBR) window.setMode('br');
        else if(currentMode === 'br' && !data.showBR && data.showTourney) window.setMode('tourney');

        // --- 背景プレイリスト処理 ---
        let rawList = data.bgPlaylist || [];
        if (rawList.length === 0 && data.bgUrl) rawList = [data.bgUrl];

        const newPlaylist = rawList.map(item => {
            if (typeof item === 'object' && item.url) return { url: item.url, duration: item.duration ?? 10, type: item.type || "" };
            if (typeof item === 'string') return { url: item, duration: 10, type: "" };
            return null;
        }).filter(x => x && x.url);
        
        const fitMode = data.bgFit || "cover";
        const isDiff = JSON.stringify(newPlaylist.map(x => x.url)) !== JSON.stringify(bgPlaylist.map(x => x.url));
        
        if (isDiff) {
            bgPlaylist = newPlaylist;
            bgCurrentIndex = 0;
            playBackground(fitMode);
        } else {
            const bgContainer = document.getElementById("static-bg");
            if (bgContainer) {
                bgContainer.classList.remove("mode-cover", "mode-contain");
                bgContainer.classList.add("mode-" + fitMode);
            }
        }

        // --- 文字色設定 ---
        if (data.colors) {
            const r = document.documentElement;
            r.style.setProperty('--color-winners', data.colors.winners || '#ffffff');
            r.style.setProperty('--color-losers', data.colors.losers || '#448aff');
            r.style.setProperty('--color-final', data.colors.final || '#ff2a2a');
        }

        if (data.keepTickerInObs === true) {
            document.body.classList.add("keep-ticker-obs");
        } else {
            document.body.classList.remove("keep-ticker-obs");
        }

        // 枠線モード (Admin から同期) — body.frame-none で枠なし、無印で枠あり
        const frameMode = data.frameMode === "none" ? "none" : "bordered";
        document.body.classList.toggle("frame-none", frameMode === "none");
        try { localStorage.setItem("rayvis_frame_mode", frameMode); } catch(e) {}

        // 接続線スタイル (body.conn-style-* で適用)
        const allowedConn = ["default","rainbow","energy","neon","minimal","thick"];
        const connStyle = allowedConn.includes(data.connectorStyle) ? data.connectorStyle : "default";
        allowedConn.forEach(s => document.body.classList.remove("conn-style-" + s));
        if (connStyle !== "default") document.body.classList.add("conn-style-" + connStyle);
        try { localStorage.setItem("rayvis_conn_style", connStyle); } catch(e) {}
// ★セルテーマの適用
        const cellTheme = data.cellTheme || "default";
        const bracketContainer = document.getElementById("bracket-container");
        if (bracketContainer) {
            bracketContainer.classList.remove(
                "cell-theme-default",
                "cell-theme-neon", 
                "cell-theme-fire",
                "cell-theme-ice",
                "cell-theme-gold",
                "cell-theme-cyber"
            );
            if (cellTheme !== "default") {
                bracketContainer.classList.add(`cell-theme-${cellTheme}`);
            }
        }


        // ▼▼▼ [変更] viewer.js : スポンサーロゴ更新処理 ▼▼▼
        const tickerTrack = document.getElementById("sponsor-track");
        const tickerBar = document.getElementById("sponsor-ticker-bar");
        
        if (tickerTrack && tickerBar) {
            let logoList = [];
            // DBからリストを取得
            if (Array.isArray(data.logoList) && data.logoList.length > 0) {
                // 新形式: {url: '...', link: '...'} または 旧形式: 'url'
                logoList = data.logoList;
            } else if (data.logoUrl && data.logoUrl.trim() !== "") {
                // 旧データ互換
                logoList = [{ url: data.logoUrl }];
            } else {
                // 空ならデフォルト (Vite ビルド対応: new URL で実体パスを得る)
                logoList = [{ url: new URL("../rayvis_logo.png", import.meta.url).href }];
            }

            // HTML生成
            const generateImg = (item) => {
                const url = (typeof item === 'object') ? item.url : item;
                const link = (typeof item === 'object' && item.link) ? item.link : "";
                // data-link属性にリンク先を埋め込む
                return `<img src="${url}" class="sponsor-logo-item" data-link="${link}">`;
            };
            
            const htmlSet = logoList.map(item => generateImg(item)).join("");
            
            // 無限ループ用に20セット配置して隙間を埋める
            tickerTrack.innerHTML = htmlSet.repeat(20);
            
            tickerBar.style.display = "flex";

            // アニメーション開始（物理演算・クリック判定）
            startTickerInteraction(tickerTrack, logoList.length);
        }
    });
}

// ▼▼▼ [追加] viewer.js : ロゴを掴んで動かせる物理演算ロジック ▼▼▼

let tickerAnimId = null; // アニメーションのID管理

function startTickerInteraction(track, itemCount) {
    if (tickerAnimId) cancelAnimationFrame(tickerAnimId);

    // --- パラメータ設定 ---
    const BASE_SPEED = -1.0;  // 通常時の速度
    const FRICTION = 0.05;    // 摩擦係数（慣性の効き具合）
    
    // --- 変数定義 ---
    let currentX = 0;
    let velocity = BASE_SPEED; 
    let isDragging = false;
    
    let startX = 0;       
    let lastX = 0;        
    let dragStartX = 0;   // クリック判定用: 掴み始めの位置

    // ループ幅の計算
    let loopWidth = 0;
    const updateMetrics = () => {
        // 4セット配置したので、全幅の1/4を1ループとする
        loopWidth = track.scrollWidth / 4; 
    };
    // 画像読み込み待ち
    setTimeout(updateMetrics, 500);
    window.addEventListener('resize', updateMetrics);

    // --- メインループ (物理演算) ---
    function animate() {
        if (!isDragging) {
            // 手を離している時：目標速度（BASE_SPEED）に徐々に近づける（慣性）
            velocity += (BASE_SPEED - velocity) * FRICTION;
            currentX += velocity;
        }

        // 無限ループ処理
        if (loopWidth > 0) {
            if (currentX <= -loopWidth) {
                currentX += loopWidth; // 左端を超えたら戻す
            } else if (currentX > 0) {
                currentX -= loopWidth; // 右端を超えたら戻す
            }
        }

        track.style.transform = `translate3d(${currentX}px, 0, 0)`;
        tickerAnimId = requestAnimationFrame(animate);
    }

    // --- イベントハンドラ ---
    
    const onStart = (clientX) => {
        isDragging = true;
        startX = clientX;
        lastX = clientX;
        dragStartX = currentX;
        
        velocity = 0; // 掴んだ瞬間は止める
        
        track.style.cursor = 'grabbing';
        track.style.transition = 'none';
    };

    const onMove = (clientX) => {
        if (!isDragging) return;
        
        const diff = clientX - startX;
        currentX = dragStartX + diff;

        // 手の動きから「投げる速度」を計算
        velocity = clientX - lastX;
        lastX = clientX;
    };

    const onEnd = (e) => {
        // ★クリック判定
        // 「掴んだ位置」と「今の位置」のズレが小さければクリックとみなす
        const moveDist = Math.abs(currentX - dragStartX);
        
        if (isDragging && moveDist < 5) {
            let target = e.target;
            
            // タッチ操作の場合のターゲット補正
            if(e.type === 'touchend' && e.changedTouches && e.changedTouches.length > 0) {
                const t = e.changedTouches[0];
                target = document.elementFromPoint(t.clientX, t.clientY);
            }

            // data-link属性があれば開く
            if (target && target.dataset.link) {
                // OBSモード中（背景透過・グリーンバック）は誤操作防止のため開かない
                if (!document.body.classList.contains('obs-green') && !document.body.classList.contains('obs-transparent')) {
                    window.open(target.dataset.link, '_blank');
                }
            }
        }

        isDragging = false;
        track.style.cursor = 'grab';
    };

    // PC (Mouse)
    track.onmousedown = (e) => { e.preventDefault(); onStart(e.clientX); };
    window.onmousemove = (e) => { if(isDragging) onMove(e.clientX); }; 
    window.onmouseup = onEnd;

    // スマホ (Touch)
    track.ontouchstart = (e) => { onStart(e.touches[0].clientX); };
    window.ontouchmove = (e) => { if(isDragging) onMove(e.touches[0].clientX); };
    window.ontouchend = onEnd;

    // アニメーション開始
    animate();
}
function playBackground(fitMode) {
    // タイマークリア
    if (bgImageTimer) { clearTimeout(bgImageTimer); bgImageTimer = null; }

    // 空ならデフォルトとして rayvis_logo.png を背景画像として表示
    //   Vite ビルド対応: new URL(..., import.meta.url) で
    //   開発時はソース直、ビルド時はハッシュ付きアセットパスに自動変換される
    if (bgPlaylist.length === 0) {
        clearAllBackgrounds();
        const bgContainer = document.getElementById("static-bg");
        if (bgContainer) {
            // 通常はトリミング無しの contain (ロゴ全体を見せる) が自然
            bgContainer.classList.remove("mode-cover");
            bgContainer.classList.add("mode-contain");
        }
        const defaultLogoUrl = new URL("../rayvis_logo.png", import.meta.url).href;
        playImage(defaultLogoUrl);
        return;
    }

    // インデックスが範囲外なら0に戻す（ループ再生）
    if (bgCurrentIndex >= bgPlaylist.length) bgCurrentIndex = 0;

    const item = bgPlaylist[bgCurrentIndex];
    const url = item.url;
    const duration = item.duration ?? 10;
    const explicitType = item.type || "";

    // モードクラス適用
    const bgContainer = document.getElementById("static-bg");
    if (bgContainer) {
        bgContainer.classList.remove("mode-cover", "mode-contain");
        bgContainer.classList.add("mode-" + (fitMode || "cover"));
    }

    // URL判定: まず明示 type を優先、なければ URL から推測
    const ytMatch = url.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/);
    const isVideoFile = url.match(/\.(mp4|webm)(\?.*)?$/i);
    const isYouTube = explicitType === "youtube" || (!explicitType && ytMatch && ytMatch[1]);
    const isVideo = explicitType === "video" || (!explicitType && !!isVideoFile);

    // 前のメディアをクリア
    clearAllBackgrounds();

    if (isYouTube && ytMatch && ytMatch[1]) {
        // YouTube APIで再生（終了時に次へ）
        playYouTube(ytMatch[1]);
    } else if (isVideo) {
        // MP4 (videoタグ)で再生（終了時に次へ）
        playMp4(url);
    } else {
        // 画像
        playImage(url);
        // 秒数タイマーで次へ（0=無限、リスト1件なら不要）
        if (duration > 0 && bgPlaylist.length > 1) {
            bgImageTimer = setTimeout(() => {
                bgCurrentIndex++;
                const container = document.getElementById("static-bg");
                const fit = container && container.classList.contains("mode-contain") ? "contain" : "cover";
                playBackground(fit);
            }, duration * 1000);
        }
    }
}

function clearAllBackgrounds() {
    const bgImage = document.getElementById("bg-image");
    const bgBlur = document.getElementById("bg-image-blur"); // ★取得
    const bgVideo = document.getElementById("bg-video");
    const wrapper = document.getElementById("bg-iframe-wrapper");

    // 画像クリア
    if(bgImage) bgImage.style.backgroundImage = "";


    // ▼▼▼ 追加: ぼかし背景もクリア ▼▼▼
    if(bgBlur) {
        bgBlur.style.backgroundImage = "";
        bgBlur.style.display = "none";
    }
    
    // MP4クリア
    if(bgVideo) {
        bgVideo.style.display = "none";
        bgVideo.pause();
        bgVideo.src = "";
        // イベントリスナー削除のためクローン置換
        const newVideo = bgVideo.cloneNode(true);
        bgVideo.parentNode.replaceChild(newVideo, bgVideo);
    }

    // YouTubeクリア
    // APIインスタンス破棄
    if(ytPlayer) {
        try { ytPlayer.destroy(); } catch(e){}
        ytPlayer = null;
    }
    // iframe(またはdiv)の中身をリセットして再利用可能にする
    if(wrapper) {
        wrapper.style.display = "none";
        wrapper.innerHTML = '<div id="bg-iframe"></div>'; // API用のターゲットdivを復活させる
    }
}

function playMp4(url) {
    const bgVideo = document.getElementById("bg-video");
    if(!bgVideo) return;

    bgVideo.style.display = "block";
    bgVideo.src = url;
    bgVideo.load();
    bgVideo.play().catch(e => {});

    // ★終了検知
    bgVideo.addEventListener('ended', onMediaEnded, { once: true });
}


function playYouTube(videoId) {
    const wrapper = document.getElementById("bg-iframe-wrapper");
    if(wrapper) wrapper.style.display = "block";

    // APIロード待ち
    if (!window.YT || !window.YT.Player) {
        setTimeout(() => playYouTube(videoId), 500);
        return;
    }

    // APIでプレイヤー生成
    ytPlayer = new YT.Player('bg-iframe', {
        height: '100%',
        width: '100%',
        videoId: videoId,
        playerVars: {
            'autoplay': 1,
            'controls': 0,
            'disablekb': 1,
            'fs': 0,
            'iv_load_policy': 3, // アノテーションOFF
            'rel': 0,
            'showinfo': 0,
            'mute': 1,
            'loop': 0,
            'playsinline': 1,
            // cc_load_policy は 1(ON) 以外効かないことが多いので削除し、JS制御に任せます
        },
        events: {
            'onReady': (event) => {
                event.target.mute();
                event.target.playVideo();
                // 念のためここでも消しておく
                if (typeof event.target.unloadModule === 'function') {
                    event.target.unloadModule("captions");
                    event.target.unloadModule("cc"); 
                }
            },
            'onStateChange': onPlayerStateChange
        }
    });
}

function playImage(url) {
    const bgImage = document.getElementById("bg-image");
    const bgBlur = document.getElementById("bg-image-blur"); // ★取得
    if(bgImage) {
        bgImage.style.backgroundImage = `url('${url}')`;
    }

    // ▼▼▼ 追加: ぼかし背景にもセットして表示 ▼▼▼
    if(bgBlur) {
        bgBlur.style.backgroundImage = `url('${url}')`;
        bgBlur.style.display = "block";
    }

    // 画像の秒数タイマーはplayBackground側で設定済み
}


function onMediaEnded() {
    console.log("MP4 Ended. Next...");
    bgCurrentIndex++;
    // 現在のFitモードを維持して次を再生
    const container = document.getElementById("static-bg");
    const fit = container && container.classList.contains("mode-contain") ? "contain" : "cover";
    playBackground(fit);
}


function onPlayerStateChange(event) {
    // 1 = YT.PlayerState.PLAYING (再生開始)
    if (event.data === 1) {
        // ★ここが修正ポイント: 再生が始まった瞬間に字幕を強制的にアンロードする
        if (typeof event.target.unloadModule === 'function') {
            event.target.unloadModule("captions");
            event.target.unloadModule("cc");
        }
    }

    // 0 = YT.PlayerState.ENDED (再生終了)
    if (event.data === 0) {
        console.log("YouTube Ended. Next...");
        bgCurrentIndex++;
        const container = document.getElementById("static-bg");
        const fit = container && container.classList.contains("mode-contain") ? "contain" : "cover";
        playBackground(fit);
    }
}


window.setMode = (mode) => {
    currentMode = mode;
    document.getElementById("tab-tourney").classList.toggle('active', mode === 'tourney');
    document.getElementById("tab-br").classList.toggle('active', mode === 'br');
    document.querySelectorAll('.view-section').forEach(v => v.classList.remove('active'));
    const menuWrapper = document.getElementById("bracket-menu-wrapper");
    if(mode === 'tourney') {
        document.getElementById('view-tourney').classList.add('active');
        if(menuWrapper) menuWrapper.style.display = "block";
        initTourneyData();
    } else {
        document.getElementById('view-br').classList.add('active');
        if(menuWrapper) menuWrapper.style.display = "none";
        initBRData();
    }
    applyZoom();
};

window.changeZoom = (val) => { currentZoom = parseFloat(val); applyZoom(); updateSliderUI(); };

function updateSliderUI() {
    const slider = document.getElementById("zoom-slider"); 
    const label = document.getElementById("zoom-val");
    
    // 要素が存在する場合のみ値を更新する（HTMLから削除されてもエラーにならないように）
    if(slider && parseFloat(slider.value) !== currentZoom) slider.value = currentZoom;
    if(label) label.innerText = Math.round(currentZoom * 100) + "%";
}

export function applyZoom() {
    const targetId = currentMode === 'tourney' ? 'bracket-container' : 'br-grid';
    const el = document.getElementById(targetId);
    if(el) el.style.transform = `scale(${currentZoom})`;
    const otherId = currentMode === 'tourney' ? 'br-grid' : 'bracket-container';
    const other = document.getElementById(otherId);
    if(other) other.style.transform = `scale(${currentZoom})`;
}

function initZoomEvents() {
    const wrapper = document.getElementById("main-content");
    if(!wrapper) return;
    wrapper.addEventListener("wheel", (e) => {
        if (e.ctrlKey) {
            e.preventDefault(); 
            const delta = e.deltaY * -0.004;
            const newZoom = Math.min(Math.max(0.3, currentZoom + delta), 2.0);
            window.changeZoom(newZoom);
        }
    }, { passive: false });
    let initialDistance = 0;
    wrapper.addEventListener("touchstart", (e) => {
        if (e.touches.length === 2) {
            initialDistance = getDistance(e.touches[0], e.touches[1]);
        }
    }, { passive: false });
    wrapper.addEventListener("touchmove", (e) => {
        if (e.touches.length === 2) {
            e.preventDefault(); 
            const currentDistance = getDistance(e.touches[0], e.touches[1]);
            if (initialDistance > 0) {
                const scaleChange = currentDistance / initialDistance;
                const newZoom = Math.min(Math.max(0.3, currentZoom * scaleChange), 2.0);
                window.changeZoom(newZoom);
            }
        }
    }, { passive: false });
}

function getDistance(touch1, touch2) {
    const dx = touch1.clientX - touch2.clientX;
    const dy = touch1.clientY - touch2.clientY;
    return Math.sqrt(dx * dx + dy * dy);
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        window.toggleTheaterMode(false);
        if (document.body.classList.contains('pip-mode')) window.togglePipMode();
    }
});



// 閉じるボタン
window.closePlayer = () => {
    document.body.classList.remove('is-player-active');
    document.body.classList.remove('theater-mode');
    document.body.classList.remove('pip-mode');

    const wrapper = document.getElementById('player-wrapper');
    if (wrapper) wrapper.style.display = 'none';
    
    const embed = document.getElementById("twitch-embed");
    if (embed) embed.innerHTML = "";
    
    const chat = document.getElementById("twitch-chat-embed");
    if (chat) chat.src = "about:blank";
    
    // ★最重要: 変数をnullに戻す。
    // これをしないと、次に同じチャンネルを開こうとした時に
    // 「すでに開いている」と判定されて処理が止まってしまう。
    twitchPlayer = null; 
    currentChannel = null;
    currentProvider = null;
};

window.toggleViewMode = () => {
    const container = document.getElementById("bracket-container");
    const btn = document.getElementById("btn-view-mode-toggle");
    
    if (!container || !btn) return;

    // クラスを付け外ししてモードを切り替え
    const isListMode = container.classList.toggle("mobile-list-view");
    
    if (isListMode) {
        // リスト表示になったら
        btn.innerHTML = "🌲 ツリー表示";
        btn.classList.add("active");
        
        // ズームを100%に戻して見やすくする
        window.changeZoom(1.0);
        
        // スライダーがある場合のみリセット反映
        const slider = document.getElementById("zoom-slider");
        if(slider) slider.value = 1.0;
        const label = document.getElementById("zoom-val");
        if(label) label.innerText = "100%";
        
    } else {
        // ツリー表示に戻ったら
        btn.innerHTML = "📄 リスト表示";
        btn.classList.remove("active");
    }
};


// ★追加: OBSモード切替ロジック (通常 -> グリーン -> 透過 -> 通常)
window.toggleObsMode = () => {
    const body = document.body;
    
    if (body.classList.contains('obs-green')) {
        // グリーン -> 透過へ
        body.classList.remove('obs-green');
        body.classList.add('obs-transparent');
        
        // アラートの代わりにヒントを表示
        showObsExitHint("🏁 背景透過モード\n(ダブルタップ、Escで解除)");
        
    } else if (body.classList.contains('obs-transparent')) {
        // 透過 -> 通常へ
        exitObsMode();
        
    } else {
        // 通常 -> グリーンへ
        body.classList.add('obs-green');
        
        // アラートの代わりにヒントを表示
        showObsExitHint("🟩 グリーンバックモード\n(ダブルタップ、Escで解除)");
    }
};

function exitObsMode() {
    const body = document.body;
    if (body.classList.contains('obs-green') || body.classList.contains('obs-transparent')) {
        body.classList.remove('obs-green', 'obs-transparent');
        
        // 念のためシアター/PIPの状態もリセットしないように、単純にクラス削除だけ行う
        // もし必要ならアラートを出す
        // alert("通常モードに戻りました");
    }
}

// ---------------------------------------------------------
//  復帰トリガー (キーボード & タッチ)
// ---------------------------------------------------------

// 1. キーボード (Escキー)
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        // 既存のシアター/PIP解除
        if (typeof window.toggleTheaterMode === 'function') window.toggleTheaterMode(false);
        if (document.body.classList.contains('pip-mode')) window.togglePipMode();
        
        // OBSモード解除
        exitObsMode();
    }
});

let lastTap = 0;
document.addEventListener('touchend', detectDoubleTap); // スマホ用
document.addEventListener('click', detectDoubleTap);    // PC用 (クリック)

function detectDoubleTap(e) {
    // OBSモード中以外は反応させない (誤操作防止)
    const body = document.body;
    if (!body.classList.contains('obs-green') && !body.classList.contains('obs-transparent')) {
        return;
    }

    const currentTime = new Date().getTime();
    const tapLength = currentTime - lastTap;

    // 500ミリ秒以内にもう一度タップされたら「ダブルタップ」とみなす
    if (tapLength < 500 && tapLength > 0) {
        e.preventDefault(); // 拡大縮小などを防ぐ
        exitObsMode();
    }
    lastTap = currentTime;
}

let obsHintTimeout = null;

// OBSモード中に画面（試合カード以外）をタップしたらヒントを表示
document.addEventListener('click', (e) => {
    const body = document.body;
    
    // OBSモード中でないなら何もしない
    if (!body.classList.contains('obs-green') && !body.classList.contains('obs-transparent')) {
        return;
    }

    // 試合カードやボタンなど、操作が必要な要素をタップした場合はヒントを出さない
    if (e.target.closest('.match-card') || e.target.closest('button') || e.target.closest('input')) {
        return;
    }

    showObsExitHint();
});


function showObsExitHint(msg) {
    let hint = document.getElementById('obs-mode-hint');
    
    if (!hint) {
        hint = document.createElement('div');
        hint.id = 'obs-mode-hint';
        document.body.appendChild(hint);
    }

    // メッセージが指定されていればそれを、なければデフォルトを表示
    hint.innerText = msg || 'ダブルタップ、EscでOBS解除';

    // アニメーションリセット
    hint.classList.remove('visible');
    void hint.offsetWidth; 
    hint.classList.add('visible');
    
    if (obsHintTimeout) clearTimeout(obsHintTimeout);
    
    // 2秒後に消す
    obsHintTimeout = setTimeout(() => {
        hint.classList.remove('visible');
    }, 2000);
}

function initDragScroll() {
    const main = document.getElementById("main-content");
    let isDown = false;
    let startX, startY, scrollLeft, scrollTop;
    let activeSection = null;

    // マウスボタンを押した時
    main.addEventListener('mousedown', (e) => {
        // 以下の要素の上ではドラッグを開始しない（誤操作防止）
        // ・ボタン、入力欄
        // ・下部のスポンサーロゴバー
        // ・試合カード (クリックでチャンネル変更するため)
        // ・BRカード
        if (e.target.closest('button') || e.target.closest('input') || 
            e.target.closest('#sponsor-ticker-bar') || 
            e.target.closest('.match-card') || 
            e.target.closest('.br-card')) return;

        // 現在表示されているセクション（トーナメント or BR）を取得
        activeSection = document.querySelector('.view-section.active');
        if(!activeSection) return;

        isDown = true;
        activeSection.style.cursor = 'grabbing'; // カーソルをグーに
        
        // 開始位置と、その時のスクロール位置を記録
        startX = e.pageX - activeSection.offsetLeft;
        startY = e.pageY - activeSection.offsetTop;
        scrollLeft = activeSection.scrollLeft;
        scrollTop = activeSection.scrollTop;
    });

    // マウスがウィンドウ外に出た時 / 離した時
    const stopDrag = () => {
        isDown = false;
        if(activeSection) activeSection.style.cursor = 'grab'; // パーに戻す
    };
    window.addEventListener('mouseleave', stopDrag);
    window.addEventListener('mouseup', stopDrag);

    // マウスを動かした時
    window.addEventListener('mousemove', (e) => {
        if (!isDown || !activeSection) return;
        e.preventDefault(); // 文字選択などを防ぐ
        
        const x = e.pageX - activeSection.offsetLeft;
        const y = e.pageY - activeSection.offsetTop;
        
        // どれだけ動いたか (移動量)
        const walkX = (x - startX); 
        const walkY = (y - startY);
        
        // スクロール位置を更新 (逆方向に動かすことで「引っ張る」感覚になる)
        activeSection.scrollLeft = scrollLeft - walkX;
        activeSection.scrollTop = scrollTop - walkY;
    });
}

// =========================================
// ★新規追加: リザルト画像（トーナメント表）のダウンロード機能
// =========================================
window.downloadResultImage = async function() {
    // 撮影対象を取得（viewer.html では "bracket-container" が大枠になります）
    const target = document.getElementById("bracket-container");

    if (!target) return alert("トーナメント表が見つかりません。");

    const originalTransform = target.style.transform;
    const btn = document.querySelector('button[onclick="window.downloadResultImage()"]');
    const originalText = btn.innerHTML;

    try {
        btn.innerHTML = "⏳ 画像を生成中...";
        btn.disabled = true;

        // 撮影のために一時的にズームをリセット
        target.style.transform = "none";
        // 右下や全体に少し余白を作ってロゴを配置しやすくする
        const originalPadding = target.style.padding;
        target.style.padding = "40px 100px 80px 40px"; // 上、右、下、左の余白

        // 右下にRayvisのウォーターマークを追加
        const watermark = document.createElement("div");
        watermark.innerHTML = "🏆 Created by Rayvis";
        watermark.style.position = "absolute";
        watermark.style.bottom = "20px";
        watermark.style.right = "30px";
        watermark.style.color = "rgba(255, 255, 255, 0.3)";
        watermark.style.fontSize = "28px";
        watermark.style.fontWeight = "900";
        watermark.style.fontFamily = "'Montserrat', sans-serif";
        watermark.style.zIndex = "9999";
        target.appendChild(watermark);

        // 少し待ってから描画（DOMの反映待ち）
        await new Promise(resolve => setTimeout(resolve, 300));

        // html2canvasで撮影（背景色をRayvisの黒に指定、高画質化）
        const canvas = await html2canvas(target, {
            backgroundColor: '#0e0e10',
            scale: 2,
            useCORS: true, // 外部画像の読み込み許可
            logging: false
        });

        // ダウンロード処理
        const link = document.createElement('a');
        link.download = `Rayvis_Result_${Date.now()}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();

        // お掃除
        target.removeChild(watermark);
        target.style.padding = originalPadding;

    } catch (e) {
        console.error("画像生成エラー:", e);
        alert("画像の生成に失敗しました。\n" + e.message);
    } finally {
        // ズームを元に戻す
        target.style.transform = originalTransform;
        btn.innerHTML = originalText;
        btn.disabled = false;
    }
};

// ▼▼▼ ヘルプモーダル開閉関数 ▼▼▼
window.toggleHelpModal = () => {
    const modal = document.getElementById('help-modal');
    if (modal) {
        modal.classList.toggle('open');
    }
};

// =========================================
// 📋 スマホ用対戦詳細ポップアップ (Match Detail Popup)
// =========================================

function createMatchDetailPopupElements() {
    if (document.getElementById('match-detail-popup')) return;
    
    const overlay = document.createElement('div');
    overlay.id = 'match-detail-overlay';
    overlay.onclick = () => window.hideMatchDetailPopup();
    document.body.appendChild(overlay);
    
    const popup = document.createElement('div');
    popup.id = 'match-detail-popup';
    popup.innerHTML = `
        <div class="popup-header">
            <span class="popup-title">対戦詳細</span>
            <button class="popup-close-btn" onclick="window.hideMatchDetailPopup()">×</button>
        </div>
        <div class="popup-vs-container">
            <div class="popup-player-row">
                <span class="popup-player-name" id="popup-p1-name">Player 1</span>
                <span class="popup-score" id="popup-p1-score">0</span>
            </div>
            <div class="popup-vs-divider">— VS —</div>
            <div class="popup-player-row">
                <span class="popup-player-name" id="popup-p2-name">Player 2</span>
                <span class="popup-score" id="popup-p2-score">0</span>
            </div>
        </div>
        <div class="popup-info-section">
            <div class="popup-info-label">MAP / INFO</div>
            <div class="popup-info-value" id="popup-info-value"></div>
        </div>
        <button class="popup-watch-btn" id="popup-watch-btn" onclick="window.playFromPopup()">
            📺 この試合を視聴する
        </button>
    `;
    document.body.appendChild(popup);
}

let currentPopupMatchData = null;

window.showMatchDetailPopup = (data) => {
    createMatchDetailPopupElements();
    currentPopupMatchData = data;
    
    document.getElementById('popup-p1-name').textContent = data.p1 || 'TBD';
    document.getElementById('popup-p2-name').textContent = data.p2 || 'TBD';
    document.getElementById('popup-p1-score').textContent = data.p1Score || 0;
    document.getElementById('popup-p2-score').textContent = data.p2Score || 0;
    document.getElementById('popup-info-value').textContent = data.info || '';
    
    const p1Name = document.getElementById('popup-p1-name');
    const p2Name = document.getElementById('popup-p2-name');
    const p1Score = document.getElementById('popup-p1-score');
    const p2Score = document.getElementById('popup-p2-score');
    
    p1Name.classList.toggle('winner', data.winner === data.p1 && data.winner);
    p2Name.classList.toggle('winner', data.winner === data.p2 && data.winner);
    p1Score.classList.toggle('winner', data.winner === data.p1 && data.winner);
    p2Score.classList.toggle('winner', data.winner === data.p2 && data.winner);
    
    const watchBtn = document.getElementById('popup-watch-btn');
    if (data.hasStream) {
        watchBtn.disabled = false;
        watchBtn.textContent = data.isArchive ? '🔴 アーカイブを視聴' : '📺 ライブ視聴する';
    } else {
        watchBtn.disabled = true;
        watchBtn.textContent = '配信なし';
    }
    
    document.getElementById('match-detail-overlay').classList.add('open');
    document.getElementById('match-detail-popup').classList.add('open');
};

window.hideMatchDetailPopup = () => {
    const overlay = document.getElementById('match-detail-overlay');
    const popup = document.getElementById('match-detail-popup');
    if (overlay) overlay.classList.remove('open');
    if (popup) popup.classList.remove('open');
    currentPopupMatchData = null;
};

window.playFromPopup = () => {
    if (!currentPopupMatchData || !currentPopupMatchData.hasStream) return;
    
    const data = currentPopupMatchData;
    const typeText = data.isArchive ? "アーカイブ再生" : "視聴中";
    document.getElementById("now-playing").innerText = `${typeText}: ${data.p1} vs ${data.p2}`;
    
    changeChannel(data.stream);
    window.hideMatchDetailPopup();
};