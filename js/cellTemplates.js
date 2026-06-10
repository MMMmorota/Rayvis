/**
 * ============================================
 * Rayvis セルテンプレート — データ構造定義
 * ============================================
 * 
 * Firestoreコレクション: cellTemplates
 * 
 * 使い方:
 *   1. このファイルをHTML内の<script type="module">で読み込む
 *   2. seedAllTemplates(db) を呼ぶとプリセットが全部Firestoreに書き込まれる
 *   3. Admin画面で大会(seed)にテンプレートを割り当てる
 *   4. Viewer側でテンプレートを読み込んでセルに適用する
 * 
 * テンプレート適用の優先度:
 *   1. matches/{id}.cellTemplateId  → 個別セル指定（最優先）
 *   2. seeds/{id}.cellTemplateId    → 大会のデフォルト
 *   3. "default"                    → テンプレ未設定時（現在のスタイル）
 */

import { doc, setDoc, collection, getDocs } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";

// ============================================
// データ構造の型定義（JSDoc）
// ============================================

/**
 * @typedef {Object} CellTemplate
 * 
 * @property {string} id                - テンプレートID (Firestoreドキュメント名)
 * @property {string} name              - 表示名（例: "🔥 炎 (Flame)"）
 * @property {string} description       - 説明文
 * @property {string} category          - カテゴリ: "preset" | "custom"
 * @property {number} sortOrder         - 並び順
 * 
 * --- セル外枠 ---
 * @property {Object} cell
 * @property {number} cell.width        - セル幅 (px) デフォルト 220
 * @property {number} cell.height       - セル高さ (px) デフォルト 80
 * 
 * --- カラー設定（ユーザー変更可能）---
 * @property {Object} colors
 * @property {string} colors.bgColor         - 背景色
 * @property {string} colors.bgGradient      - グラデーション（null=単色）
 * @property {string} colors.borderColor     - 枠線色
 * @property {number} colors.borderWidth     - 枠線太さ (px)
 * @property {number} colors.borderRadius    - 角丸 (px)
 * @property {string} colors.shadowColor     - 影の色
 * @property {number} colors.shadowBlur      - 影のぼかし (px)
 * @property {string} colors.textColor       - プレイヤー名の色
 * @property {string} colors.scoreColor      - スコアの色
 * @property {string} colors.winnerTextColor - 勝者名の色
 * @property {string} colors.winnerScoreColor- 勝者スコアの色
 * @property {string} colors.winBarColor     - 勝者バーの色
 * @property {string} colors.dividerColor    - 区切り線の色
 * @property {string} colors.accentColor     - アクセント色（アニメーションの主色）
 * 
 * --- アニメーション設定 ---
 * @property {Object} animation
 * @property {string} animation.preset       - プリセット名: "none"|"flame"|"cloud"|"water"|"electric"|"sakura"|"dark"|"neon"|"ice"
 * @property {number} animation.speed        - 速度倍率 (0.5〜2.0, デフォルト1.0)
 * @property {number} animation.intensity    - 強度 (0〜1, デフォルト0.7)
 * 
 * --- カスタムCSS/HTML（上級者向け）---
 * @property {Object} custom
 * @property {string} custom.css             - カスタムCSS（セルに適用）
 * @property {string} custom.beforeHtml      - セル内部の先頭に挿入するHTML
 * @property {string} custom.afterHtml       - セル内部の末尾に挿入するHTML
 * @property {string} custom.wrapperCss      - セルラッパーに適用するCSS
 * 
 * --- 要素配置（将来のエディタ用）---
 * @property {Array<Object>} elements        - 配置要素の配列
 * 
 * --- メタ ---
 * @property {Date} createdAt
 * @property {Date} updatedAt
 */


// ============================================
// プリセットテンプレート定義
// ============================================

export const PRESET_TEMPLATES = {

    // ===== デフォルト =====
    "default": {
        id: "default",
        name: "デフォルト",
        description: "標準スタイル。シンプルで見やすい",
        category: "preset",
        sortOrder: 0,
        cell: { width: 220, height: 80 },
        colors: {
            bgColor: "#1a1a1d",
            bgGradient: null,
            borderColor: "#444444",
            borderWidth: 1,
            borderRadius: 6,
            shadowColor: "transparent",
            shadowBlur: 0,
            textColor: "#cccccc",
            scoreColor: "#888888",
            winnerTextColor: "#00e676",
            winnerScoreColor: "#00e676",
            winBarColor: "#00e676",
            dividerColor: "#2a2a2d",
            accentColor: "#444444"
        },
        animation: { preset: "none", speed: 1.0, intensity: 0 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== 🔥 炎 =====
    "flame": {
        id: "flame",
        name: "🔥 炎 (Flame)",
        description: "枠なし。炎のシルエットが揺らめく",
        category: "preset",
        sortOrder: 1,
        cell: { width: 260, height: 170 },
        colors: {
            bgColor: "#1a0800",
            bgGradient: "linear-gradient(180deg, #1a0800 0%, #0d0400 100%)",
            borderColor: "transparent",
            borderWidth: 0,
            borderRadius: 4,
            shadowColor: "rgba(255,80,0,0.3)",
            shadowBlur: 15,
            textColor: "#fff3e0",
            scoreColor: "#ff6b35",
            winnerTextColor: "#ffcc02",
            winnerScoreColor: "#ffcc02",
            winBarColor: "#ffcc02",
            dividerColor: "rgba(255,150,50,0.2)",
            accentColor: "#ff6600"
        },
        animation: { preset: "flame", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== 🌸 桜 =====
    "sakura": {
        id: "sakura",
        name: "🌸 桜 (Sakura)",
        description: "花びら形のセル。回転しながら花びらが散る",
        category: "preset",
        sortOrder: 2,
        cell: { width: 260, height: 180 },
        colors: {
            bgColor: "#1a0f18",
            bgGradient: "linear-gradient(135deg, #1a0f18 0%, #2a1525 100%)",
            borderColor: "rgba(244,143,177,0.3)",
            borderWidth: 1,
            borderRadius: 12,
            shadowColor: "rgba(244,143,177,0.15)",
            shadowBlur: 15,
            textColor: "#fce4ec",
            scoreColor: "#f48fb1",
            winnerTextColor: "#ffffff",
            winnerScoreColor: "#f48fb1",
            winBarColor: "#f48fb1",
            dividerColor: "rgba(244,143,177,0.2)",
            accentColor: "#f48fb1"
        },
        animation: { preset: "sakura", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== ❄ 氷 =====
    "ice": {
        id: "ice",
        name: "❄ 氷 (Ice)",
        description: "3D直方体がゆっくり回転。霜がきらめく",
        category: "preset",
        sortOrder: 3,
        cell: { width: 260, height: 180 },
        colors: {
            bgColor: "#0a1a2a",
            bgGradient: "linear-gradient(135deg, #0a1a2a 0%, #0d2440 100%)",
            borderColor: "rgba(176,222,255,0.25)",
            borderWidth: 1,
            borderRadius: 0,
            shadowColor: "rgba(176,222,255,0.1)",
            shadowBlur: 20,
            textColor: "#b0deff",
            scoreColor: "#64b5f6",
            winnerTextColor: "#e3f2fd",
            winnerScoreColor: "#64b5f6",
            winBarColor: "#64b5f6",
            dividerColor: "rgba(176,222,255,0.15)",
            accentColor: "#64b5f6"
        },
        animation: { preset: "ice", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== ☁ 雲 =====
    "cloud": {
        id: "cloud",
        name: "☁ 雲 (Cloud)",
        description: "有機的なblob形状でゆらゆら浮遊",
        category: "preset",
        sortOrder: 4,
        cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#0d1f38",
            bgGradient: "linear-gradient(135deg, #0d1b2a 0%, #1b2838 100%)",
            borderColor: "rgba(79,195,247,0.15)",
            borderWidth: 1,
            borderRadius: 50,
            shadowColor: "rgba(79,195,247,0.08)",
            shadowBlur: 20,
            textColor: "#b3e5fc",
            scoreColor: "#4fc3f7",
            winnerTextColor: "#e1f5fe",
            winnerScoreColor: "#4fc3f7",
            winBarColor: "#4fc3f7",
            dividerColor: "rgba(79,195,247,0.15)",
            accentColor: "#4fc3f7"
        },
        animation: { preset: "cloud", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== ⚡ 電撃 =====
    "electric": {
        id: "electric",
        name: "⚡ 電撃 (Electric)",
        description: "ジグザグ輪郭がバチバチ光る",
        category: "preset",
        sortOrder: 5,
        cell: { width: 260, height: 140 },
        colors: {
            bgColor: "#0a0a1a",
            bgGradient: "linear-gradient(135deg, #0a0a1a 0%, #14102a 100%)",
            borderColor: "rgba(255,235,59,0.4)",
            borderWidth: 1.5,
            borderRadius: 0,
            shadowColor: "rgba(255,235,59,0.1)",
            shadowBlur: 8,
            textColor: "#fff9c4",
            scoreColor: "#ffeb3b",
            winnerTextColor: "#ffffff",
            winnerScoreColor: "#ffeb3b",
            winBarColor: "#ffeb3b",
            dividerColor: "rgba(255,235,59,0.15)",
            accentColor: "#ffeb3b"
        },
        animation: { preset: "electric", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== 🌈 ネオン =====
    "neon": {
        id: "neon",
        name: "🌈 ネオン (Neon)",
        description: "六角形セル。レインボー枠が回転",
        category: "preset",
        sortOrder: 6,
        cell: { width: 260, height: 160 },
        colors: {
            bgColor: "#0a0a0f",
            bgGradient: null,
            borderColor: "#9147ff",
            borderWidth: 2,
            borderRadius: 6,
            shadowColor: "rgba(145,71,255,0.3)",
            shadowBlur: 15,
            textColor: "#e0e0e0",
            scoreColor: "#ffffff",
            winnerTextColor: "#ffffff",
            winnerScoreColor: "#00ff88",
            winBarColor: "#00ff88",
            dividerColor: "#222222",
            accentColor: "#9147ff"
        },
        animation: { preset: "neon", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== 💀 ダーク =====
    "dark": {
        id: "dark",
        name: "💀 ダーク (Dark)",
        description: "不定形の影の塊。赤い光が蠢く",
        category: "preset",
        sortOrder: 7,
        cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#0a0505",
            bgGradient: "linear-gradient(180deg, #0a0a0a 0%, #111111 100%)",
            borderColor: "rgba(100,100,100,0.2)",
            borderWidth: 1,
            borderRadius: 2,
            shadowColor: "rgba(0,0,0,0.8)",
            shadowBlur: 20,
            textColor: "#666666",
            scoreColor: "#555555",
            winnerTextColor: "#ef5350",
            winnerScoreColor: "#ef5350",
            winBarColor: "#b71c1c",
            dividerColor: "rgba(80,20,20,0.3)",
            accentColor: "#b71c1c"
        },
        animation: { preset: "dark", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // =====================================================
    // 🆕 派手テンプレ群 (heavy:true — 適用時に警告ダイアログ)
    // =====================================================

    // ===== 🦋 蝶舞 =====
    "butterfly": {
        id: "butterfly",
        name: "🦋 蝶舞 (Butterfly)",
        description: "色とりどりの蝶が舞う。パステルに虹のグロス",
        category: "preset",
        sortOrder: 10,
        heavy: true,
        cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#150018",
            bgGradient: "linear-gradient(135deg, #1a0030 0%, #2a0a3a 100%)",
            borderColor: "rgba(255,138,212,0.25)",
            borderWidth: 1,
            borderRadius: 6,
            shadowColor: "rgba(167,139,255,0.18)",
            shadowBlur: 16,
            textColor: "#ffe1ff",
            scoreColor: "#ff8ad4",
            winnerTextColor: "#fff",
            winnerScoreColor: "#ff8ad4",
            winBarColor: "#a78bff",
            dividerColor: "rgba(255,138,212,0.15)",
            accentColor: "#a78bff"
        },
        animation: { preset: "butterfly", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== 🌋 火山 =====
    "volcano": {
        id: "volcano",
        name: "🌋 火山 (Volcano)",
        description: "溶岩グロー＋火の粉＋地割れ＋マグマ湖",
        category: "preset",
        sortOrder: 11,
        heavy: true,
        cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#1a0500",
            bgGradient: "linear-gradient(180deg, #1a0500 0%, #2a0a00 100%)",
            borderColor: "transparent",
            borderWidth: 0,
            borderRadius: 4,
            shadowColor: "rgba(255,80,0,0.35)",
            shadowBlur: 18,
            textColor: "#fff7d6",
            scoreColor: "#ffec70",
            winnerTextColor: "#ffec70",
            winnerScoreColor: "#ffec70",
            winBarColor: "#ff5a00",
            dividerColor: "rgba(255,90,0,0.2)",
            accentColor: "#ff7a00"
        },
        animation: { preset: "volcano", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== 🌌 オーロラ =====
    "aurora": {
        id: "aurora",
        name: "🌌 オーロラ (Aurora)",
        description: "流れる虹バンド・滲む虹色ベール",
        category: "preset",
        sortOrder: 12,
        heavy: true,
        cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#020a18",
            bgGradient: "linear-gradient(180deg, #02061a 0%, #050a1a 100%)",
            borderColor: "rgba(122,249,255,0.22)",
            borderWidth: 1,
            borderRadius: 8,
            shadowColor: "rgba(167,139,255,0.2)",
            shadowBlur: 18,
            textColor: "#ffffff",
            scoreColor: "#7af9ff",
            winnerTextColor: "#fff",
            winnerScoreColor: "#a78bff",
            winBarColor: "#7af9ff",
            dividerColor: "rgba(122,249,255,0.15)",
            accentColor: "#a78bff"
        },
        animation: { preset: "aurora", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== ⚡ 稲妻 (lightning_v2: electric より派手) =====
    "lightning": {
        id: "lightning",
        name: "⚡ 稲妻 (Lightning)",
        description: "ストロボ閃光・青白の稲妻が走る",
        category: "preset",
        sortOrder: 13,
        heavy: true,
        cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#00112a",
            bgGradient: "linear-gradient(135deg, #00081a 0%, #001a2a 100%)",
            borderColor: "transparent",
            borderWidth: 0,
            borderRadius: 4,
            shadowColor: "rgba(0,210,255,0.3)",
            shadowBlur: 18,
            textColor: "#e0f7ff",
            scoreColor: "#fff",
            winnerTextColor: "#fff",
            winnerScoreColor: "#00d2ff",
            winBarColor: "#00d2ff",
            dividerColor: "rgba(0,210,255,0.15)",
            accentColor: "#00d2ff"
        },
        animation: { preset: "lightning", speed: 1.0, intensity: 0.8 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== 🌠 銀河 =====
    "galaxy": {
        id: "galaxy",
        name: "🌠 銀河 (Galaxy)",
        description: "煌めく星・流れ星・紫×橙の星雲",
        category: "preset",
        sortOrder: 14,
        heavy: true,
        cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#0a042a",
            bgGradient: "radial-gradient(circle at 50% 50%, #1a0b3a 0%, #050018 100%)",
            borderColor: "rgba(195,155,255,0.22)",
            borderWidth: 1,
            borderRadius: 6,
            shadowColor: "rgba(106,47,255,0.25)",
            shadowBlur: 18,
            textColor: "#f4eaff",
            scoreColor: "#ffd76b",
            winnerTextColor: "#fff",
            winnerScoreColor: "#ffd76b",
            winBarColor: "#ff7b00",
            dividerColor: "rgba(195,155,255,0.15)",
            accentColor: "#ffd76b"
        },
        animation: { preset: "galaxy", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== 🖋 水墨×朱印 =====
    "sumi": {
        id: "sumi",
        name: "🖋 水墨 (Sumi)",
        description: "墨だまり・朱印で VS の象徴",
        category: "preset",
        sortOrder: 15,
        heavy: true,
        cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#0a0a0a",
            bgGradient: "linear-gradient(180deg, #050505 0%, #1a1a1a 100%)",
            borderColor: "transparent",
            borderWidth: 0,
            borderRadius: 2,
            shadowColor: "rgba(255,40,40,0.25)",
            shadowBlur: 14,
            textColor: "#fff",
            scoreColor: "#ff2a2a",
            winnerTextColor: "#fff",
            winnerScoreColor: "#ff2a2a",
            winBarColor: "#cc2233",
            dividerColor: "rgba(255,255,255,0.1)",
            accentColor: "#cc2233"
        },
        animation: { preset: "sumi", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // ===== 💎 プリズム ホログラム =====
    "prism": {
        id: "prism",
        name: "💎 プリズム (Prism)",
        description: "虹色プリズム・スキャンライン・光線",
        category: "preset",
        sortOrder: 16,
        heavy: true,
        cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#080818",
            bgGradient: "linear-gradient(135deg, #0a0a18 0%, #14142a 100%)",
            borderColor: "rgba(255,90,242,0.2)",
            borderWidth: 1,
            borderRadius: 6,
            shadowColor: "rgba(122,240,255,0.25)",
            shadowBlur: 18,
            textColor: "#fff",
            scoreColor: "#fff",
            winnerTextColor: "#fff",
            winnerScoreColor: "#7af0ff",
            winBarColor: "#ff5af2",
            dividerColor: "rgba(255,90,242,0.15)",
            accentColor: "#7af0ff"
        },
        animation: { preset: "prism", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" },
        elements: []
    },

    // =====================================================
    // 🆕 Motion テーマ群 (疾走感・流れる風景, heavy:true)
    // =====================================================

    // ===== 🚄 新幹線 =====
    "shinkansen": {
        id: "shinkansen", name: "🚄 新幹線 (Shinkansen)", description: "超高速ラインが横を駆け抜ける + ソニックブーム",
        category: "preset", sortOrder: 20, heavy: true, cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#00112a", bgGradient: "radial-gradient(60% 100% at 50% 50%, #0d2440 0%, #00081a 80%)",
            borderColor: "transparent", borderWidth: 0, borderRadius: 4,
            shadowColor: "rgba(0,210,255,0.3)", shadowBlur: 18,
            textColor: "#fff", scoreColor: "#aef0ff", winnerTextColor: "#fff",
            winnerScoreColor: "#aef0ff", winBarColor: "#00d2ff", dividerColor: "rgba(0,210,255,0.15)", accentColor: "#7af0ff"
        },
        animation: { preset: "shinkansen", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" }, elements: []
    },
    // ===== 🌃 夜の道路 =====
    "nightroad": {
        id: "nightroad", name: "🌃 夜の道路 (Night Road)", description: "赤テールランプ・白ヘッドライトの長尾光",
        category: "preset", sortOrder: 21, heavy: true, cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#1a0010", bgGradient: "linear-gradient(180deg, #1a0014 0%, #2a0a02 70%, #000 100%)",
            borderColor: "transparent", borderWidth: 0, borderRadius: 4,
            shadowColor: "rgba(255,120,0,0.3)", shadowBlur: 16,
            textColor: "#fff", scoreColor: "#ffd24a", winnerTextColor: "#fff",
            winnerScoreColor: "#ffd24a", winBarColor: "#ff7a00", dividerColor: "rgba(255,120,0,0.15)", accentColor: "#ff7a00"
        },
        animation: { preset: "nightroad", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" }, elements: []
    },
    // ===== 🌀 トンネル =====
    "tunnel": {
        id: "tunnel", name: "🌀 トンネル (Tunnel)", description: "中心からリングが連続して飛び出す加速ベース",
        category: "preset", sortOrder: 22, heavy: true, cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#0a0030", bgGradient: "radial-gradient(circle at 50% 50%, #14003c 0%, #02010f 80%)",
            borderColor: "rgba(0,255,255,0.2)", borderWidth: 1, borderRadius: 6,
            shadowColor: "rgba(0,255,255,0.25)", shadowBlur: 18,
            textColor: "#fff", scoreColor: "#7af0ff", winnerTextColor: "#fff",
            winnerScoreColor: "#7af0ff", winBarColor: "#00ffff", dividerColor: "rgba(0,255,255,0.15)", accentColor: "#00ffff"
        },
        animation: { preset: "tunnel", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" }, elements: []
    },
    // ===== 🌧 雨の窓 =====
    "rain": {
        id: "rain", name: "🌧 雨の窓 (Rainy)", description: "流れる雨と街灯のにじみ・レンズボケ",
        category: "preset", sortOrder: 23, heavy: true, cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#050615", bgGradient: "linear-gradient(180deg, #050615 0%, #0a1230 100%)",
            borderColor: "rgba(111,168,255,0.22)", borderWidth: 1, borderRadius: 8,
            shadowColor: "rgba(111,168,255,0.2)", shadowBlur: 16,
            textColor: "#eaf3ff", scoreColor: "#cfe0ff", winnerTextColor: "#fff",
            winnerScoreColor: "#cfe0ff", winBarColor: "#6fa8ff", dividerColor: "rgba(111,168,255,0.15)", accentColor: "#6fa8ff"
        },
        animation: { preset: "rain", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" }, elements: []
    },
    // ===== 🚇 地下鉄 =====
    "subway": {
        id: "subway", name: "🚇 地下鉄 (Subway)", description: "窓の灯りがガタンゴトンと連続で流れる",
        category: "preset", sortOrder: 24, heavy: true, cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#0a0500", bgGradient: "linear-gradient(180deg, #000 0%, #1a0a00 100%)",
            borderColor: "transparent", borderWidth: 0, borderRadius: 4,
            shadowColor: "rgba(255,174,80,0.25)", shadowBlur: 14,
            textColor: "#fff", scoreColor: "#ffd76b", winnerTextColor: "#fff",
            winnerScoreColor: "#ffd76b", winBarColor: "#ff8a00", dividerColor: "rgba(255,174,80,0.15)", accentColor: "#ffae50"
        },
        animation: { preset: "subway", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" }, elements: []
    },
    // ===== ✦ スターワープ =====
    "starwarp": {
        id: "starwarp", name: "✦ スターワープ (Star Warp)", description: "中心から外へ放射される星屑のワープ",
        category: "preset", sortOrder: 25, heavy: true, cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#0a0028", bgGradient: "radial-gradient(circle at 50% 50%, #1a0040 0%, #02000f 80%)",
            borderColor: "rgba(136,136,255,0.22)", borderWidth: 1, borderRadius: 6,
            shadowColor: "rgba(136,136,255,0.25)", shadowBlur: 18,
            textColor: "#fff", scoreColor: "#fff", winnerTextColor: "#fff",
            winnerScoreColor: "#c2b3ff", winBarColor: "#8888ff", dividerColor: "rgba(136,136,255,0.15)", accentColor: "#a48bff"
        },
        animation: { preset: "starwarp", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" }, elements: []
    },
    // ===== 🛣 ハイウェイ =====
    "highway": {
        id: "highway", name: "🛣 ハイウェイ (Highway)", description: "上下の白破線が高速で流れる直線高速",
        category: "preset", sortOrder: 26, heavy: true, cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#1a0a00", bgGradient: "linear-gradient(180deg, #1a0a00 0%, #000 100%)",
            borderColor: "transparent", borderWidth: 0, borderRadius: 4,
            shadowColor: "rgba(255,140,0,0.3)", shadowBlur: 16,
            textColor: "#fff", scoreColor: "#ffd24a", winnerTextColor: "#fff",
            winnerScoreColor: "#ffd24a", winBarColor: "#ff8a00", dividerColor: "rgba(255,140,0,0.15)", accentColor: "#ffd24a"
        },
        animation: { preset: "highway", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" }, elements: []
    },
    // ===== 🚝 リニア =====
    "maglev": {
        id: "maglev", name: "🚝 リニア (Maglev)", description: "水平の磁気ラインと浮上グロー",
        category: "preset", sortOrder: 27, heavy: true, cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#001a2a", bgGradient: "linear-gradient(180deg, #001a2a 0%, #00010f 100%)",
            borderColor: "rgba(74,217,255,0.22)", borderWidth: 1, borderRadius: 6,
            shadowColor: "rgba(74,217,255,0.25)", shadowBlur: 18,
            textColor: "#e6f7ff", scoreColor: "#4ad9ff", winnerTextColor: "#fff",
            winnerScoreColor: "#4ad9ff", winBarColor: "#007aff", dividerColor: "rgba(74,217,255,0.15)", accentColor: "#4ad9ff"
        },
        animation: { preset: "maglev", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" }, elements: []
    },
    // ===== 🌆 東京ナイト =====
    "tokyo": {
        id: "tokyo", name: "🌆 東京ナイト (Tokyo Night)", description: "ネオン看板の文字が下から上へ流れる",
        category: "preset", sortOrder: 28, heavy: true, cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#0a0018", bgGradient: "radial-gradient(circle at 50% 70%, #1a0028 0%, #02000a 80%)",
            borderColor: "rgba(255,42,138,0.22)", borderWidth: 1, borderRadius: 6,
            shadowColor: "rgba(255,42,138,0.25)", shadowBlur: 18,
            textColor: "#fff", scoreColor: "#ff2a8a", winnerTextColor: "#fff",
            winnerScoreColor: "#ff2a8a", winBarColor: "#00d2ff", dividerColor: "rgba(255,42,138,0.15)", accentColor: "#ff2a8a"
        },
        animation: { preset: "tokyo", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" }, elements: []
    },
    // ===== 📺 スキャンライン =====
    "scanline": {
        id: "scanline", name: "📺 スキャンライン (Scanline)", description: "CRT水平スキャンと走査ライン",
        category: "preset", sortOrder: 29, heavy: true, cell: { width: 280, height: 160 },
        colors: {
            bgColor: "#020208", bgGradient: "radial-gradient(60% 50% at 50% 50%, #06223a 0%, #000 80%)",
            borderColor: "rgba(122,240,255,0.22)", borderWidth: 1, borderRadius: 6,
            shadowColor: "rgba(0,255,255,0.25)", shadowBlur: 16,
            textColor: "#7af0ff", scoreColor: "#fff", winnerTextColor: "#fff",
            winnerScoreColor: "#7af0ff", winBarColor: "#00ffff", dividerColor: "rgba(122,240,255,0.15)", accentColor: "#7af0ff"
        },
        animation: { preset: "scanline", speed: 1.0, intensity: 0.7 },
        custom: { css: "", beforeHtml: "", afterHtml: "", wrapperCss: "" }, elements: []
    }
};


// ============================================
// Firestoreへの書き込み関数
// ============================================

/**
 * 全プリセットテンプレートをFirestoreに書き込む
 * 既存データは上書きされる
 */
export async function seedAllTemplates(db) {
    const results = [];
    for (const [id, template] of Object.entries(PRESET_TEMPLATES)) {
        try {
            const data = {
                ...template,
                createdAt: new Date(),
                updatedAt: new Date()
            };
            await setDoc(doc(db, "cellTemplates", id), data);
            results.push({ id, status: "ok" });
            console.log(`✅ テンプレート "${template.name}" を書き込みました`);
        } catch (e) {
            results.push({ id, status: "error", error: e.message });
            console.error(`❌ テンプレート "${id}" の書き込みに失敗:`, e);
        }
    }
    return results;
}

/**
 * 単一テンプレートをFirestoreに書き込む
 */
export async function saveTemplate(db, template) {
    const data = {
        ...template,
        updatedAt: new Date()
    };
    if (!data.createdAt) data.createdAt = new Date();
    await setDoc(doc(db, "cellTemplates", template.id), data);
    return data;
}

/**
 * 全テンプレートをFirestoreから読み込む
 */
export async function loadAllTemplates(db) {
    const snap = await getDocs(collection(db, "cellTemplates"));
    const templates = {};
    snap.forEach(d => {
        templates[d.id] = { id: d.id, ...d.data() };
    });
    return templates;
}

/**
 * カスタムテンプレートを新規作成
 * プリセットをベースにカスタマイズ可能
 */
export function createCustomTemplate(basePresetId, overrides = {}) {
    const base = PRESET_TEMPLATES[basePresetId] || PRESET_TEMPLATES["default"];
    const customId = "custom_" + Date.now();
    return {
        ...structuredClone(base),
        id: customId,
        name: overrides.name || `カスタム (${base.name}ベース)`,
        description: overrides.description || "カスタムテンプレート",
        category: "custom",
        ...overrides,
        // 色のマージ（部分上書き可能）
        colors: { ...base.colors, ...(overrides.colors || {}) },
        animation: { ...base.animation, ...(overrides.animation || {}) },
        custom: { ...base.custom, ...(overrides.custom || {}) },
    };
}