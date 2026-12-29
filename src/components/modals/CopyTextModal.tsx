import React, { useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import type { SongProject } from '../../types/song';
import { buildPlainTextLyrics } from '../../lib/export/textExport';

interface CopyTextModalProps {
  song: SongProject;
  onClose: () => void;
  onCopied: (message: string) => void;
}

export const CopyTextModal: React.FC<CopyTextModalProps> = ({
  song,
  onClose,
  onCopied,
}) => {
  const [includeChords, setIncludeChords] = useState(false);
  const [includeHeader, setIncludeHeader] = useState(false);
  const [copied, setCopied] = useState(false);

  const preview = buildPlainTextLyrics(song, { includeChords, includeHeader });

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(preview);
      setCopied(true);
      onCopied('已复制标准段落纯文本歌词到剪贴板');
      window.setTimeout(() => {
        onClose();
      }, 500);
    } catch {
      // Fallback selection copy
      const ta = document.createElement('textarea');
      ta.value = preview;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      onCopied('已复制纯文本歌词到剪贴板');
      window.setTimeout(() => onClose(), 500);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl bg-[#181B24] border border-[#2F3547] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-[#262A36] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Copy className="w-4 h-4 text-[#E5A952]" />
            <h2 className="text-sm font-semibold text-[#F1F3F9]">
              复制纯文本 / Suno 歌词
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[#7B8396] hover:text-white hover:bg-[#262B3A]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <div className="flex items-center gap-4 text-xs text-[#C4CAD8]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeChords}
                onChange={() => setIncludeChords((v) => !v)}
                className="accent-[#E5A952] w-3.5 h-3.5"
              />
              附带和弦标记
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeHeader}
                onChange={() => setIncludeHeader((v) => !v)}
                className="accent-[#E5A952] w-3.5 h-3.5"
              />
              包含歌名 / 调性 / BPM 头部信息
            </label>
          </div>

          <pre className="w-full max-h-72 overflow-y-auto rounded-xl bg-[#0D0E12] border border-[#262A36] p-3.5 text-xs font-lyric text-[#D5D9E4] whitespace-pre-wrap leading-relaxed">
            {preview || '（当前尚无歌词内容）'}
          </pre>
        </div>

        <div className="px-5 py-3.5 bg-[#13151C] border-t border-[#262A36] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs text-[#9CA3B5] hover:text-white hover:bg-[#222633]"
          >
            关闭
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#E5A952] hover:bg-[#DCA043] text-[#0D0E12] transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? '已复制' : '一键复制'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
