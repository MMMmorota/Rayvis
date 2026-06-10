/**
 * セル可視性監視ユーティリティ
 *
 * 各 .match-card を IntersectionObserver で監視し、
 * 画面外 (or rootMargin 範囲外) のセルに `off-screen` クラスを付ける。
 * CSS 側で `.match-card.off-screen *` のアニメを paused にし、
 * 画面外セルの CPU/GPU 負荷をゼロに近づける。
 *
 * 効果:
 *   ・派手テンプレ (butterfly/volcano/aurora/lightning/galaxy/sumi/prism/flame...)
 *     を 128 人ダブルエリミ (250+ セル) で使っても、画面内 8-16 セル分しか動かない
 *   ・ノート PC / スマホの発熱・バッテリー消費が大幅減
 *   ・スクロール時の FPS 維持
 *
 * 使用:
 *   import { observeCellVisibility, unobserveCellVisibility } from "./cellVisibility.js";
 *   observeCellVisibility(matchCardEl);   // createCard 内で呼ぶ
 *   unobserveCellVisibility(matchCardEl); // セル削除時 (任意)
 *
 * 既存コードへの影響: なし (純粋に追加するだけ)
 */

let _observer = null;
let _stylesInjected = false;

// --- スタイル注入 (一度だけ) ---
// CSS で .off-screen 配下の animation-play-state を強制 paused に。
// セルテンプレ (cellTemplateRenderer.js が動的注入する花びら・火の粉・蝶など) も含めて全て停止する。
function ensureStyles() {
    if (_stylesInjected) return;
    if (document.getElementById("rv-cell-vis-style")) { _stylesInjected = true; return; }
    const s = document.createElement("style");
    s.id = "rv-cell-vis-style";
    s.textContent = [
        // セル本体と全子孫要素のアニメーションを一時停止
        ".match-card.off-screen,",
        ".match-card.off-screen *,",
        ".match-card.off-screen *::before,",
        ".match-card.off-screen *::after {",
        "    animation-play-state: paused !important;",
        "}",
        // バッジなどの ::before/::after にもアニメがあるので念のため自身にも適用
        ".match-card.off-screen::before,",
        ".match-card.off-screen::after {",
        "    animation-play-state: paused !important;",
        "}",
        // (任意) 一時停止中はトランジションも止める — 大量の transition が再生中に
        // チラついた場合のフォールバック。デフォルトは ON にしておくと自然。
        // 必要なら下の transition 行のコメントアウトを外す。
        // ".match-card.off-screen *, .match-card.off-screen *::before, .match-card.off-screen *::after {",
        // "    transition: none !important;",
        // "}",
    ].join("\n");
    (document.head || document.documentElement).appendChild(s);
    _stylesInjected = true;
}

function getObserver() {
    if (_observer) return _observer;
    ensureStyles();
    _observer = new IntersectionObserver((entries) => {
        // 一括で classList を更新
        for (const e of entries) {
            // 観測対象が DOM から外れていたら observer 内部参照も外す
            if (!e.target.isConnected) {
                _observer.unobserve(e.target);
                continue;
            }
            e.target.classList.toggle("off-screen", !e.isIntersecting);
        }
    }, {
        // ビューポートから 200px 余裕を持って判定。
        // → スクロール開始直前に再生開始するので、ユーザはアニメの停止を知覚しない。
        rootMargin: "200px",
        threshold: 0,
    });
    return _observer;
}

/**
 * セルを可視性監視に追加。createCard の最後付近で呼ぶ。
 * 同じ要素を多重に observe しても害は無いが、無駄なのでガードしておく。
 */
export function observeCellVisibility(el) {
    if (!el) return;
    if (el.dataset.cellVisObserved === "1") return;
    el.dataset.cellVisObserved = "1";
    getObserver().observe(el);
}

/**
 * セル削除時の片付け (任意)。
 * 観測対象が DOM 切断されると IntersectionObserver からの強参照で
 * GC できなくなる可能性があるため、明示的に unobserve できるよう用意。
 */
export function unobserveCellVisibility(el) {
    if (!el || !_observer) return;
    _observer.unobserve(el);
    delete el.dataset.cellVisObserved;
}
