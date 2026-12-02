# デプロイ・ビルド・デバッグ手順書

本ドキュメントでは、ワールドトリガー再現アドオン（`wt_addon`）のローカル開発環境へのデプロイ、配布用 `.mcaddon` パッケージの作成、Bedrock Dedicated Server (BDS) への配置、および VS Code でのデバッグ手順をまとめます。

---

## 1. 前提条件

- **Node.js**（プロジェクトルートで `npm install` 済みであること）
- **Minecraft: Bedrock Edition**（Windows 版 / Preview 版 / または Bedrock Dedicated Server）
- （デバッグを行う場合）VS Code 拡張機能 **Minecraft Bedrock Edition Debugger**（`mojang-studios.minecraft-debugger`）

初回のみ依存パッケージをインストールします。

```powershell
npm install
```

---

## 2. デプロイ方式の早見表

| 用途 | 実行コマンド | 出力 / デプロイ先 |
| --- | --- | --- |
| ローカル開発（単発デプロイ） | `npm run deploy` | `<com.mojang>/development_behavior_packs/wt_addon` |
| ローカル開発（Preview 版） | `npm run deploy:preview` | Preview の `<com.mojang>/development_behavior_packs/wt_addon` |
| ローカル開発（変更監視・自動反映） | `npm run dev` | ファイル保存ごとに自動ビルド＆自動デプロイ |
| 配布 / 他端末インポート用 | `npm run package` | `dist/wt_addon_v<version>.mcaddon` |
| ビルド成果物の削除 | `npm run clean` | `behavior_packs/wt_addon/scripts/` と `dist/` を削除 |

> **補足**: Behavior Pack と対になる `resource_packs/wt_addon/manifest.json` も同期管理されており、上記すべてのコマンドでリソースパックも自動的にデプロイ／`.mcaddon` に同梱されます。

---

## 3. ローカルの Minecraft Bedrock へデプロイ（開発向け）

### 3.1 デプロイ先（`com.mojang`）の解決ルール

デプロイスクリプト（`tools/paths.mjs`）は以下の優先順位で Minecraft の `com.mojang` フォルダを自動検出します。

1. CLI 引数 `--target "<path>"`
2. 環境変数 `MINECRAFT_COM_MOJANG_DIR`（プロジェクトルートの `.env` / `.env.local` も自動読み込み）
3. Windows 標準インストール先（自動検出）
   - **通常版（GDK / 1.21.120+・26.x 以降）**:
     `%APPDATA%\Minecraft Bedrock\Users\Shared\games\com.mojang`
   - **通常版（旧 UWP）**:
     `%LOCALAPPDATA%\Packages\Microsoft.MinecraftUWP_8wekyb3d8bbwe\LocalState\games\com.mojang`
   - **Preview 版（`--preview` 指定時）**:
     `%APPDATA%\Minecraft Bedrock Preview\Users\Shared\games\com.mojang`（または旧 UWP Beta）

自動検出できない環境や別のパスに出力したい場合は、`.env.example` を `.env` にコピーしてパスを設定してください。

```dotenv
MINECRAFT_COM_MOJANG_DIR=C:\Users\<ユーザー名>\AppData\Roaming\Minecraft Bedrock\Users\Shared\games\com.mojang
```

### 3.2 デプロイ実行

```powershell
# 型チェック + ビルド + バージョン自動インクリメント + ローカルデプロイ（通常版）
npm run deploy

# Preview 版へデプロイする場合
npm run deploy:preview

# パスを直接指定してデプロイする場合
node tools/build.mjs --check --deploy --target "C:\path\to\com.mojang"
```

#### バージョン番号の自動インクリメント仕様

`deploy` / `deploy:preview` / `dev` / `package` を実行すると、デプロイ・パッケージ生成前に `behavior_packs/wt_addon/manifest.json`（および存在する場合は `resource_packs/wt_addon/manifest.json`）の以下が自動でインクリメントされます（デフォルトはパッチ番号 `+1`、例: `[0, 1, 0]` → `[0, 1, 1]`）。

- `header.version`
- `modules[].version`
- BP / RP 間の `dependencies[].version`（UUID 一致分）

※デプロイ先が見つからないなどエラー時はバージョンを更新しません。

増分レベルを変更・抑止したい場合はオプションを指定できます。

```powershell
# マイナーバージョンを上げる（例: 0.1.3 -> 0.2.0）
npm run deploy -- --bump minor

# メジャーバージョンを上げる（例: 0.2.0 -> 1.0.0）
npm run deploy -- --bump major

# バージョンを上げずにデプロイする
npm run deploy -- --no-bump
```

開発中は変更監視モードを使うと、TypeScript や JSON（`manifest.json`, `items/`, `entities/` 等）を保存するたびに自動で再ビルド＆再デプロイされます。

```powershell
# 通常版向けウォッチ＆自動デプロイ
npm run dev

# Preview 版向けウォッチ＆自動デプロイ
npm run dev:preview
```

> **デプロイ時の除外ファイル**: `behavior_packs/wt_addon/src/`（TypeScript ソース）および `*.js.map` は自動的に除外され、実行に必要な `manifest.json` / `scripts/main.js` / データ定義のみがクリーンコピーされます。

### 3.3 Minecraft 側での有効化手順

1. Minecraft Bedrock を起動し、テスト用ワールドを新規作成（または既存ワールドを編集）。
2. **ビヘイビアパック** → **利用可能** から **World Trigger Battle Addon** を選択して **有効化**。
3. （推奨）**設定** → **クリエイター** で以下を ON にしておくとスクリプトエラーを即座に確認できます。
   - **コンテンツログ GUI を有効にする**
   - **コンテンツログ ファイルを有効にする**
4. ワールドに入場し、チャット欄に **`BORDER HQ-OS 接続完了`** が表示されることを確認します。

### 3.4 修正後のリロードルール

- **TypeScript（`src/`）のみ変更した場合**:
  再デプロイ後、Minecraft 内のチャット欄で `/reload` を実行するだけで即座に反映されます。
- **`manifest.json`・`items/`・`entities/` 等を変更した場合**:
  `/reload` では再読み込みされないため、一度ワールドを保存して終了し、再入場してください。

---

## 4. `.mcaddon` パッケージの作成とインポート（配布・実機検証向け）

### 4.1 パッケージの生成

```powershell
npm run package
```

実行すると以下が一括で行われます。

1. TypeScript 型チェック（`tsc --noEmit`）
2. 本番ビルド（ソースマップ出力なし）
3. `manifest.json` のパッチバージョンを自動インクリメント（`--no-bump` で抑止、`--bump minor` / `--bump major` で桁指定可能）
4. `dist/wt_addon_v<version>.mcaddon` の生成（ZIP 内のパスはすべて POSIX `/` 区切り・UTF-8 で出力されるため、Windows / Android / iOS すべてで安全にインポート可能）

出力先ファイル名を任意に指定したい場合は `--out` を使用します。

```powershell
node tools/package.mjs --out "dist/wt_addon_release.mcaddon"
```

### 4.2 バージョン番号の調整

通常は `deploy` / `package` 実行時にパッチバージョンが自動インクリメントされます。マイナー／メジャーを上げたい場合は `--bump minor` / `--bump major` を指定してください（`manifest.json` の `header.version` と `modules[].version` が同期更新され、`.mcaddon` のファイル名にも自動反映されます）。

### 4.3 端末へのインポート

- **Windows**: 生成された `dist/wt_addon_v<version>.mcaddon` をダブルクリックすると Minecraft Bedrock が起動し、自動でインポートされます。
- **iOS / Android**: `.mcaddon` ファイルを端末に転送し、ファイルアプリから Minecraft で開きます。
- インポート後、対象ワールドの **ビヘイビアパック** 設定から有効化してください。

> **注意**: ローカル開発用の `development_behavior_packs/wt_addon` に同じ UUID のパックが残っている場合、重複して表示されたり開発版が優先されることがあります。`.mcaddon` のインポート動作を検証する際は、`development_behavior_packs/wt_addon` を一時退避または削除してください。

---

## 5. Bedrock Dedicated Server (BDS) へのデプロイ

BDS に配置する場合は、BDS のルートディレクトリ（`development_behavior_packs` がある階層）を `--target` に指定してデプロイできます。

```powershell
node tools/build.mjs --check --deploy --target "C:\path\to\bedrock-server"
```

その後、ワールド設定ファイル `worlds/<ワールド名>/world_behavior_packs.json` および `worlds/<ワールド名>/world_resource_packs.json` にそれぞれ以下を追記し、サーバーを再起動してください（`version` は両方の `manifest.json` の `header.version` と一致させます）。

`world_behavior_packs.json`:
```json
[
  {
    "pack_id": "2b701c79-3a92-4ad1-aaff-8f79a7e1d20b",
    "version": [0, 1, 12]
  }
]
```

`world_resource_packs.json`:
```json
[
  {
    "pack_id": "2bc1153c-bcc7-4573-ab6d-d205923b7bae",
    "version": [0, 1, 12]
  }
]
```

---

## 6. VS Code でのブレークポイントデバッグ手順

1. VS Code で推奨拡張機能 **Minecraft Bedrock Edition Debugger**（`mojang-studios.minecraft-debugger`）をインストールします。
2. `behavior_packs/wt_addon/src/` 配下の `.ts` ファイルにブレークポイントを設定します。
3. VS Code の「実行とデバッグ」パネルから以下を選択して起動します（起動前に自動でビルド＆デプロイされます）。
   - 通常版: **Debug with Minecraft (Listen :19144)**
   - Preview 版: **Debug with Minecraft Preview (Listen :19144)**
4. Minecraft のワールドに入り、チャット欄で以下を実行して VS Code に接続します。
   ```text
   /script debugger connect localhost 19144
   ```
5. 接続成功後、ブレークポイントでの停止・変数ウォッチ・ステップ実行が可能です。

---

## 7. トラブルシューティング

### `com.mojang ディレクトリを自動検出できませんでした` と表示される
- Minecraft Bedrock を一度も起動していない場合、フォルダが未作成のことがあります。一度ゲームを起動してから再実行してください。
- それでも検出されない場合は、エクスプローラーで `%APPDATA%\Minecraft Bedrock\Users\Shared\games\com.mojang` を確認し、`.env` の `MINECRAFT_COM_MOJANG_DIR` に実パスを設定してください。

### ワールド読み込み時にスクリプトモジュール依存エラーが出る
- `behavior_packs/wt_addon/manifest.json` は現在 `@minecraft/server` `2.11.0` / `@minecraft/server-ui` `2.3.0` を指定しています。
- 使用中の Minecraft クライアントがより古いバージョンの場合は、クライアントが対応するバージョンへ `manifest.json` の `dependencies` と `package.json` の型定義バージョンを合わせてください。

### デバッガが `localhost 19144` に接続できない
- VS Code 側で **Debug with Minecraft (Listen :19144)** が起動中か確認してください。
- 旧 UWP 版 Minecraft を利用している場合、Windows のループバック制限の解除が必要です（管理者 PowerShell で実行）:
  ```powershell
  CheckNetIsolation LoopbackExempt -a -n="Microsoft.MinecraftUWP_8wekyb3d8bbwe"
  ```
