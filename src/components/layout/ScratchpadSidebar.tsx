import React, { useState } from 'react';
import {
  ArrowLeftToLine,
  Copy,
  Lightbulb,
  Plus,
  Trash2,
  Check,
  X,
} from 'lucide-react';
import { createId, type ScratchNote } from '../../types/song';

interface ScratchpadSidebarProps {
  notes: ScratchNote[];
  onAddNote: (note: ScratchNote) => void;
  onUpdateNote: (id: string, content: string) => void;
  onDeleteNote: (id: string) => void;
  onInsertToLyric: (text: string) => void;
  onClose?: () => void;
}

const TAG_OPTIONS = ['意象', '半句好词', '副歌备选', '废稿'];

const TAG_COLORS: Record<string, string> = {
  意象: 'bg-[#7C8CF8]/15 text-[#A5B4FC] border-[#7C8CF8]/30',
  半句好词: 'bg-[#E5A952]/15 text-[#F3C87D] border-[#E5A952]/30',
  副歌备选: 'bg-[#34D399]/15 text-[#6EE7B7] border-[#34D399]/30',
  废稿: 'bg-[#94A3B8]/15 text-[#CBD5E1] border-[#94A3B8]/25',
};

export const ScratchpadSidebar: React.FC<ScratchpadSidebarProps> = ({
  notes,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
  onInsertToLyric,
  onClose,
}) => {
  const [draft, setDraft] = useState('');
  const [tag, setTag] = useState(TAG_OPTIONS[0]);
  const [filterTag, setFilterTag] = useState<string>('全部');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleAdd = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    onAddNote({
      id: createId('note'),
      content: trimmed,
      tag,
      createdAt: Date.now(),
    });
    setDraft('');
  };

  const handleCopy = async (note: ScratchNote) => {
    try {
      await navigator.clipboard.writeText(note.content);
      setCopiedId(note.id);
      window.setTimeout(() => setCopiedId(null), 1200);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  const visibleNotes =
    filterTag === '全部' ? notes : notes.filter((n) => n.tag === filterTag);

  return (
    <aside className="w-[min(86vw,296px)] lg:w-72 shrink-0 h-full bg-[#14161C] border-l border-[#262A36] flex flex-col safe-drawer-top safe-bottom shadow-2xl lg:shadow-none">
      {/* Header */}
      <div className="h-12 px-3.5 border-b border-[#262A36] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <Lightbulb className="w-4 h-4 text-[#E5A952]" />
          <span className="text-[13px] font-semibold text-[#E8EAF0]">
            灵感碎片箱
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono-num text-[#666E82]">
            {notes.length} 条
          </span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="关闭碎片箱"
              className="lg:hidden p-1 rounded-md text-[#7B8396] hover:text-white hover:bg-[#222631]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Quick Capture Composer */}
      <div className="p-3 border-b border-[#262A36] space-y-2 bg-[#111319]">
        <div className="flex items-center gap-1 flex-wrap">
          {TAG_OPTIONS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTag(t)}
              className={`px-2 py-0.5 rounded text-[10px] border transition-colors ${
                tag === t
                  ? TAG_COLORS[t]
                  : 'border-[#262A36] text-[#7B8396] hover:text-[#C4CAD8]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <textarea
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              handleAdd();
            }
          }}
          placeholder="记下零散意象词、半句好词或淘汰句… (Ctrl+Enter 存入)"
          className="w-full resize-none bg-[#181B23] border border-[#2A2F3D] focus:border-[#7C8CF8]/55 rounded-lg p-2.5 text-xs text-[#E8EAF0] placeholder-[#5B6378] leading-relaxed focus:outline-none font-lyric"
        />

        <button
          type="button"
          onClick={handleAdd}
          disabled={!draft.trim()}
          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-medium bg-[#222631] hover:bg-[#2B3040] disabled:opacity-45 text-[#E8EAF0] border border-[#323848] transition-colors"
        >
          <Plus className="w-3.5 h-3.5 text-[#E5A952]" />
          存入碎片箱
        </button>
      </div>

      {/* Filter Bar */}
      <div className="px-3 py-2 border-b border-[#262A36] flex items-center gap-1 overflow-x-auto">
        {['全部', ...TAG_OPTIONS].map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setFilterTag(t)}
            className={`px-2 py-0.5 rounded text-[10px] shrink-0 transition-colors ${
              filterTag === t
                ? 'bg-[#242938] text-[#E8EAF0] font-medium'
                : 'text-[#7B8396] hover:text-[#C4CAD8]'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Notes List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {visibleNotes.map((note) => (
          <div
            key={note.id}
            className="group rounded-lg bg-[#1B1E26] border border-[#262A36] hover:border-[#343A4A] p-2.5 transition-colors"
          >
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded border leading-none ${
                  TAG_COLORS[note.tag] ?? TAG_COLORS.废稿
                }`}
              >
                {note.tag}
              </span>
              <div className="flex items-center gap-0.5 opacity-60 group-hover:opacity-100 transition-opacity">
                <button
                  type="button"
                  onClick={() => onInsertToLyric(note.content)}
                  title="作为新行插入到最后一个段落"
                  className="p-1 rounded text-[#8C95A8] hover:text-[#E5A952] hover:bg-[#262A36]"
                >
                  <ArrowLeftToLine className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy(note)}
                  title="复制内容"
                  className="p-1 rounded text-[#8C95A8] hover:text-[#E8EAF0] hover:bg-[#262A36]"
                >
                  {copiedId === note.id ? (
                    <Check className="w-3 h-3 text-[#4ADE80]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteNote(note.id)}
                  title="删除"
                  className="p-1 rounded text-[#8C95A8] hover:text-[#F87171] hover:bg-[#262A36]"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>

            <textarea
              value={note.content}
              onChange={(e) => onUpdateNote(note.id, e.target.value)}
              rows={Math.min(6, Math.max(2, note.content.split('\n').length + 1))}
              className="w-full resize-none bg-transparent text-xs text-[#D5D9E4] leading-relaxed focus:outline-none font-lyric"
            />
          </div>
        ))}

        {visibleNotes.length === 0 && (
          <div className="text-center py-10 px-4 text-xs text-[#666E82] leading-relaxed">
            碎片箱空空如也。
            <br />
            深夜闪过的意象、淘汰句都可以先丢在这里，不污染主词区。
          </div>
        )}
      </div>
    </aside>
  );
};
