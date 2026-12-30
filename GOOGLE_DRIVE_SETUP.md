# CornerLab v2 — Google ドライブ同期セットアップ手順

PC とスマホの両方から同じ保存セッション・編集済みルート・規定設定へアクセス・編集するための設定手順です。
**`drive.file` スコープ**を使用するため、CornerLab 自身が作成した専用ファイル（`cornerlab_sync_v2.json`）のみにアクセスします。

---

## 1. スマホからも使える HTTPS 公開先を用意する（重要）

> Google OAuth 2.0 はセキュリティ仕様上、`http://192.168.x.x:5179` のような LAN IP を許可しません。
> スマホと PC で同じ Google ドライブ同期を使うには、無料の HTTPS 静的ホスティング（**GitHub Pages** 等）へ公開します。

同梱の `.github/workflows/deploy-pages.yml` をそのまま使えば、GitHub リポジトリへ Push → **Settings → Pages → Source: GitHub Actions** に切り替えるだけで `https://<ユーザー名>.github.io/<リポジトリ名>/` が自動配信されます。

（任意）GitHub リポジトリの **Settings → Secrets and variables → Actions → Variables** に `VITE_GOOGLE_CLIENT_ID` を登録すると、PC・スマホのどちらでも Client ID の手入力なしで即ログインできます。

---

## 2. Google Cloud で無料の OAuth 2.0 Web Client ID を発行する

1. [Google Cloud Console](https://console.cloud.google.com/) で新規プロジェクトを作成（例：`CornerLab`）
2. **APIとサービス → ライブラリ** で **Google Drive API** を検索し **有効にする**
3. **APIとサービス → OAuth 同意画面** を開き、以下を設定：
   - User Type：**外部**
   - アプリ名：`CornerLab`
   - スコープ：`https://www.googleapis.com/auth/drive.file`
   - テストユーザー：**自分の Google アカウント**を追加（公開審査なしで使えます）
4. **APIとサービス → 認証情報 → 認証情報を作成 → OAuth クライアント ID**：
   - アプリケーションの種類：**ウェブ アプリケーション**
   - **承認済みの JavaScript 生成元** に次を追加：
     - `http://127.0.0.1:5179`
     - `http://localhost:5179`
     - `https://<ユーザー名>.github.io`（スマホ・PC共通の公開オリジン）
5. 発行された `xxxx.apps.googleusercontent.com` の **Client ID** をコピー

---

## 3. CornerLab アプリ側で接続する

1. CornerLab の **LOGS** タブ → **「Google ドライブ同期」** パネルを開く
2. Client ID を貼り付けて **「Googleで接続」** をタップ
3. Google アカウントを選択して許可すると、`cornerlab_sync_v2.json` がマイドライブに作成／同期されます
4. **「保存・削除時に自動同期」** がオンの場合、セッション保存・削除・規定保存のたびに自動マージ同期されます（タイムスタンプが新しい方を優先、削除済みIDはトゥームストーン管理で復活防止）。

---

## セキュリティ設計メモ
- アクセストークンは **メモリ上のみ保持** し、`localStorage` やソースコードには保存しません。
- Client ID は公開識別子（秘密鍵ではない）ですが、承認済みオリジン外からは悪用できません。
- ブラウザで使う **手動JSON書出／読込** も引き続き併用可能です。
