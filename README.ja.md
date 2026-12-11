# NVCS v0.1 — 分岐直前の自動チェックポイント

[简体中文](README.md) · 日本語 · [English](README.en.md)

NVCS は、マップイベントの選択肢が表示される直前にチェックポイントを自動保存します。復元すると元の選択肢が再表示され、別の項目を選ぶことも、キャンセルすることもできます。

対象は Windows 向け Steam 版 **SEVEN DAYS Strange Locked-Room Life** のビルド **27112487** です。実行環境は **RPGツクールMV 1.6.1** と **NW.js 0.29.0** です。

## 隔離環境で試す

リポジトリのルートで次のコマンドを実行します。パスは実際のゲームインストール先に置き換えてください。ランナーはローカルにインストールされたエンジンと必要なプラグインを使い、テスト用のイベントを生成します。アプリ、設定、セーブデータ、チェックポイントはリポジトリ内の `.sandbox` に作成されます。

~~~powershell
$gameDirectory = 'C:\Path\To\Game'
.\scripts\Run-Sandbox.ps1 -GameDirectory $gameDirectory -Mode Interactive
~~~

1. テストマップで数字キー **1〜6** を押して、イベントを開始します。
2. 選択肢が表示されたら項目を選びます。
3. **Caps Lock と Shift** を押したまま **F6** を押し、一覧から復元する番号を入力します。**N** と **P** でページを切り替えられます。
4. 選択肢が再表示されたら、別の項目を選びます。

`-Instance` で履歴を分けられます。対話モードの既定のインスタンス名は `interactive` です。

## 対応ゲームにインストールする

1. ゲームを終了し、`www/js/plugins.js` をインストール先の外にバックアップします。
2. [NVCS_Core.js](src/NVCS_Core.js) を `www/js/plugins/` にコピーします。
3. `www/js/plugins.js` の `$plugins` 配列の末尾に次の項目を追加します。既存プラグインの順番を維持し、項目間をカンマで区切ります。

~~~json
{"name":"NVCS_Core","status":true,"description":"NVCS v0.1","parameters":{"Enabled":"true"}}
~~~

4. ゲームを起動します。タイトル画面またはマップで、**Caps Lock と Shift** を押したまま **F6** を押すとチェックポイント一覧が開きます。画面切り替え中は切り替えが終わるまで待ちます。

マップで **F7** を押すとイベントが最大10倍速で進み、メッセージも自動で送られます。選択肢や手動入力の画面で停止します。もう一度 F7 を押すことでも停止できます。動画は通常の速度で再生されます。

左右の Alt と Alt を押しながらの入力はゲーム内で無効になります。Ctrl の既存の動作はそのままです。

無効化するには `Enabled` を `"false"` にするか、`status` を `false` にしてゲームを再起動します。復元時はビルド番号とゲームデータのバージョンを確認します。対応する Steam マニフェストを読み取れる場合は、インストール済みのビルドも確認します。

## 保存データと復元

| 保存先 | 内容 |
| --- | --- |
| `www/NVCS/checkpoints/` | 圧縮された状態、イベント実行位置、時刻、親チェックポイント。 |
| `www/NVCS/metadata/choices/` | 選択とキャンセルの履歴、実際に実行された分岐番号。 |
| `.sandbox/<インスタンス>/www/` | 隔離テスト用のアプリとデータ。 |

チェックポイントはローカルに保存され、復元前にチェックサムを検証します。再起動後はタイトル画面から選択肢の直前に戻れます。NVCS から復元した共有進行データは、そのセッション内で独立して扱われます。音量やキー操作などの現在の設定は保持されます。

## テストと対応範囲

~~~powershell
$env:NVCS_GAME_DIR = $gameDirectory
node --test tests/baseline.test.cjs tests/nvcs.test.cjs
.\scripts\Run-Sandbox.ps1 -GameDirectory $gameDirectory -Mode Verify -Instance regression
.\scripts\Run-Sandbox.ps1 -GameDirectory $gameDirectory -Mode Restart -Instance regression
~~~

Node.js テストには 18 以降が必要です。`Restart` には直前の `Verify` と同じインスタンスを指定します。詳細は[テスト報告（中国語）](docs/test-report.md)を参照してください。

v0.1 は標準の選択肢コマンド `102` と、メッセージコマンド `101` に続く選択肢に対応します。数値入力 `103` の復元、再生中の動画や一時的な効果音、乱数生成器の状態、保存対象外のプラグイン内部状態は対応範囲外です。

## ライセンス

NVCS のソースコードと文書は [MIT License](LICENSE) です。ゲーム、エンジン、第三者のプラグインにはそれぞれのライセンスが適用されます。このリポジトリは NVCS とテスト用に作成したデータを収録しています。
