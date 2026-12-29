import React, { useRef, useState } from 'react';
import {
  Download,
  FileUp,
  FolderArchive,
  GripVertical,
  ListMusic,
  Mic,
  Music2,
  PanelLeftClose,
  Pencil,
  Plus,
  Trash2,
  Check,
  X,
} from 'lucide-react';
import {
  SECTION_PRESETS,
  type LyricSection,
  type SectionRecording,
  type SongProject,
} from '../../types/song';

interface LeftSidebarProps {
  songs: SongProject[];
  activeSong: SongProject | null;
  recordingsBySection: Record<string, SectionRecording>;
  onSelectSong: (id: string) => void;
  onCreateSong: () => void;
  onRenameSong: (id: string, title: string) => void;
  onDeleteSong: (id: string) => void;
  onExportSongJson: (song: SongProject) => void;
  onExportAllSongsJson: () => void;
  onImportSongFile: (file: File) => void;
  onScrollToSection: (sectionId: string) => void;
  onReorderSections: (fromIndex: number, toIndex: number) => void;
  onCollapse: () => void;
}

const LANG_BADGE: Record<string, { label: string; cls: string }> = {
  ja: { label: 'JA', cls: 'bg-[#7C8CF8]/15 text-[#A5B4FC] border-[#7C8CF8]/30' },
  ko: { label: 'KO', cls: 'bg-[#F472B6]/15 text-[#F9A8D4] border-[#F472B6]/30' },
  'zh-en': { label: '中英', cls: 'bg-[#34D399]/15 text-[#6EE7B7] border-[#34D399]/30' },
};

function getSectionAccent(type: LyricSection['type']): string {
  return SECTION_PRESETS.find((p) => p.type === type)?.color ?? '#94A3B8';
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  songs,
  activeSong,
  recordingsBySection,
  onSelectSong,
  onCreateSong,
  onRenameSong,
  onDeleteSong,
  onExportSongJson,
  onExportAllSongsJson,
  onImportSongFile,
  onScrollToSection,
  onReorderSections,
  onCollapse,
}) => {
  const [editingSongId, setEditingSongId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const startRename = (song: SongProject, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingSongId(song.id);
    setEditingTitle(song.title);
  };

  const commitRename = () => {
    if (editingSongId && editingTitle.trim()) {
      onRenameSong(editingSongId, editingTitle.trim());
    }
    setEditingSongId(null);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onImportSongFile(file);
    }
    e.target.value = '';
  };

  return (
    <aside className="w-[272px] lg:w-64 shrink-0 h-full bg-[#14161C] border-r border-[#262A36] flex flex-col select-none safe-drawer-top safe-bottom shadow-2xl lg:shadow-none">
      {/* Studio Brand Header */}
      <div className="h-12 px-3.5 border-b border-[#262A36] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#7C8CF8]/25 to-[#E5A952]/20 border border-[#7C8CF8]/35 flex items-center justify-center shrink-0">
            <Music2 className="w-3.5 h-3.5 text-[#E5A952]" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold tracking-tight text-[#E8EAF0] leading-none">
              Nocturne
            </div>
            <div className="text-[10px] text-[#6E768A] mt-0.5 tracking-wide">
              LOCAL LYRIC DAW
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onCollapse}
          title="收起左侧栏"
          className="p-1.5 rounded-md text-[#7B8396] hover:text-[#E8EAF0] hover:bg-[#1E222D] transition-colors"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      {/* Songs List */}
      <div className="flex-1 min-h-0 flex flex-col border-b border-[#262A36]">
        <div className="px-3.5 py-2.5 flex items-center justify-between gap-1">
          <span className="text-[11px] font-medium uppercase tracking-wider text-[#7B8396]">
            歌曲工程 ({songs.length})
          </span>
          <div className="flex items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={onExportAllSongsJson}
              title="导出全部工程包（可用于电脑与手机间传文件同步）"
              className="p-1.5 sm:p-1 rounded text-[#8C95A8] hover:text-[#E5A952] hover:bg-[#222631] transition-colors"
            >
              <FolderArchive className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="导入单曲或全库 JSON 备份"
              className="p-1.5 sm:p-1 rounded text-[#8C95A8] hover:text-[#E8EAF0] hover:bg-[#222631] transition-colors"
            >
              <FileUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onCreateSong}
              title="新建歌曲工程"
              className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-[#222631] hover:bg-[#2A2F3D] text-[#E8EAF0] border border-[#323848] transition-colors"
            >
              <Plus className="w-3 h-3 text-[#E5A952]" />
              新建
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-2 space-y-1">
          {songs.map((song) => {
            const isActive = activeSong?.id === song.id;
            const badge = LANG_BADGE[song.language] ?? LANG_BADGE.ja;
            const isEditing = editingSongId === song.id;

            return (
              <div
                key={song.id}
                onClick={() => !isEditing && onSelectSong(song.id)}
                className={`group relative rounded-lg px-2.5 py-2 cursor-pointer transition-all border ${
                  isActive
                    ? 'bg-[#1D212D] border-[#7C8CF8]/40 shadow-sm'
                    : 'bg-transparent border-transparent hover:bg-[#191C24] hover:border-[#262A36]'
                }`}
              >
                {isActive && (
                  <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#E5A952]" />
                )}

                {isEditing ? (
                  <div
                    className="flex items-center gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      autoFocus
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename();
                        if (e.key === 'Escape') setEditingSongId(null);
                      }}
                      className="flex-1 min-w-0 bg-[#0D0E12] border border-[#7C8CF8]/60 rounded px-1.5 py-0.5 text-base sm:text-xs text-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={commitRename}
                      className="p-1 text-[#4ADE80] hover:bg-[#262A36] rounded"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingSongId(null)}
                      className="p-1 text-[#8C95A8] hover:bg-[#262A36] rounded"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="text-[13px] font-medium text-[#E8EAF0] truncate leading-snug">
                        {song.title || '未命名工程'}
                      </div>
                      <span
                        className={`shrink-0 text-[9px] font-mono-num px-1.5 py-0.5 rounded border leading-none ${badge.cls}`}
                      >
                        {badge.label}
                      </span>
                    </div>

                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#7B8396]">
                      <span className="font-mono-num">
                        {song.musicalKey}
                        {song.keyMode === 'minor' ? 'm' : ''} · {song.bpm} BPM
                      </span>
                      <div
                        className={`flex items-center gap-0.5 transition-opacity ${
                          isActive
                            ? 'opacity-100 lg:opacity-0 lg:group-hover:opacity-100'
                            : 'opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={(e) => startRename(song, e)}
                          title="重命名"
                          className="p-1 rounded hover:bg-[#282D3B] hover:text-[#E8EAF0]"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onExportSongJson(song);
                          }}
                          title="导出单曲 JSON 备份"
                          className="p-1 rounded hover:bg-[#282D3B] hover:text-[#E5A952]"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (
                              window.confirm(
                                `确定删除工程「${song.title}」吗？该歌曲的录音也会一并清除。`,
                              )
                            ) {
                              onDeleteSong(song.id);
                            }
                          }}
                          title="删除工程"
                          className="p-1 rounded hover:bg-[#282D3B] hover:text-[#F87171]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Section Outline Navigator (Drag to Reorder + Click to Scroll) */}
      <div className="h-[42%] min-h-[160px] flex flex-col">
        <div className="px-3.5 py-2.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[#7B8396]">
            <ListMusic className="w-3.5 h-3.5" />
            段落大纲
          </div>
          <span className="text-[10px] text-[#666E82]">点击定位 · 可拖拽</span>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
          {activeSong?.sections.map((section, idx) => {
            const nonEmptyCount = section.lines.filter((l) => l.text.trim()).length;
            const hasRec = Boolean(recordingsBySection[section.id]);
            const isOver = dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;

            return (
              <div
                key={section.id}
                draggable
                onDragStart={(e) => {
                  setDragIndex(idx);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverIndex(idx);
                }}
                onDragLeave={() => {
                  if (dragOverIndex === idx) setDragOverIndex(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIndex !== null && dragIndex !== idx) {
                    onReorderSections(dragIndex, idx);
                  }
                  setDragIndex(null);
                  setDragOverIndex(null);
                }}
                onDragEnd={() => {
                  setDragIndex(null);
                  setDragOverIndex(null);
                }}
                onClick={() => onScrollToSection(section.id)}
                className={`group flex items-center gap-2 px-2 py-2 sm:py-1.5 rounded-md cursor-pointer transition-all border ${
                  isOver
                    ? 'border-[#E5A952] bg-[#E5A952]/10'
                    : 'border-transparent hover:bg-[#1B1E26] hover:border-[#262A36]'
                } ${dragIndex === idx ? 'opacity-45' : ''}`}
              >
                <GripVertical className="w-3.5 h-3.5 text-[#4E566A] group-hover:text-[#8C95A8] cursor-grab shrink-0" />
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: getSectionAccent(section.type) }}
                />
                <span className="text-xs font-medium text-[#D5D9E4] truncate flex-1">
                  {section.label}
                </span>
                {hasRec && (
                  <span title="含哼唱录音" className="text-[#F472B6]">
                    <Mic className="w-3 h-3" />
                  </span>
                )}
                <span className="text-[10px] font-mono-num text-[#666E82] shrink-0">
                  {nonEmptyCount}行
                </span>
              </div>
            );
          })}

          {activeSong && activeSong.sections.length === 0 && (
            <div className="text-center text-xs text-[#666E82] py-6">
              暂无段落，请在主区添加
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
