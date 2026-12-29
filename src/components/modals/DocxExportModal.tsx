import React, { useState } from 'react';
import { FileDown, Loader2, X } from 'lucide-react';
import type { DocxExportOptions, SongProject } from '../../types/song';
import { exportSongAsDocx } from '../../lib/export/docxExport';

interface DocxExportModalProps {
  song: SongProject;
  onClose: () => void;
  onExported: (message: string) => void;
}

export const DocxExportModal: React.FC<DocxExportModalProps> = ({
  song,
  onClose,
  onExported,
}) => {
  const [options, setOptions] = useState<DocxExportOptions>({
    includeMeta: true,
    includeSections: true,
    includeRuby: true,
    includeChords: false,
    includeAnnotations: false,
  });
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (key: keyof DocxExportOptions) => {
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleExport = async () => {
    setExporting(true);
    setError(null);
    try {
      await exportSongAsDocx(song, options);
      onExported(`已导出 Word 文档：${song.title || 'untitled'}.docx`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Word 导出失败');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-[#181B24] border border-[#2F3547] shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#262A36] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileDown className="w-4 h-4 text-[#7C8CF8]" />
            <h2 className="text-sm font-semibold text-[#F1F3F9]">
              导出 Word 文档 (.docx)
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
          <p className="text-xs text-[#8C95A8] leading-relaxed">
            读音标注采用<strong className="text-[#D5D9E4] font-medium">小号浅色双行对齐排版</strong>并启用
            <code className="mx-1 px-1 py-0.5 rounded bg-[#0D0E12] text-[#A5B4FC] font-mono-num text-[11px]">
              keepNext
            </code>
            防跨页拆散，确保在 Word / WPS 中 100% 稳定打开与二次编辑。
          </p>

          <div className="space-y-2 pt-1">
            <CheckRow
              checked={options.includeMeta}
              onChange={() => toggle('includeMeta')}
              title="顶部歌曲信息"
              desc="歌名、调性（含移调）、BPM 与和弦进行汇总"
            />
            <CheckRow
              checked={options.includeSections}
              onChange={() => toggle('includeSections')}
              title="段落标签"
              desc="如 [Verse 1]、[Pre-Chorus]、[Chorus]"
            />
            <CheckRow
              checked={options.includeRuby}
              onChange={() => toggle('includeRuby')}
              title="读音标注（双行排版）"
              desc="将平假名 / 罗马音及已手动锁定的自定义读音置于歌词正上方"
            />
            <CheckRow
              checked={options.includeChords}
              onChange={() => toggle('includeChords')}
              title="包含和弦标记"
              desc="输出行首及词上挂载的和弦符号"
            />
            <CheckRow
              checked={options.includeAnnotations}
              onChange={() => toggle('includeAnnotations')}
              title="包含中文意译 / 批注行"
              desc="在每句歌词下方附带浅灰斜体备注"
            />
          </div>

          {error && (
            <div className="text-xs text-[#FCA5A5] bg-[#7F1D1D]/25 border border-[#EF4444]/40 rounded-lg px-3 py-2">
              {error}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-[#13151C] border-t border-[#262A36] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs text-[#9CA3B5] hover:text-white hover:bg-[#222633] transition-colors"
          >
            取消
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport()}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#7C8CF8] hover:bg-[#6D7EF5] text-[#0D0E12] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileDown className="w-3.5 h-3.5" />
            )}
            <span>{exporting ? '生成中...' : '生成并下载 .docx'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

interface CheckRowProps {
  checked: boolean;
  onChange: () => void;
  title: string;
  desc: string;
}

const CheckRow: React.FC<CheckRowProps> = ({ checked, onChange, title, desc }) => (
  <label className="flex items-start gap-3 p-2.5 rounded-lg bg-[#13151C] hover:bg-[#1D212D] border border-[#252A38] cursor-pointer transition-colors">
    <input
      type="checkbox"
      checked={checked}
      onChange={onChange}
      className="mt-0.5 accent-[#7C8CF8] w-4 h-4 rounded cursor-pointer"
    />
    <div className="min-w-0">
      <div className="text-xs font-medium text-[#E8EAF0]">{title}</div>
      <div className="text-[11px] text-[#7B8396] mt-0.5">{desc}</div>
    </div>
  </label>
);
