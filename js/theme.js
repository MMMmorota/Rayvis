/**
 * 共有テーマシステム — index.html / dashboard.html / detail.html などで使用
 *
 * 役割:
 *   1. localStorage["rayvis_app_theme"] を読み、<html> に data-theme を即時付与 (描画ちらつき防止)
 *   2. テーマ変数を含む <style> をページに注入
 *   3. window.rayvisTheme で取得/設定 API を公開
 *
 * 使い方:
 *   <head> 内のなるべく先頭に <script src="./js/theme.js"></script> を置く。
 *   body の background は `var(--rv-bg, #0e0e10)` のように CSS 変数を参照させる。
 */
(function(){
    var STORAGE_KEY = "rayvis_app_theme";
    var LANG_KEY    = "rayvis_app_lang";
    var ALLOWED = ["default","ocean","forest","sunset","mono","light"];

    function get(){
        try { var t = localStorage.getItem(STORAGE_KEY); return ALLOWED.indexOf(t)>=0 ? t : "default"; }
        catch(e){ return "default"; }
    }
    function apply(t){
        if (t === "default") document.documentElement.removeAttribute("data-theme");
        else document.documentElement.setAttribute("data-theme", t);
    }
    function set(t){
        if (ALLOWED.indexOf(t) < 0) return;
        try { localStorage.setItem(STORAGE_KEY, t); } catch(e){}
        apply(t);
    }

    // 即時反映 (描画ちらつき防止)
    apply(get());

    // テーマ変数 <style> を注入 (重複防止)
    if (!document.getElementById("rv-theme-style")) {
        var css = [
            ":root{",
            "  --rv-bg: #0e0e10;",
            "  --rv-hero-1: #2a1b4d; --rv-hero-2: #0e0e10;",
            "  --rv-text: #ffffff; --rv-text-sub: #aaaaaa;",
            "  --rv-accent: #9147ff; --rv-accent-2: #00e676;",
            "  --rv-card-bg: #1c1c22; --rv-card-bd: #333333; --rv-divider: #333333;",
            "  --rv-h1-shadow: rgba(191,148,255,0.3);",
            "}",
            "html[data-theme='ocean']{",
            "  --rv-bg:#06121f; --rv-hero-1:#0d3a66; --rv-hero-2:#06121f;",
            "  --rv-accent:#4fc3f7; --rv-accent-2:#00e6c3;",
            "  --rv-card-bg:#0e1c2a; --rv-card-bd:#1c3045; --rv-divider:#1c3045;",
            "  --rv-h1-shadow:rgba(79,195,247,0.35);",
            "}",
            "html[data-theme='forest']{",
            "  --rv-bg:#0a1410; --rv-hero-1:#0d3a26; --rv-hero-2:#0a1410;",
            "  --rv-accent:#00c853; --rv-accent-2:#b2ff59;",
            "  --rv-card-bg:#112218; --rv-card-bd:#1f3a2a; --rv-divider:#1f3a2a;",
            "  --rv-h1-shadow:rgba(0,200,83,0.35);",
            "}",
            "html[data-theme='sunset']{",
            "  --rv-bg:#1a0a08; --rv-hero-1:#5a1a30; --rv-hero-2:#1a0a08;",
            "  --rv-accent:#ff7043; --rv-accent-2:#ffd54f;",
            "  --rv-card-bg:#2a1414; --rv-card-bd:#4a2424; --rv-divider:#4a2424;",
            "  --rv-h1-shadow:rgba(255,112,67,0.35);",
            "}",
            "html[data-theme='mono']{",
            "  --rv-bg:#050505; --rv-hero-1:#1a1a1a; --rv-hero-2:#050505;",
            "  --rv-accent:#888888; --rv-accent-2:#cccccc;",
            "  --rv-card-bg:#141414; --rv-card-bd:#2a2a2a; --rv-divider:#2a2a2a;",
            "  --rv-h1-shadow:rgba(255,255,255,0.2);",
            "}",
            "html[data-theme='light']{",
            "  --rv-bg:#f6f5f1; --rv-hero-1:#e8e0ff; --rv-hero-2:#f6f5f1;",
            "  --rv-text:#1a1a1a; --rv-text-sub:#555;",
            "  --rv-accent:#6a3aff; --rv-accent-2:#00a648;",
            "  --rv-card-bg:#ffffff; --rv-card-bd:#e0ddd5; --rv-divider:#e0ddd5;",
            "  --rv-h1-shadow:rgba(106,58,255,0.18);",
            "}",
            // 全ページ共通: body の bg を CSS 変数に橋渡し (既存スタイルが var() を参照していなくても body 自身を上書き)
            "html[data-theme] body{ background: var(--rv-bg) !important; color: var(--rv-text) !important; transition: background .25s, color .25s; }"
        ].join("\n");
        var insertStyle = function(){
            if (document.getElementById("rv-theme-style")) return;
            var s = document.createElement("style");
            s.id = "rv-theme-style";
            s.textContent = css;
            (document.head || document.documentElement).appendChild(s);
        };
        if (document.head) insertStyle();
        else document.addEventListener("DOMContentLoaded", insertStyle, { once: true });
    }

    window.rayvisTheme = {
        get: get,
        set: set,
        apply: apply,
        list: ALLOWED.slice(),
        getLang: function(){ try { return localStorage.getItem(LANG_KEY) || "ja"; } catch(e){ return "ja"; } },
        setLang: function(l){ try { localStorage.setItem(LANG_KEY, l); } catch(e){} }
    };
})();
