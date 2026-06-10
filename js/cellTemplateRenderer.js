/**
 * ============================================
 * セルテンプレート レンダラー（共有モジュール）
 * ============================================
 * sample4.htmlの高品質アニメーションをViewer/Admin両方で使用
 */

import { PRESET_TEMPLATES } from "./cellTemplates.js";

// SVG gooフィルタ（ページに1つだけ挿入）
let gooInjected = false;
function ensureGooFilter() {
    if (gooInjected) return;
    if (document.getElementById('rayvis-goo-filter')) { gooInjected = true; return; }
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('style', 'position:absolute;width:0;height:0;pointer-events:none;');
    svg.innerHTML = `<defs>
        <filter id="rayvis-goo"><feGaussianBlur in="SourceGraphic" stdDeviation="8" result="blur"/><feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -9" result="goo"/><feComposite in="SourceGraphic" in2="goo" operator="atop"/></filter>
    </defs>`;
    svg.id = 'rayvis-goo-filter';
    document.body.appendChild(svg);
    gooInjected = true;
}

/**
 * テンプレートIDからテンプレートデータを解決
 */
export function resolveTemplate(matchData, cache) {
    let id = matchData.cellTemplateId || matchData.cellTheme || "default";
    // 旧テーマ名を新テンプレートIDにマッピング
    const legacyMap = { fire: "flame", gold: "default", cyber: "default" };
    if (legacyMap[id]) id = legacyMap[id];
    if (cache && cache[id]) return cache[id];
    return PRESET_TEMPLATES[id] || PRESET_TEMPLATES["default"];
}

/**
 * セルにテンプレートを適用（色＋アニメーション）
 */
export function applyCellTemplate(element, matchData, cache) {
    const tmpl = resolveTemplate(matchData, cache);
    
    // まず既存のアニメーション要素をクリア
    element.querySelectorAll('.cell-tpl-anim').forEach(el => el.remove());
    
    if (!tmpl || tmpl.id === "default") {
        // デフォルト: スタイルリセット
        element.style.background = "";
        element.style.border = "";
        element.style.boxShadow = "";
        element.style.borderRadius = "";
        element.style.overflow = "";
        element.removeAttribute("data-cell-template");
        return;
    }
    
    const c = tmpl.colors || {};
    
    // 基本スタイル
    element.style.background = c.bgGradient || c.bgColor || "";
    element.style.borderRadius = (c.borderRadius || 6) + "px";
    element.style.boxShadow = c.shadowBlur ? `0 0 ${c.shadowBlur}px ${c.shadowColor || "transparent"}` : "";
    element.style.position = "relative";
    element.style.overflow = "visible";
    
    // アニメーション付きテンプレートは枠線・背景なし（アニメ自体がセル形状を形成）
    const preset = tmpl.animation?.preset || "none";
    if (preset !== "none") {
        element.style.border = "none";
        element.style.background = "transparent";
        element.style.backdropFilter = "none";
        element.style.boxShadow = "none";
    } else {
        element.style.border = `${c.borderWidth || 1}px solid ${c.borderColor || "#444"}`;
    }
    
    // テキスト色CSS変数
    element.style.setProperty('--tpl-text-color', c.textColor || '#ccc');
    element.style.setProperty('--tpl-score-color', c.scoreColor || '#888');
    element.style.setProperty('--tpl-winner-text', c.winnerTextColor || '#00e676');
    element.style.setProperty('--tpl-winner-score', c.winnerScoreColor || '#00e676');
    element.style.setProperty('--tpl-win-bar', c.winBarColor || '#00e676');
    element.style.setProperty('--tpl-divider', c.dividerColor || '#2a2a2d');
    element.style.setProperty('--tpl-accent', c.accentColor || '#444');
    
    element.setAttribute("data-cell-template", tmpl.id);
    
    // アニメーション適用
    if (preset === "none") return;
    
    ensureGooFilter();
    
    const accent = c.accentColor || '#ff6600';
    const speed = tmpl.animation?.speed || 1.0;
    const intensity = tmpl.animation?.intensity || 0.7;
    
    const animLayer = document.createElement("div");
    animLayer.className = "cell-tpl-anim cell-anim-layer";
    
    switch (preset) {
        case "flame":  animLayer.innerHTML = genFlame(accent, speed, intensity); break;
        case "sakura": animLayer.innerHTML = genSakura(accent, speed, intensity); break;
        case "ice":    animLayer.innerHTML = genIce(accent, speed, intensity); break;
        case "cloud":  animLayer.innerHTML = genCloud(accent, speed, intensity); break;
        case "electric": animLayer.innerHTML = genElectric(accent, speed, intensity); break;
        case "neon":   animLayer.innerHTML = genNeon(accent, speed); break;
        case "dark":   animLayer.innerHTML = genDark(accent, speed, intensity); break;
        // 新 7 テーマ (heavy)
        case "butterfly": animLayer.innerHTML = genButterfly(accent, speed, intensity); break;
        case "volcano":   animLayer.innerHTML = genVolcano(accent, speed, intensity); break;
        case "aurora":    animLayer.innerHTML = genAurora(accent, speed, intensity); break;
        case "lightning": animLayer.innerHTML = genLightning(accent, speed, intensity); break;
        case "galaxy":    animLayer.innerHTML = genGalaxy(accent, speed, intensity); break;
        case "sumi":      animLayer.innerHTML = genSumi(accent, speed, intensity); break;
        case "prism":     animLayer.innerHTML = genPrism(accent, speed, intensity); break;
        // Motion テーマ群 (heavy)
        case "shinkansen": animLayer.innerHTML = genShinkansen(accent, speed, intensity); break;
        case "nightroad":  animLayer.innerHTML = genNightroad(accent, speed, intensity); break;
        case "tunnel":     animLayer.innerHTML = genTunnel(accent, speed, intensity); break;
        case "rain":       animLayer.innerHTML = genRain(accent, speed, intensity); break;
        case "subway":     animLayer.innerHTML = genSubway(accent, speed, intensity); break;
        case "starwarp":   animLayer.innerHTML = genStarwarp(accent, speed, intensity); break;
        case "highway":    animLayer.innerHTML = genHighway(accent, speed, intensity); break;
        case "maglev":     animLayer.innerHTML = genMaglev(accent, speed, intensity); break;
        case "tokyo":      animLayer.innerHTML = genTokyo(accent, speed, intensity); break;
        case "scanline":   animLayer.innerHTML = genScanline(accent, speed, intensity); break;
    }
    
    if (animLayer.innerHTML) {
        element.insertBefore(animLayer, element.firstChild);
        // 内部コンテンツのz-index確保 (paint-overlay は除外 — absolute のまま z-index: 50 を維持)
        Array.from(element.children).forEach(child => {
            if (child.classList.contains('cell-tpl-anim') || child.classList.contains('cell-anim-layer')) return;
            if (child.classList.contains('paint-overlay')) return;
            child.style.position = 'relative';
            child.style.zIndex = '2';
        });
    }
}

// ============================================
// 🔥 炎 — sample4.html準拠
// ============================================
function genFlame(ac, sp, it) {
    const d1 = (3/sp).toFixed(1), d2 = (2.5/sp).toFixed(1), d3 = (3.5/sp).toFixed(1), d4 = (2.8/sp).toFixed(1), d5 = (2/sp).toFixed(1);
    const sparkCount = Math.round(4 * it);
    let sparks = '';
    for (let i = 0; i < sparkCount; i++) {
        const l = 25 + Math.random() * 50, dur = (1.5 + Math.random() * 0.8) / sp;
        const delay = Math.random() * 3, sx = -15 + Math.random() * 30;
        sparks += `<div class="flame-spark" style="left:${l}%;bottom:40%;animation-duration:${dur.toFixed(1)}s;animation-delay:${delay.toFixed(1)}s;--sx:${sx.toFixed(0)}px;"></div>`;
    }
    return `
        <div class="flame-shape" style="position:absolute;inset:0;filter:url(#rayvis-goo) blur(0px);">
            <div class="flame-blob fb-main" style="position:absolute;width:65%;height:55%;bottom:5%;left:17%;border-radius:50% 50% 45% 45%;background:radial-gradient(ellipse at 50% 60%,${ac},${ac}cc,${ac}66);animation:fb-main-pulse ${d1}s ease-in-out infinite;"></div>
            <div class="flame-blob fb-tip1" style="position:absolute;width:30%;height:40%;bottom:45%;left:32%;border-radius:50% 50% 40% 40%;background:radial-gradient(ellipse at 50% 70%,${ac},${ac}bb,${ac}55);animation:fb-tip1 ${d2}s ease-in-out infinite;"></div>
            <div class="flame-blob fb-tip2" style="position:absolute;width:22%;height:30%;bottom:50%;left:20%;border-radius:50%;background:radial-gradient(ellipse at 50% 70%,${ac}ee,${ac}88);animation:fb-tip2 ${d3}s ease-in-out infinite;"></div>
            <div class="flame-blob fb-tip3" style="position:absolute;width:18%;height:25%;bottom:48%;right:18%;border-radius:50%;background:radial-gradient(ellipse at 50% 70%,${ac}dd,${ac}77);animation:fb-tip3 ${d4}s ease-in-out infinite 0.5s;"></div>
            <div class="flame-blob fb-core" style="position:absolute;width:40%;height:30%;bottom:12%;left:30%;border-radius:50%;background:radial-gradient(circle,rgba(255,255,200,0.6),rgba(255,200,50,0.3),transparent);animation:fb-core-glow ${d5}s ease-in-out infinite;"></div>
        </div>
        ${sparks}
    `;
}

// ============================================
// 🌸 桜 — sample4.html準拠
// ============================================
function genSakura(ac, sp, it) {
    const spinDur = (20/sp).toFixed(0);
    const petalCount = Math.round(6 * it);
    let falling = '';
    for (let i = 0; i < petalCount; i++) {
        const l = 10 + Math.random() * 80, dur = (4 + Math.random() * 4) / sp;
        const delay = Math.random() * 6, sz = 5 + Math.random() * 7;
        falling += `<div class="sakura-falling" style="left:${l}%;top:10%;width:${sz.toFixed(1)}px;height:${sz.toFixed(1)}px;animation-duration:${dur.toFixed(1)}s;animation-delay:${delay.toFixed(1)}s;"></div>`;
    }
    return `
        <div class="sakura-shape" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;">
            <div class="sakura-petal-bg" style="position:absolute;width:100%;height:100%;animation:sakura-spin ${spinDur}s linear infinite;">
                <div class="s-petal" style="position:absolute;width:80px;height:95px;background:radial-gradient(ellipse at 50% 30%,${ac}80,${ac}33,transparent 70%);border-radius:50% 50% 50% 50%/60% 60% 40% 40%;top:50%;left:50%;transform-origin:50% 100%;transform:translate(-50%,-100%) rotate(0deg);filter:blur(0.5px);"></div>
                <div class="s-petal" style="position:absolute;width:80px;height:95px;background:radial-gradient(ellipse at 50% 30%,${ac}80,${ac}33,transparent 70%);border-radius:50% 50% 50% 50%/60% 60% 40% 40%;top:50%;left:50%;transform-origin:50% 100%;transform:translate(-50%,-100%) rotate(72deg);filter:blur(0.5px);"></div>
                <div class="s-petal" style="position:absolute;width:80px;height:95px;background:radial-gradient(ellipse at 50% 30%,${ac}80,${ac}33,transparent 70%);border-radius:50% 50% 50% 50%/60% 60% 40% 40%;top:50%;left:50%;transform-origin:50% 100%;transform:translate(-50%,-100%) rotate(144deg);filter:blur(0.5px);"></div>
                <div class="s-petal" style="position:absolute;width:80px;height:95px;background:radial-gradient(ellipse at 50% 30%,${ac}80,${ac}33,transparent 70%);border-radius:50% 50% 50% 50%/60% 60% 40% 40%;top:50%;left:50%;transform-origin:50% 100%;transform:translate(-50%,-100%) rotate(216deg);filter:blur(0.5px);"></div>
                <div class="s-petal" style="position:absolute;width:80px;height:95px;background:radial-gradient(ellipse at 50% 30%,${ac}80,${ac}33,transparent 70%);border-radius:50% 50% 50% 50%/60% 60% 40% 40%;top:50%;left:50%;transform-origin:50% 100%;transform:translate(-50%,-100%) rotate(288deg);filter:blur(0.5px);"></div>
            </div>
            <div class="sakura-center" style="position:absolute;width:150px;height:90px;background:radial-gradient(ellipse,rgba(30,15,25,0.95) 50%,rgba(30,15,25,0.7) 80%,transparent 100%);border-radius:50%;top:50%;left:50%;transform:translate(-50%,-50%);z-index:5;box-shadow:0 0 30px ${ac}15;"></div>
        </div>
        ${falling}
    `;
}

// ============================================
// ❄ 氷 — 3D回転キューブ sample4.html準拠
// ============================================
function genIce(ac, sp, it) {
    const rotDur = (12/sp).toFixed(0);
    const sparkleCount = Math.round(4 * it);
    let sparkles = '';
    for (let i = 0; i < sparkleCount; i++) {
        const x = 15 + Math.random() * 70, y = 15 + Math.random() * 70;
        const delay = (Math.random() * 2).toFixed(1);
        sparkles += `<div class="ice-sparkle2" style="position:absolute;z-index:15;left:${x}%;top:${y}%;width:3px;height:3px;background:#fff;border-radius:50%;box-shadow:0 0 6px ${ac};animation:ice-twinkle2 2.5s ease-in-out infinite;animation-delay:${delay}s;"></div>`;
    }
    return `
        <div class="ice-cube-wrapper" style="position:absolute;top:50%;left:50%;transform-style:preserve-3d;animation:ice-rotate ${rotDur}s linear infinite;width:100%;height:80px;transform:translate(-50%,-50%) rotateX(-15deg) rotateY(0deg);">
            <div class="ice-face ice-front" style="position:absolute;width:100%;height:80px;transform:translateZ(20px);border:1px solid ${ac}40;background:linear-gradient(135deg,rgba(10,30,50,0.85),rgba(20,50,80,0.75));box-shadow:inset 0 0 20px ${ac}0d;">
                <div style="position:absolute;top:5px;left:10px;width:60%;height:30%;background:linear-gradient(135deg,rgba(255,255,255,0.08),transparent);border-radius:50%;"></div>
            </div>
            <div class="ice-face ice-back" style="position:absolute;width:100%;height:80px;transform:translateZ(-20px) rotateY(180deg);border:1px solid ${ac}40;background:linear-gradient(135deg,rgba(10,30,50,0.85),rgba(20,50,80,0.75));"></div>
            <div class="ice-face ice-left" style="position:absolute;width:40px;height:80px;left:-20px;transform:rotateY(-90deg);border:1px solid ${ac}40;background:linear-gradient(135deg,rgba(10,30,50,0.9),rgba(15,40,70,0.8));"></div>
            <div class="ice-face ice-right" style="position:absolute;width:40px;height:80px;right:-20px;transform:rotateY(90deg) translateZ(20px);border:1px solid ${ac}40;background:linear-gradient(135deg,rgba(15,40,70,0.8),rgba(10,30,50,0.9));"></div>
            <div class="ice-face ice-top" style="position:absolute;width:100%;height:40px;top:-20px;transform:rotateX(90deg);border:1px solid ${ac}4d;background:linear-gradient(180deg,rgba(30,70,110,0.6),rgba(20,50,80,0.7));"></div>
            <div class="ice-face ice-bottom" style="position:absolute;width:100%;height:40px;bottom:-20px;transform:rotateX(-90deg);background:rgba(5,15,30,0.9);"></div>
        </div>
        ${sparkles}
    `;
}

// ============================================
// ☁ 雲 — gooフィルタblob sample4.html準拠
// ============================================
function genCloud(ac, sp, it) {
    const d1 = (7/sp).toFixed(1), d2 = (6/sp).toFixed(1), d3 = (8/sp).toFixed(1), d4 = (5/sp).toFixed(1), d5 = (9/sp).toFixed(1);
    const floatDur = (4/sp).toFixed(1);
    return `
        <div class="cloud-blobs" style="position:absolute;inset:0;filter:url(#rayvis-goo);animation:cloud-float2 ${floatDur}s ease-in-out infinite;">
            <div class="cloud-b cb1" style="position:absolute;width:60%;height:56%;top:30%;left:22%;border-radius:50%;background:radial-gradient(circle at 40% 35%,#1e3a5c,#0d1f38);box-shadow:0 0 20px ${ac}14;border:1px solid ${ac}26;animation:cb-morph1 ${d1}s ease-in-out infinite;"></div>
            <div class="cloud-b cb2" style="position:absolute;width:36%;height:44%;top:18%;left:8%;border-radius:50%;background:radial-gradient(circle at 40% 35%,#1e3a5c,#0d1f38);box-shadow:0 0 20px ${ac}14;border:1px solid ${ac}26;animation:cb-morph2 ${d2}s ease-in-out infinite;"></div>
            <div class="cloud-b cb3" style="position:absolute;width:36%;height:44%;top:20%;right:8%;border-radius:50%;background:radial-gradient(circle at 40% 35%,#1e3a5c,#0d1f38);box-shadow:0 0 20px ${ac}14;border:1px solid ${ac}26;animation:cb-morph3 ${d3}s ease-in-out infinite;"></div>
            <div class="cloud-b cb4" style="position:absolute;width:25%;height:31%;top:8%;left:38%;border-radius:50%;background:radial-gradient(circle at 40% 35%,#1e3a5c,#0d1f38);box-shadow:0 0 20px ${ac}14;border:1px solid ${ac}26;animation:cb-morph4 ${d4}s ease-in-out infinite;"></div>
            <div class="cloud-b cb5" style="position:absolute;width:29%;height:31%;bottom:15%;left:30%;border-radius:50%;background:radial-gradient(circle at 40% 35%,#1e3a5c,#0d1f38);box-shadow:0 0 20px ${ac}14;border:1px solid ${ac}26;animation:cb-morph2 ${d5}s ease-in-out infinite;"></div>
        </div>
    `;
}

// ============================================
// ⚡ 電撃 — SVGジグザグ枠 sample4.html準拠
// ============================================
function genElectric(ac, sp, it) {
    const boltCount = Math.round(2 * it);
    let bolts = '';
    for (let i = 0; i < boltCount; i++) {
        const x = 5 + Math.random() * 70, y = Math.random() * 30;
        const delay = (Math.random() * 4).toFixed(1);
        const side = i % 2 === 0 ? `left:${x}%;top:${y}%;` : `right:${x * 0.4}%;bottom:${y}%;`;
        bolts += `<div class="elec-bolt" style="position:absolute;z-index:5;${side}animation:bolt-flash 4s linear infinite;animation-delay:${delay}s;opacity:0;">
            <svg width="30" height="40"><polyline points="15,0 5,18 18,16 8,40" stroke="${ac}" stroke-width="2" fill="none" style="filter:drop-shadow(0 0 4px ${ac}cc);"/></svg>
        </div>`;
    }
    return `
        <div class="elec-shape" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;">
            <svg class="elec-svg" viewBox="0 0 250 120" style="width:100%;height:100%;filter:drop-shadow(0 0 6px ${ac}4d);position:absolute;">
                <polygon points="12,3 40,0 65,5 90,0 115,4 140,0 168,3 195,0 225,5 240,2 248,20 245,40 250,58 247,78 250,98 245,110 235,118 210,115 185,120 160,116 135,120 108,117 80,120 55,115 30,118 8,120 2,100 5,80 0,60 3,40 0,20"
                    style="fill:rgba(10,10,26,0.95);stroke:${ac}99;stroke-width:1.5;animation:elec-border-flash 0.15s infinite;"/>
            </svg>
        </div>
        ${bolts}
    `;
}

// ============================================
// 🌈 ネオン — 六角形 sample4.html準拠
// ============================================
function genNeon(ac, sp) {
    const dur = (3/sp).toFixed(1);
    return `
        <div class="neon-hex-border" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:calc(100% + 4px);height:calc(100% + 4px);clip-path:polygon(8% 0%,92% 0%,100% 50%,92% 100%,8% 100%,0% 50%);background:conic-gradient(from var(--neon-a,0deg),#ff0080,#ff8c00,#ffff00,#00ff88,#00bfff,#8b5cf6,#ff0080);animation:neon-bg-rotate ${dur}s linear infinite;z-index:0;"></div>
        <div class="neon-hex" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:100%;height:100%;clip-path:polygon(8% 0%,92% 0%,100% 50%,92% 100%,8% 100%,0% 50%);background:#0a0a0f;z-index:1;"></div>
    `;
}

// ============================================
// 💀 ダーク — gooフィルタ影 sample4.html準拠
// ============================================
function genDark(ac, sp, it) {
    const d1 = (6/sp).toFixed(1), d2 = (8/sp).toFixed(1), d3 = (7/sp).toFixed(1), d4 = (5/sp).toFixed(1);
    return `
        <div class="dark-mass" style="position:absolute;inset:0;filter:url(#rayvis-goo);">
            <div class="dark-blob db1" style="position:absolute;width:60%;height:62%;top:20%;left:20%;border-radius:50%;background:radial-gradient(circle at 40% 40%,#1a0a0a,#0a0505);box-shadow:0 0 30px rgba(0,0,0,0.8);border:1px solid ${ac}33;animation:db-morph1 ${d1}s ease-in-out infinite;"></div>
            <div class="dark-blob db2" style="position:absolute;width:29%;height:38%;top:10%;left:5%;border-radius:50%;background:radial-gradient(circle at 40% 40%,#1a0a0a,#0a0505);box-shadow:0 0 30px rgba(0,0,0,0.8);border:1px solid ${ac}33;animation:db-morph2 ${d2}s ease-in-out infinite;"></div>
            <div class="dark-blob db3" style="position:absolute;width:32%;height:41%;top:15%;right:5%;border-radius:50%;background:radial-gradient(circle at 40% 40%,#1a0a0a,#0a0505);box-shadow:0 0 30px rgba(0,0,0,0.8);border:1px solid ${ac}33;animation:db-morph3 ${d3}s ease-in-out infinite;"></div>
            <div class="dark-blob db4" style="position:absolute;width:21%;height:31%;bottom:10%;left:35%;border-radius:50%;background:radial-gradient(circle at 40% 40%,#1a0a0a,#0a0505);box-shadow:0 0 30px rgba(0,0,0,0.8);border:1px solid ${ac}33;animation:db-morph2 ${d4}s ease-in-out infinite 1s;"></div>
        </div>
        <div class="dark-eye" style="position:absolute;z-index:5;left:42%;top:38%;width:8px;height:4px;border-radius:50%;background:radial-gradient(circle,#ff1111,#880000,transparent);box-shadow:0 0 12px rgba(255,0,0,0.4);animation:dark-eye-blink 5s ease-in-out infinite;"></div>
        <div class="dark-eye" style="position:absolute;z-index:5;left:52%;top:38%;width:8px;height:4px;border-radius:50%;background:radial-gradient(circle,#ff1111,#880000,transparent);box-shadow:0 0 12px rgba(255,0,0,0.4);animation:dark-eye-blink 5s ease-in-out infinite 0.1s;"></div>
    `;
}

// ============================================
// 🦋 蝶舞 — Butterfly (heavy)
// ============================================
function genButterfly(ac, sp, it) {
    const count = Math.max(3, Math.round(6 * it));
    let bs = '';
    for (let i = 0; i < count; i++) {
        const top = (i * 17) % 90, left = (i * 23 + 5) % 90;
        const dur = (5 + (i % 3) * 1.5) / sp;
        const delay = -(i * 0.8);
        bs += `
        <div class="rv-bf" style="position:absolute;top:${top}%;left:${left}%;width:24px;height:18px;animation:rv-bf-fly ${dur.toFixed(1)}s ease-in-out infinite;animation-delay:${delay}s;">
            <svg viewBox="0 0 32 24" style="width:100%;height:100%;animation:rv-bf-flap .26s ease-in-out infinite;">
                <path d="M16 12 C 6 0, 0 4, 4 12 C 0 20, 6 24, 16 12 Z" fill="${ac}" opacity=".82"/>
                <path d="M16 12 C 26 0, 32 4, 28 12 C 32 20, 26 24, 16 12 Z" fill="${ac}" opacity=".82"/>
                <line x1="16" y1="3" x2="16" y2="21" stroke="#1a0030" stroke-width="1"/>
            </svg>
        </div>`;
    }
    return `
        <div class="rv-bf-glow" style="position:absolute;inset:-20%;pointer-events:none;background:radial-gradient(40% 30% at 20% 30%, ${ac}30, transparent 70%),radial-gradient(40% 30% at 80% 70%, ${ac}30, transparent 70%);filter:blur(8px);"></div>
        ${bs}
    `;
}

// ============================================
// 🌋 火山 — Volcano (heavy: 溶岩+地割れ+マグマ湖+火の粉)
// ============================================
function genVolcano(ac, sp, it) {
    const emberCount = Math.max(8, Math.round(14 * it));
    let embers = '';
    for (let i = 0; i < emberCount; i++) {
        const left = (i * 7 + 3) % 100;
        const dx = (i % 2 ? 1 : -1) * (10 + (i % 4) * 6);
        const delay = -(i * 0.3);
        const dur = (3 + (i % 3) * 0.6) / sp;
        embers += `<i class="rv-vc-ember" style="position:absolute;bottom:-10px;left:${left}%;width:5px;height:5px;border-radius:50%;background:radial-gradient(circle,#fff7c0,${ac} 40%,#ff3a00 70%,transparent);filter:blur(.5px);animation:rv-vc-rise ${dur.toFixed(1)}s linear infinite;animation-delay:${delay.toFixed(1)}s;--rv-dx:${dx}px;"></i>`;
    }
    return `
        <div class="rv-vc-cracks" style="position:absolute;inset:0;mix-blend-mode:screen;opacity:.5;pointer-events:none;background:
            linear-gradient(95deg, transparent 48%, #ff3a00 49%, #ffd54f 50%, transparent 51%) 0 30%/100% 2px no-repeat,
            linear-gradient(110deg, transparent 30%, #ff6a00 31%, #ffd54f 32%, transparent 33%) 0 70%/100% 1px no-repeat;
            animation:rv-vc-crack 2s ease-in-out infinite alternate;"></div>
        <div class="rv-vc-lake" style="position:absolute;left:-10%;right:-10%;bottom:-14px;height:22px;pointer-events:none;
            background:radial-gradient(60% 100% at 50% 100%, #ffec70, ${ac} 35%, #c0240a 70%, transparent);
            filter:blur(3px);animation:rv-vc-lake 2.4s ease-in-out infinite alternate;"></div>
        <div class="rv-vc-glow" style="position:absolute;inset:-25% -15% -10% -15%;pointer-events:none;
            background:radial-gradient(60% 50% at 50% 110%, ${ac}b3, transparent 60%);
            filter:blur(4px);"></div>
        <div class="rv-vc-embers" style="position:absolute;inset:-30px;overflow:hidden;pointer-events:none;">${embers}</div>
    `;
}

// ============================================
// 🌌 オーロラ — Aurora (heavy: 3バンド+ベール)
// ============================================
function genAurora(ac, sp, it) {
    const d1 = (8/sp).toFixed(1), d2 = (10/sp).toFixed(1), d3 = (9/sp).toFixed(1);
    return `
        <div class="rv-au-glow" style="position:absolute;inset:-30% -10%;pointer-events:none;mix-blend-mode:screen;
            background:
              radial-gradient(60% 40% at 30% 30%, rgba(122,249,255,.35), transparent 60%),
              radial-gradient(60% 40% at 70% 70%, rgba(255,138,212,.35), transparent 60%),
              radial-gradient(60% 40% at 50% 50%, rgba(167,139,255,.3), transparent 60%);
            filter:blur(18px);animation:rv-au-drift ${d1}s ease-in-out infinite alternate;"></div>
        <div class="rv-au-band" style="position:absolute;top:8%;left:-10%;right:-10%;height:60px;border-radius:50%;
            background:linear-gradient(90deg, transparent, #7af9ff, transparent);
            filter:blur(18px);mix-blend-mode:screen;opacity:.7;animation:rv-au-band ${d2}s ease-in-out infinite alternate;"></div>
        <div class="rv-au-band" style="position:absolute;top:42%;left:-10%;right:-10%;height:60px;border-radius:50%;
            background:linear-gradient(90deg, transparent, #a78bff, #ff8ad4, transparent);
            filter:blur(18px);mix-blend-mode:screen;opacity:.7;animation:rv-au-band ${d3}s ease-in-out infinite alternate -2s;"></div>
        <div class="rv-au-band" style="position:absolute;top:72%;left:-10%;right:-10%;height:60px;border-radius:50%;
            background:linear-gradient(90deg, transparent, #ffd66b, transparent);
            filter:blur(18px);mix-blend-mode:screen;opacity:.7;animation:rv-au-band ${d2}s ease-in-out infinite alternate -4s;"></div>
    `;
}

// ============================================
// ⚡ 稲妻 — Lightning (heavy: ストロボ+多本のボルト)
// ============================================
function genLightning(ac, sp, it) {
    const boltCount = Math.max(2, Math.round(3 * it));
    let bolts = '';
    for (let i = 0; i < boltCount; i++) {
        const x = 5 + (i * 27) % 70;
        const delay = -(i * 0.8);
        const flip = i % 2 === 0 ? '' : 'transform:scaleX(-1);';
        bolts += `
        <svg class="rv-lt-bolt" viewBox="0 0 30 60" style="position:absolute;top:5%;left:${x}%;width:24px;height:48px;${flip}filter:drop-shadow(0 0 6px ${ac}) drop-shadow(0 0 14px #fff);opacity:0;animation:rv-lt-bolt 2s steps(1) infinite;animation-delay:${delay}s;">
            <path d="M15 0 L8 28 L18 26 L6 60" stroke="${ac}" stroke-width="2" fill="none"/>
        </svg>`;
    }
    return `
        <div class="rv-lt-glow" style="position:absolute;inset:-20%;pointer-events:none;
            background:radial-gradient(40% 30% at 50% 50%, ${ac}55, transparent 70%);"></div>
        <div class="rv-lt-strobe" style="position:absolute;inset:0;pointer-events:none;
            animation:rv-lt-strobe ${(2.4/sp).toFixed(1)}s steps(1) infinite;"></div>
        ${bolts}
    `;
}

// ============================================
// 🌠 銀河 — Galaxy (heavy: 星+星雲+流れ星)
// ============================================
function genGalaxy(ac, sp, it) {
    const starCount = Math.max(12, Math.round(22 * it));
    let stars = '';
    for (let i = 0; i < starCount; i++) {
        const top = (i * 13) % 100;
        const left = (i * 19 + 7) % 100;
        const dly = -(i * 0.18);
        const sz = 1 + (i % 3);
        stars += `<i style="position:absolute;top:${top}%;left:${left}%;width:${sz}px;height:${sz}px;background:#fff;border-radius:50%;box-shadow:0 0 6px #fff;animation:rv-gx-twinkle 2s ease-in-out infinite;animation-delay:${dly.toFixed(1)}s;"></i>`;
    }
    return `
        <div class="rv-gx-nebula" style="position:absolute;inset:-20%;pointer-events:none;
            background:
              radial-gradient(60% 50% at 30% 50%, rgba(106,47,255,.45), transparent 70%),
              radial-gradient(50% 40% at 70% 50%, ${ac}55, transparent 70%);
            filter:blur(16px);"></div>
        <div class="rv-gx-stars" style="position:absolute;inset:-10px;pointer-events:none;">${stars}</div>
        <span class="rv-gx-shoot" style="position:absolute;top:25%;left:-15%;width:70px;height:1.5px;
            background:linear-gradient(90deg, transparent, #fff, #ffd76b, transparent);
            filter:drop-shadow(0 0 4px #fff);opacity:0;animation:rv-gx-shoot 5s linear infinite;"></span>
        <span class="rv-gx-shoot" style="position:absolute;top:65%;left:-15%;width:70px;height:1.5px;
            background:linear-gradient(90deg, transparent, #fff, ${ac}, transparent);
            filter:drop-shadow(0 0 4px #fff);opacity:0;animation:rv-gx-shoot 6s linear infinite -3s;"></span>
    `;
}

// ============================================
// 🖋 水墨 — Sumi (heavy: 墨だまり+朱印+墨流し)
// ============================================
function genSumi(ac, sp, it) {
    return `
        <div class="rv-sm-ink" style="position:absolute;inset:-10%;pointer-events:none;
            background:
              radial-gradient(8% 6% at 22% 18%, rgba(0,0,0,.85), transparent 60%),
              radial-gradient(12% 10% at 78% 82%, rgba(0,0,0,.85), transparent 60%),
              radial-gradient(6% 5% at 50% 90%, rgba(0,0,0,.75), transparent 60%);
            filter:blur(1px);animation:rv-sm-ink ${(6/sp).toFixed(1)}s ease-in-out infinite alternate;"></div>
        <div class="rv-sm-wash" style="position:absolute;inset:-10%;pointer-events:none;
            background:radial-gradient(40% 30% at 30% 40%, rgba(0,0,0,.7), transparent 70%),
                        radial-gradient(50% 40% at 70% 60%, rgba(0,0,0,.6), transparent 70%);
            filter:blur(3px);"></div>
        <div class="rv-sm-seal" style="position:absolute;top:50%;right:-14px;transform:translateY(-50%) rotate(8deg);
            width:32px;height:32px;border-radius:4px;background:${ac};color:#fff;
            font-family:serif;font-size:9px;font-weight:900;
            display:flex;align-items:center;justify-content:center;text-align:center;line-height:1;
            box-shadow:0 0 0 1.5px #fff inset, 0 0 14px ${ac}b3;z-index:4;letter-spacing:.05em;
            animation:rv-sm-seal 3s ease-in-out infinite alternate;">優勝<br/>戦</div>
    `;
}

// ============================================
// 💎 プリズム — Prism (heavy: 虹コニック+スキャン+光線)
// ============================================
function genPrism(ac, sp, it) {
    return `
        <div class="rv-pr-conic" style="position:absolute;inset:-20%;pointer-events:none;
            background:conic-gradient(from 0deg at 50% 50%,
              rgba(255,90,242,.2), rgba(122,240,255,.2), rgba(255,214,107,.2),
              rgba(164,255,90,.2), rgba(255,90,242,.2));
            filter:blur(16px);animation:rv-pr-spin ${(12/sp).toFixed(0)}s linear infinite;"></div>
        <div class="rv-pr-rays" style="position:absolute;inset:-40%;pointer-events:none;mix-blend-mode:screen;
            background:conic-gradient(from 0deg at 50% 50%,
              transparent 0deg, rgba(255,90,242,.32) 12deg, transparent 24deg,
              transparent 70deg, rgba(122,240,255,.32) 82deg, transparent 94deg,
              transparent 140deg, rgba(255,214,107,.32) 152deg, transparent 164deg,
              transparent 210deg, rgba(164,255,90,.32) 222deg, transparent 234deg,
              transparent 280deg, rgba(255,90,242,.32) 292deg, transparent 304deg);
            filter:blur(8px);animation:rv-pr-spin ${(18/sp).toFixed(0)}s linear infinite reverse;"></div>
        <div class="rv-pr-scan" style="position:absolute;inset:0;pointer-events:none;mix-blend-mode:overlay;
            background:repeating-linear-gradient(0deg, rgba(255,255,255,.06) 0 1px, transparent 1px 4px);"></div>
    `;
}

// ============================================
// 🚄 Motion: Shinkansen — 超高速ライン + ソニックブーム
// ============================================
function genShinkansen(ac, sp, it) {
    const n = Math.max(4, Math.round(6 * it));
    let rails = '';
    for (let i = 0; i < n; i++) {
        const top = (i * 16 + 8) % 100;
        const dur = ((0.6 + (i % 3) * 0.25) / sp).toFixed(2);
        const delay = (-i * 0.18).toFixed(2);
        const thin = i % 2 === 0;
        rails += `<i style="position:absolute;left:100%;top:${top}%;height:${thin?1:2}px;width:140%;opacity:${thin?.7:1};
            background:linear-gradient(90deg, transparent, #fff 40%, ${ac} 60%, transparent);
            filter:drop-shadow(0 0 6px ${ac}) drop-shadow(0 0 12px ${ac});
            animation:rv-shink-pass ${dur}s linear infinite;animation-delay:${delay}s;"></i>`;
    }
    return `
        <div style="position:absolute;inset:-30% -50%;z-index:-1;pointer-events:none;background:radial-gradient(40% 80% at 50% 50%, ${ac}59, transparent 70%);filter:blur(20px);"></div>
        <div style="position:absolute;inset:-10px 0;overflow:hidden;z-index:0;pointer-events:none;">${rails}</div>
        <div style="position:absolute;inset:0;z-index:1;pointer-events:none;mix-blend-mode:screen;
            background:linear-gradient(90deg, transparent 0%, rgba(255,255,255,.55) 48%, transparent 52%);
            background-size:300% 100%;background-position:120% 0;animation:rv-shink-boom ${(4/sp).toFixed(1)}s ease-in infinite;"></div>
    `;
}

// ============================================
// 🌃 Motion: Night Road — テール/ヘッドライトの光跡
// ============================================
function genNightroad(ac, sp, it) {
    const n = Math.max(6, Math.round(10 * it));
    let lanes = '';
    for (let i = 0; i < n; i++) {
        const top = (8 + i * 9) % 100;
        const w = 60 + (i * 17) % 120;
        const dur = ((1.6 + (i % 4) * 0.35) / sp).toFixed(2);
        const delay = (-(i * 0.31) % 2).toFixed(2);
        const tail = i % 2 === 0;
        const grad = tail
            ? 'linear-gradient(90deg,transparent,#ff3a3a,#ff8a00,transparent)'
            : 'linear-gradient(90deg,transparent,#fff,#ffd76b,transparent)';
        const dir = tail ? '' : 'animation-direction:reverse;';
        lanes += `<i style="position:absolute;top:${top}%;height:3px;width:${w}px;border-radius:2px;background:${grad};
            filter:drop-shadow(0 0 6px ${tail?'#ff3a3a':'#fff'});animation:rv-lane ${dur}s linear infinite;animation-delay:${delay}s;${dir}"></i>`;
    }
    return `
        <div style="position:absolute;inset:0;z-index:-1;pointer-events:none;background:linear-gradient(180deg, transparent 0%, rgba(60,0,30,.35) 70%, rgba(80,40,0,.5) 100%);"></div>
        <div style="position:absolute;inset:0;overflow:hidden;z-index:0;pointer-events:none;">${lanes}</div>
        <div style="position:absolute;inset:0;z-index:1;pointer-events:none;mix-blend-mode:screen;background:radial-gradient(60% 50% at 50% 100%, ${ac}40, transparent 70%);"></div>
    `;
}

// ============================================
// 🌀 Motion: Tunnel — 加速リング
// ============================================
function genTunnel(ac, sp, it) {
    const n = Math.max(4, Math.round(6 * it));
    let rings = '';
    for (let i = 0; i < n; i++) {
        const delay = (-i * (2.2 / n)).toFixed(2);
        rings += `<i style="position:absolute;left:50%;top:50%;width:60px;height:60px;border:2px solid ${ac};border-radius:50%;
            transform:translate(-50%,-50%) scale(.05);box-shadow:0 0 18px ${ac}, inset 0 0 18px ${ac};opacity:0;
            animation:rv-tunnel-zoom ${(2.2/sp).toFixed(2)}s linear infinite;animation-delay:${delay}s;"></i>`;
    }
    return `
        <div style="position:absolute;inset:-50%;z-index:-1;pointer-events:none;background:radial-gradient(circle at 50% 50%, ${ac}66 0%, rgba(20,0,60,.6) 40%, transparent 70%);filter:blur(10px);"></div>
        <div style="position:absolute;inset:0;z-index:0;pointer-events:none;display:flex;align-items:center;justify-content:center;">${rings}</div>
    `;
}

// ============================================
// 🌧 Motion: Rain — 雨 + 街灯のにじみ
// ============================================
function genRain(ac, sp, it) {
    const n = Math.max(20, Math.round(40 * it));
    let drops = '';
    for (let i = 0; i < n; i++) {
        const left = (i * 13 + 5) % 110 - 5;
        const dur = ((0.4 + (i % 5) * 0.12) / sp).toFixed(2);
        const delay = (-(i * 0.11) % 2).toFixed(2);
        drops += `<i style="position:absolute;top:-20%;left:${left}%;width:1px;height:18px;opacity:.7;
            background:linear-gradient(180deg, transparent, rgba(220,235,255,.9));
            animation:rv-rain-fall ${dur}s linear infinite;animation-delay:${delay}s;"></i>`;
    }
    return `
        <div style="position:absolute;inset:-30% -10%;z-index:-1;pointer-events:none;filter:blur(18px);background:
            radial-gradient(20% 30% at 30% 40%, rgba(255,180,80,.5), transparent 60%),
            radial-gradient(20% 30% at 70% 60%, rgba(255,80,160,.45), transparent 60%),
            radial-gradient(20% 30% at 50% 80%, ${ac}66, transparent 60%);"></div>
        <div style="position:absolute;inset:0;overflow:hidden;z-index:0;pointer-events:none;">${drops}</div>
    `;
}

// ============================================
// 🚇 Motion: Subway — 窓の灯りが流れる
// ============================================
function genSubway(ac, sp, it) {
    const n = Math.max(8, Math.round(14 * it));
    let wins = '';
    for (let i = 0; i < n; i++) {
        const dur = (0.9 / sp).toFixed(2);
        const delay = (-i * 0.08).toFixed(2);
        wins += `<i style="position:absolute;top:0;height:100%;width:36px;
            background:linear-gradient(90deg, rgba(255,220,140,0) 0%, rgba(255,220,140,.95) 20%, rgba(255,220,140,.95) 80%, rgba(255,220,140,0) 100%);
            filter:blur(.5px) drop-shadow(0 0 8px ${ac});animation:rv-subway-pass ${dur}s linear infinite;animation-delay:${delay}s;"></i>`;
    }
    return `
        <div style="position:absolute;inset:0;z-index:-1;pointer-events:none;background:linear-gradient(180deg, rgba(0,0,0,.3) 0%, rgba(40,20,0,.5) 100%);"></div>
        <div style="position:absolute;left:0;right:0;top:50%;height:24px;transform:translateY(-50%);z-index:0;pointer-events:none;overflow:hidden;">${wins}</div>
    `;
}

// ============================================
// ✦ Motion: Star Warp — 放射状の星屑
// ============================================
function genStarwarp(ac, sp, it) {
    const n = Math.max(16, Math.round(24 * it));
    let streaks = '';
    for (let i = 0; i < n; i++) {
        const r = (i * (360 / n)).toFixed(0);
        const delay = (-(i * 0.09) % 2).toFixed(2);
        const dur = ((1.2 + (i % 3) * 0.3) / sp).toFixed(2);
        streaks += `<i style="position:absolute;left:50%;top:50%;width:2px;height:60px;
            background:linear-gradient(180deg, transparent, #fff);transform-origin:50% 0;opacity:0;
            animation:rv-warp ${dur}s linear infinite;animation-delay:${delay}s;--rv-r:${r}deg;"></i>`;
    }
    return `
        <div style="position:absolute;inset:-50%;z-index:-1;pointer-events:none;background:radial-gradient(circle at 50% 50%, ${ac}73 0%, transparent 60%);"></div>
        <div style="position:absolute;inset:-50%;z-index:0;pointer-events:none;display:flex;align-items:center;justify-content:center;">${streaks}</div>
    `;
}

// ============================================
// 🛣 Motion: Highway — 上下の白破線が流れる
// ============================================
function genHighway(ac, sp, it) {
    const dur = (0.9 / sp).toFixed(2);
    return `
        <div style="position:absolute;inset:-20%;z-index:-1;pointer-events:none;background:radial-gradient(60% 40% at 50% 50%, ${ac}40, transparent 70%);"></div>
        <div style="position:absolute;inset:0;z-index:0;pointer-events:none;overflow:hidden;">
            <div style="position:absolute;left:0;right:0;top:8px;height:2px;
                background:repeating-linear-gradient(90deg, ${ac} 0 36px, transparent 36px 80px);
                filter:drop-shadow(0 0 6px ${ac});animation:rv-stripe-flow ${dur}s linear infinite;"></div>
            <div style="position:absolute;left:0;right:0;bottom:8px;height:2px;
                background:repeating-linear-gradient(90deg, ${ac} 0 36px, transparent 36px 80px);
                filter:drop-shadow(0 0 6px ${ac});animation:rv-stripe-flow ${dur}s linear infinite reverse;"></div>
        </div>
    `;
}

// ============================================
// 🚝 Motion: Maglev — 水平磁気ライン + 浮上グロー
// ============================================
function genMaglev(ac, sp, it) {
    const n = Math.max(5, Math.round(7 * it));
    let fields = '';
    for (let i = 0; i < n; i++) {
        const top = (10 + i * 13) % 100;
        const delay = (-i * 0.25).toFixed(2);
        const dur = ((1.8 + (i % 2) * 0.4) / sp).toFixed(2);
        fields += `<i style="position:absolute;left:0;right:0;top:${top}%;height:1px;
            background:linear-gradient(90deg, transparent, ${ac} 30%, #fff 50%, ${ac} 70%, transparent);
            filter:drop-shadow(0 0 6px ${ac});animation:rv-maglev-flow ${dur}s linear infinite;animation-delay:${delay}s;"></i>`;
    }
    return `
        <div style="position:absolute;inset:-20%;z-index:-1;pointer-events:none;background:linear-gradient(180deg, rgba(0,40,80,.5), rgba(0,0,30,.3));filter:blur(4px);"></div>
        <div style="position:absolute;inset:0;z-index:0;pointer-events:none;overflow:hidden;">${fields}</div>
        <div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:80%;height:60%;z-index:0;pointer-events:none;
            background:radial-gradient(ellipse at center, ${ac}59, transparent 70%);filter:blur(8px);animation:rv-maglev-hover 3s ease-in-out infinite alternate;"></div>
    `;
}

// ============================================
// 🌆 Motion: Tokyo Night — ネオン看板が下から上へ
// ============================================
function genTokyo(ac, sp, it) {
    const words = ['酒','麺','カラオケ','東京','BAR','SALE','24H','寿司','ホテル','喫茶','焼肉','OPEN'];
    const colors = ['#ff2a8a','#00d2ff','#ffd24a','#a4ff5a','#ff6a00','#c2a2ff'];
    const n = Math.max(8, Math.round(14 * it));
    let signs = '';
    for (let i = 0; i < n; i++) {
        const left = (i * 37 + 5) % 100;
        const color = colors[i % colors.length];
        const word = words[i % words.length];
        const dur = ((3 + (i % 3) * 1) / sp).toFixed(2);
        const delay = (-(i * 0.4) % 3).toFixed(2);
        const size = 12 + (i % 4) * 2;
        signs += `<i style="position:absolute;left:${left}%;color:${color};font-size:${size}px;font-weight:bold;white-space:nowrap;
            font-family:'DotGothic16',monospace;text-shadow:0 0 6px currentColor,0 0 12px currentColor;opacity:.85;
            animation:rv-sign-rise ${dur}s linear infinite;animation-delay:${delay}s;">${word}</i>`;
    }
    return `
        <div style="position:absolute;inset:-30% -20%;z-index:-1;pointer-events:none;filter:blur(22px);background:
            radial-gradient(20% 30% at 20% 30%, rgba(255,42,138,.55), transparent 60%),
            radial-gradient(20% 30% at 80% 70%, rgba(0,210,255,.55), transparent 60%),
            radial-gradient(20% 30% at 50% 50%, rgba(255,220,80,.4), transparent 60%);"></div>
        <div style="position:absolute;inset:-20px 0;z-index:0;pointer-events:none;overflow:hidden;">${signs}</div>
    `;
}

// ============================================
// 📺 Motion: Scanline — CRT水平スキャン
// ============================================
function genScanline(ac, sp, it) {
    return `
        <div style="position:absolute;inset:0;z-index:-1;pointer-events:none;background:radial-gradient(60% 50% at 50% 50%, ${ac}59, transparent 70%);"></div>
        <div style="position:absolute;inset:0;z-index:0;pointer-events:none;mix-blend-mode:screen;
            background:repeating-linear-gradient(0deg, ${ac}2e 0 1px, transparent 1px 4px);"></div>
        <div style="position:absolute;left:0;right:0;height:18px;z-index:1;pointer-events:none;
            background:linear-gradient(180deg, transparent, ${ac}8c, transparent);filter:drop-shadow(0 0 8px ${ac});
            animation:rv-scan ${(2.6/sp).toFixed(2)}s linear infinite;"></div>
    `;
}