# Daily Murmurs

デイリーノートの見出しの下に書いたメモを、サイドバーのタイムラインで読み書きする Obsidian プラグインです。

## ダウンロードと入れ方

まだ Obsidian の公式コミュニティプラグイン一覧には登録されていないので、手動で入れます。

1. [最新のリリース](https://github.com/djin-3/daily-murmurs/releases/latest)を開き、Assets にある `daily-murmurs.zip` をダウンロードします。リリースにある「Source code」はリポジトリ一式で、プラグインではありません。
2. 保管庫の `.obsidian/plugins/` に `daily-murmurs` フォルダを作り、zip をその中に展開します。zip の中身はフォルダなしの `main.js`・`manifest.json`・`styles.css` の 3 ファイルで、リリースには同じものが 1 つずつも置いてあるので、3 ファイルを直接置いてもかまいません。
3. 更新するときは 3 ファイルを上書きします。設定の `data.json` は上書きしないでください。
4. Obsidian を再起動し、設定のコミュニティプラグインで **Daily Murmurs** を有効にします。

BRAT など、GitHub のリリースからこの 3 ファイルを取得するツールでも入れられます。

### Download and install (English)

Daily Murmurs is not yet listed in Obsidian's Community Plugins directory. Download `daily-murmurs.zip` from the [latest release](https://github.com/djin-3/daily-murmurs/releases/latest) and unzip it into `<your vault>/.obsidian/plugins/daily-murmurs/` (create the folder first; the zip holds `main.js`, `manifest.json` and `styles.css` with no folder). When updating, overwrite those three files but keep `data.json`, which holds your settings. Then restart Obsidian and enable **Daily Murmurs** in Community Plugins. The release's "Source code" archives are the repository, not the plugin. BRAT also works.

このソースは、失われた TypeScript の元ファイルの代わりに、配布していた 0.5.0 の `main.js` から書き起こしたものです。挙動は 0.5.0 と同じになるように書いています。

## できること

- サイドバーから今日のデイリーノートへメモを投稿する（時刻つき、タスクとしても投稿可）
- 過去のメモをタイムラインで読む、検索する（`#タグ` と語句）
- メモを編集する、タスクの完了を切り替える
- メモを削除する（設定で、削除ノートへ日付つきで書き残すこともできる）
- 画像を貼り付け・ドロップで添付する

ノートの書き換えは Obsidian の Vault / FileManager API だけで行い、外部への通信はしません。

## ファイル構成

| ファイル | 中身 |
| --- | --- |
| `src/main.ts` | プラグイン本体（起動、インデックス、投稿・編集・削除） |
| `src/view.ts` | サイドバーのビュー |
| `src/settings.ts` | 設定と設定画面 |
| `src/dateFormat.ts` | 日付の書式と読み取り |
| `src/dailyNote.ts` | デイリーノートの場所の解決と作成（Templater 対応） |
| `src/timeFormat.ts` | 設定した時刻の形式と HH:mm でメモの時刻を読み戻す |
| `src/tags.ts` | タグの解析、検索、タグ候補の並べ方 |
| `src/memoIndex.ts` | メモのインデックスと表示件数 |
| `src/noteText.ts` | 改行を保ったままの行操作 |
| `src/memoParse.ts` | メモの読み取り |
| `src/memoWrite.ts` | メモの追加・書き換え・削除 |
| `src/scan.ts` | デイリーノートの段階スキャン |
| `src/pendingChanges.ts` | 変更されたファイルの待ち行列 |
| `src/tagSuggest.ts` | タグ候補のポップアップ |
| `src/tagLinks.ts` | 本文中のタグをボタンにする |
| `src/viewLogic.ts` | ビューの小さな判定 |
| `src/deleteModal.ts` | 削除の確認 |
| `src/types.ts` | 共通の型 |

## ビルド

```
npm install
npm run build
```

`main.js`、`manifest.json`、`styles.css` を Vault の `.obsidian/plugins/daily-murmurs/` に置くと使えます。
