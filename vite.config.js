import { defineConfig } from "vite";
import { resolve } from "path";

/**
 * Vite 設定 — Rayvis マルチページアプリ
 *
 * 各 .html がそれぞれ独立したエントリポイント。
 * Vite は HTML 内の <link rel="stylesheet"> / <script type="module"> を辿って
 * 自動でバンドル + ミニファイ + ハッシュ付き出力する。
 *
 * 開発:    npm run dev     → http://localhost:5500 (HMR つき)
 * 本番ビルド: npm run build → dist/ にミニファイ済みの全ファイル出力
 * ビルド確認: npm run preview → dist/ を静的サーバで確認
 *
 * 既存のソース構造 (root に *.html、js/ に *.js、ルートに *.css) を
 * 変更せずに動作する設計。
 */

export default defineConfig({
    root: ".",
    base: "./",

    server: {
        port: 5500,
        // 開いた瞬間にどのページに飛ぶか決まっていないので index で開く
        open: "/index.html",
        // HMR は有効。Live Server (5501) と被らないよう 5500 にしておく
    },

    build: {
        outDir: "dist",
        emptyOutDir: true,
        // ソースマップは本番でも吐く (デバッグ用、不要なら false に)
        sourcemap: false,
        // ターゲット — モダンブラウザのみ (Firebase v9 が ES2017+ 想定なので合わせる)
        target: "es2019",
        // CSS もミニファイ
        cssMinify: true,
        rollupOptions: {
            // 各 HTML をエントリポイントとして登録
            // (これで Vite は HTML 内の <script>/<link> を解析してバンドルする)
            input: {
                index:     resolve(__dirname, "index.html"),
                admin:     resolve(__dirname, "admin.html"),
                dashboard: resolve(__dirname, "dashboard.html"),
                detail:    resolve(__dirname, "detail.html"),
                viewer:    resolve(__dirname, "viewer.html"),
            },
            output: {
                // 共通モジュール (例: Firebase 周りのラッパ) を vendor chunk に集約
                // → 各ページがキャッシュを共有できる
                manualChunks(id) {
                    if (id.includes("/js/config.js")) return "shared-config";
                    if (id.includes("/js/common.js")) return "shared-common";
                    if (id.includes("/js/theme.js"))  return "shared-theme";
                    if (id.includes("/js/cellTemplate")) return "shared-celltpl";
                },
                // 出力ファイル名にハッシュを付けて長期キャッシュ可能に
                entryFileNames: "assets/[name]-[hash].js",
                chunkFileNames: "assets/[name]-[hash].js",
                assetFileNames: "assets/[name]-[hash][extname]",
            },
        },
    },

    // 外部 CDN (Firebase / unpkg) は import 文の中でフル URL 指定なので、
    // Vite は自動的に external 扱いとし、bundle に取り込もうとしない。
    // (これにより既存コードを変更せずに動作する)

    // 大きめのチャンク警告のしきい値を緩める (Firebase 等は元々大きい)
    // ※ 1000KB を超えると黄色警告だが、エラーにはならない
    build_chunkSizeWarningLimit: 1500,
});
