import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// Service Worker のキャッシュ名にビルドごとの版番号を刻む。
// GitHub Pages 更新後にスマホで古い画面が残る問題（旧ゆるたすくで発生）への対策で、
// デプロイのたびに sw.js の中身が必ず変わる＝ブラウザが SW を更新として扱うことを保証する。
function stampServiceWorkerVersion(): Plugin {
  let outDir = "dist";
  return {
    name: "stamp-service-worker-version",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    writeBundle(options, bundle) {
      const swPath = resolve(options.dir ?? outDir, "sw.js");
      const source = readFileSync(swPath, "utf8");
      const version = new Date().toISOString().replace(/[-:.TZ]/g, "");
      const assets = Object.values(bundle).map((item) => `./${item.fileName}`).filter((name) => /\.(?:js|css)$/.test(name));
      writeFileSync(swPath, source.replaceAll("__BUILD_VERSION__", version).replace("/* __BUILD_ASSETS__ */ []", JSON.stringify(assets)));
    },
  };
}

const OLD_PUBLIC_URL = "https://kirokubox.github.io/calendar-app/";

/**
 * 公開先ごとの差し替え（v1.8.0）。OGPのURL・manifestの id/start_url/scope・Cloudflare Web Analytics の計測タグ。
 * 計測のトークンは公開先ごとに違うので、環境変数 VITE_CF_BEACON_TOKEN から入れる（無ければ計測タグを入れない）
 */
function publicAppMetadata(appBase: string, publicUrl: string, beaconToken: string): Plugin {
  let outDir = "dist";
  return {
    name: "public-app-metadata",
    configResolved(config) { outDir = config.build.outDir; },
    transformIndexHtml(html) {
      const beacon = beaconToken
        ? `<!-- Cloudflare Web Analytics --><script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "${beaconToken}"}'></script><!-- End Cloudflare Web Analytics -->`
        : "";
      return html.replaceAll(OLD_PUBLIC_URL, publicUrl).replace("<!-- __CF_BEACON__ -->", beacon);
    },
    writeBundle(options) {
      const manifestPath = resolve(options.dir ?? outDir, "manifest.webmanifest");
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      manifest.id = `${appBase}?app=kiroku-calendar`;
      manifest.start_url = appBase;
      manifest.scope = appBase;
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}
`);
    },
  };
}

// ビルドは3つ（v1.8.0）。
//   npm run build        … 開発・確認用（/calendar-app/。計測なし）
//   npm run build:public … 新URL（Cloudflare Pages）。VITE_BASE_PATH=/ と VITE_PUBLIC_ORIGIN が要る（無ければ止める）
//   npm run build:legacy … 旧URL（GitHub Pages）の移行専用画面。設定は .env.legacy
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), "VITE_"), ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("VITE_"))) } as Record<string, string | undefined>;
  if (mode === "public") {
    if (env.VITE_BASE_PATH !== "/" || !env.VITE_PUBLIC_ORIGIN?.startsWith("https://")) {
      // 入れ忘れると資産が /calendar-app/ を指して白い画面になるため、ビルドを止める
      throw new Error("build:public には VITE_BASE_PATH=/ と VITE_PUBLIC_ORIGIN（https://〜）が必要です");
    }
  }
  const appBase = env.VITE_BASE_PATH || "/calendar-app/";
  const publicOrigin = env.VITE_PUBLIC_ORIGIN || "https://kirokubox.github.io";
  const publicUrl = new URL(appBase, publicOrigin).toString();
  return {
    base: appBase,
    // devサーバーのポート。PORT指定があれば従う（複数セッションでのポート衝突回避。本番ビルドには無関係）
    server: { port: Number(process.env.PORT) || 5173 },
    plugins: [react(), stampServiceWorkerVersion(), publicAppMetadata(appBase, publicUrl, env.VITE_CF_BEACON_TOKEN ?? "")],
  };
});
