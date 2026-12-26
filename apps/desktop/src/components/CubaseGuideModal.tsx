import React from 'react';
import { X } from 'lucide-react';

interface CubaseGuideModalProps {
  port: number;
  onClose: () => void;
}

export const CubaseGuideModal: React.FC<CubaseGuideModalProps> = ({ port, onClose }) => {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>Cubase VST3ブリッジ接続ガイド</span>
          <button className="studio-btn icon-only" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
        <div className="modal-body">
          <div>
            <span className="step-badge">1</span>
            <strong>TabSyncBridge.vst3 をインストール</strong>
            <p style={{ marginTop: 4, fontSize: 12 }}>
              管理者権限の PowerShell でプロジェクト直下のスクリプトを実行すると、Cubase が読み込む共通
              VST3 フォルダへ自動配置されます。
            </p>
            <div className="modal-code" style={{ marginTop: 6 }}>
              .\scripts\install-vst3.ps1 -Install
            </div>
          </div>

          <div>
            <span className="step-badge">2</span>
            <strong>Cubase のトラックにインサート</strong>
            <p style={{ marginTop: 4, fontSize: 12 }}>
              Cubase を起動（または <code>スタジオ → VSTプラグインマネージャー → 再スキャン</code>）し、
              <strong>Stereo Out（マスタートラック）</strong>または任意のオーディオトラックのインサートに
              <strong>「TabSync Bridge」</strong>（カテゴリ: Tools / Analyzer）を挿します。
              音声信号はゼロ遅延でそのままスルーされます。
            </p>
          </div>

          <div>
            <span className="step-badge">3</span>
            <strong>自動同期スタート！</strong>
            <p style={{ marginTop: 4, fontSize: 12 }}>
              TabSync と Cubase はどちらを先に起動しても UDP ポート{' '}
              <code>127.0.0.1:{port}</code> で自動接続されます。再生・停止・シーク・サイクル（ループ）・
              テンポトラック変化がすべてリアルタイムにTAB譜へ反映されます。
            </p>
          </div>

          <div
            style={{
              padding: '8px 10px',
              background: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              borderRadius: 4,
              fontSize: 11.5,
              color: '#fde68a',
            }}
          >
            <strong>ヒント:</strong> Cubase に2小節のカウントインがある場合は、左インスペクタの
            「TAB開始小節 (DAW Bar)」を <strong>Bar 3</strong> に設定するだけで曲頭がピタッと一致します。
          </div>
        </div>
      </div>
    </div>
  );
};
