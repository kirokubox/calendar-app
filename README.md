# キロクカレンダー

**予定と実績を分けて残し、時間の使い方を振り返るカレンダー。** スマホ主体のPWA。

- 公開URL：https://kirokubox.github.io/calendar-app/（GitHub Pages。新URLへ移るまで今までどおり）
- 新URL（準備のみ・未公開）：https://calendar.winter-box.com/（Cloudflare Pages）。移ったあと旧URLは移行専用画面にする
- 要件の正本：`05_開発・Webアプリ/16_カレンダー/166_カレンダー_要件と経緯.md`
- 現在は v0.5.0（日・4日・週・月表示、祝日表示、予定／実績、実績化した予定の残り時間表示、ながら・人・場所、継続中のセッション、マーカー、就寝・起床、閲覧モード、検索、繰り返し予定、振り返り、Googleカレンダー取り込み、JSONバックアップ／復元）

## 画面

- 日表示：0:00〜24:00の時間軸。空きをタップ、または右下の＋で新規作成。実績をタップで閲覧（「編集」で編集）、予定をタップで操作つきの編集
- 日表示：予定・実績、マーカー、ながら・場所の帯を1日の時間軸で表示
- 右下の◆：いまの時刻でマーカー・ながらの開始・就寝／起床を記録する。継続中のセッションは画面上部の帯に出る
- 起動時は週表示（設定で日・4日・週・月を選べる）
- 週表示：7日を横に並べる。祝日は日付見出しを赤字にして短い名前を出す
- 日・週・月の左右スワイプ：表示単位ごとに1日・1週・1か月移動
- 実績は色で塗りつぶし、予定は白地＋色の枠線
- 入力画面：全画面。タイトル、予定／実績、日付と時刻、カテゴリ、細分類、場所、人、同時行動、メモ、写真。保存は下に固定
- 複製（︙）：日付を選んで、同じ内容の新しい記録を作る
- 分割（実績の︙）：1つの実績を、好きな時刻でいくつかに分ける
- 繰り返し予定：設定から追加・編集。終了日まで作る。祝日の除外、カレンダー上の「この予定だけ／この日以降」
- 振り返り：週・月の時間構成、前期間との差、日別推移、ながら・場所・重なり、未確定の予定
- 設定：色カテゴリ、週の始まり、起動時の表示、繰り返し予定、AI用Markdown、Googleカレンダー取り込み、JSONの書き出し／復元、バージョン

## 開発

```
npm install
npm run dev        # http://127.0.0.1:5173/calendar-app/
npm run build      # 型チェック＋本番ビルド（変更後は必ず通す）
npm test           # 純粋ロジックのテスト（node --test）
```

スマホ実機確認（PCと同一Wi-Fi）：`npm.cmd run dev -- --host 0.0.0.0`

## データ保存とバックアップ

- 保存先はブラウザの IndexedDB（DB名 `calendar-app`）。**この端末のブラウザ内だけ**で、サーバー・クラウド・ログイン・自動同期はない
- 起動時に `navigator.storage.persist()` を要求する（ブラウザが自動削除しにくくなる。拒否されても動く）
- ブラウザのデータ消去・端末故障で失われうるため、設定画面の「JSONで書き出す」で定期的にバックアップする（`calendar-backup-YYYY-MM-DD.json`）
- 復元は「JSONから復元」：形式を検証し、件数・期間のプレビューを確認してから読み込む（同じidは上書き、それ以外は追加、色とカテゴリ名の設定は上書き）
- バックアップJSONは個人データ。リポジトリ・`public/` に置かない（`.gitignore` で `calendar-backup-*.json` を除外）

## 公開（v1.8.0〜。ビルドは3つ）

| 命令 | 使い道 | パス |
|---|---|---|
| `npm run build` | 開発・確認用。計測タグなし | `/calendar-app/` |
| `npm run build:public` | 新URL（Cloudflare Pages） | `/` |
| `npm run build:legacy` | 旧URL（GitHub Pages）の移行専用画面（閲覧と書き出しだけ） | `/calendar-app/` |

- 環境変数は Vite の `--mode` で渡す（`cross-env` は使わない）。`build:legacy` の値は `.env.legacy`（秘密の値なし）。
- **Cloudflare Pages の設定**：ビルドの命令 `npm run build:public`、出力先 `dist`、環境変数 `VITE_BASE_PATH=/`・`VITE_PUBLIC_ORIGIN=https://calendar.winter-box.com`・`VITE_CF_BEACON_TOKEN=<新URL用のWeb Analyticsのトークン>`（任意。無ければ計測タグを入れない）、Node 22。
- `build:public` は `VITE_BASE_PATH` が `/` でない、または `VITE_PUBLIC_ORIGIN` が無いと止まる（資産が `/calendar-app/` を指して白い画面になるのを防ぐ）。Git Bash で手元から試すときは `MSYS_NO_PATHCONV=1` を付ける（`/` がパスに化けるため）。
- GitHub Pages（`.github/workflows/deploy.yml`）は、今は `main` への push で `npm run build`（計測のトークンを環境変数で渡す）を公開する。新URLへ移るときに、push で動かない形・`build:legacy` へ切り替える。
- Service Worker はビルドごとに版番号を刻印（`vite.config.ts` のプラグイン）。新しい版を検知したら自動で切り替えてリロードする
- 検索エンジンのインデックスは許可（`robots.txt` は `Allow: /`）
