# TabSync — DAW Synchronized TAB Studio

Cubase をはじめとする DAW の再生・シーク・ループ・テンポ変更と高精度に同期する、Cubase 風ダークスタジオ UI のデスクトップ TAB ソフトです。

## 主な特徴 (Phase 1)

- **軽量 VST3 ブリッジ (`TabSyncBridge.vst3`)**
  - Rust (`nih-plug`) 製・ロックフリー設計・音声スルー（ゼロ遅延）。
  - Cubase の `ProcessContext` から PPQ（音楽的拍位置）・BPM・拍子・小節番号・サイクル（ループ）範囲を 125Hz + 状態変化時即時で `127.0.0.1:39281` (UDP) へ送信。
- **対応 TAB フォーマット**
  - **Guitar Pro**: `.gp3`, `.gp4`, `.gp5`, `.gpx` (GP6), `.gp` (GP7/8)
  - **TuxGuitar**: `.tg` (v1.2 / v1.3 / v1.5 バイナリ & v2.0 ZIP/XML)
  - **その他**: MusicXML (`.xml`, `.mxl`), alphaTex (`.atex`, `.alphatex`)
- **高精度同期エンジン (`SyncEngine`)**
  - 音楽的位置（PPQ）基準の同期により、曲中のテンポ変化や変拍子（4/4 → 7/8 等）に完全追従。
  - リピート記号・1番/2番カッコをリニアタイムラインへ展開して DAW と同期（ON/OFF 切替可）。
  - カウントイン用の「TAB開始小節 (DAW Bar)」・拍オフセット・ms 遅延補正を曲ファイルごとに自動保存。
  - 60fps スムーズカーソル補間・自動スクロール・Cubase サイクル範囲のオレンジハイライト表示。
  - Cubase 未接続時でも動作確認・単体練習ができる **DAW シミュレータ** と **内蔵シンセ (SoundFont)** モードを搭載。

## ビルド・起動方法

### 1. VST3 ブリッジプラグインをビルド & Cubase へインストール
管理者権限の PowerShell で実行すると `C:\Program Files\Common Files\VST3\TabSyncBridge.vst3` に配置されます。

```powershell
.\scripts\install-vst3.ps1 -Install
```

その後、Cubase の Stereo Out または任意のトラックのインサートに **TabSync Bridge** を挿してください。

### 2. TabSync デスクトップアプリを起動 (開発モード)

```powershell
cd apps\desktop
npm install
npm run tauri dev
```

### 3. デスクトップアプリのリリースビルド

```powershell
cd apps\desktop
npm run tauri build
```

## テスト実行

```powershell
# Rust 共有プロトコル単体テスト
cargo test -p tabsync-protocol

# SyncEngine & TuxGuitar (.tg) パーサー単体テスト
cd apps\desktop
npm test
```
