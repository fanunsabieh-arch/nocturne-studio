import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import {
  SECTION_PRESETS,
  createId,
  type LyricLine,
  type LyricSection,
  type LyricToken,
  type NoteName,
  type RubyMode,
  type ScratchNote,
  type SectionType,
  type SongLanguage,
  type ViewToggles,
} from './types/song';
import { useSongs } from './hooks/useSongs';
import { useChordStudio } from './hooks/useChordStudio';
import { useSectionRecorder } from './hooks/useSectionRecorder';
import { useCloudSync } from './hooks/useCloudSync';
import {
  annotateFullSong,
  annotateLyricLine,
  switchRubyModePreservingLocked,
} from './lib/linguistics/annotate';
import {
  subscribeJapaneseDictStatus,
  type DictStatus,
} from './lib/linguistics/japanese';
import {
  formatChordSlot,
  shouldUseFlats,
} from './lib/audio/chords';
import {
  exportAllSongsAsJson,
  exportSongAsJson,
  parseImportedJson,
} from './lib/export/textExport';
import { LeftSidebar } from './components/layout/LeftSidebar';
import { TopBar } from './components/layout/TopBar';
import { ScratchpadSidebar } from './components/layout/ScratchpadSidebar';
import { LyricSectionCard } from './components/editor/LyricSectionCard';
import { ChordStudioDock } from './components/studio/ChordStudioDock';
import { DocxExportModal } from './components/modals/DocxExportModal';
import { CopyTextModal } from './components/modals/CopyTextModal';
import { CloudSyncModal } from './components/modals/CloudSyncModal';
import { SyncConflictModal } from './components/modals/SyncConflictModal';
import { lineNeedsAnnotation } from './lib/sync/museApi';

export function App() {
  const syncTriggerRef = useRef<() => void>(() => {});
  const {
    songs,
    activeSong,
    isLoaded,
    saveState,
    selectSong,
    updateActiveSong,
    createSong,
    importSongs,
    renameSong,
    deleteSong,
    applyRemoteSongs,
  } = useSongs(() => syncTriggerRef.current());

  const [isDesktop, setIsDesktop] = useState(
    () => typeof window === 'undefined' || window.innerWidth >= 1024,
  );
  const [leftOpen, setLeftOpen] = useState(
    () => typeof window === 'undefined' || window.innerWidth >= 1024,
  );
  const [rightOpen, setRightOpen] = useState(
    () => typeof window === 'undefined' || window.innerWidth >= 1024,
  );

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const handleChange = (e: MediaQueryListEvent) => {
      setIsDesktop(e.matches);
      if (!e.matches) {
        setLeftOpen(false);
        setRightOpen(false);
      }
    };
    setIsDesktop(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);
  const [viewToggles, setViewToggles] = useState<ViewToggles>({
    showRuby: true,
    showAnnotation: true,
    showRhyme: true,
    showChords: true,
  });

  const [dictStatus, setDictStatus] = useState<DictStatus>('idle');
  const [dictError, setDictError] = useState<string | null>(null);
  const [isAnnotating, setIsAnnotating] = useState(false);

  const [showDocxModal, setShowDocxModal] = useState(false);
  const [showCopyModal, setShowCopyModal] = useState(false);
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [conflictModalDismissed, setConflictModalDismissed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const autoAnnotatedSongsRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<number | null>(null);
  const reloadRecordingsRef = useRef<() => void>(() => {});

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const cloudSync = useCloudSync({
    isSongsLoaded: isLoaded,
    onRemoteSongsApplied: applyRemoteSongs,
    onRemoteRecordingsChanged: () => reloadRecordingsRef.current(),
    onToast: showToast,
  });
  syncTriggerRef.current = cloudSync.schedulePushSync;

  useEffect(() => {
    if (cloudSync.conflicts.length > 0) {
      setConflictModalDismissed(false);
    }
  }, [cloudSync.conflicts.length]);

  useEffect(() => {
    return subscribeJapaneseDictStatus((status, error) => {
      setDictStatus(status);
      setDictError(error);
    });
  }, []);

  // Tone.js Chord Studio Hook
  const chordStudio = useChordStudio({
    chords: activeSong?.chords ?? [],
    bpm: activeSong?.bpm ?? 100,
    transpose: activeSong?.transpose ?? 0,
  });

  // Section-level Humming Memo Recorder Hook (auto-syncs audio blobs to Cloudflare D1 when connected)
  const recorder = useSectionRecorder(activeSong?.id ?? '', {
    onRecordingSaved: (rec) => void cloudSync.syncNewRecording(rec),
    onRecordingDeleted: (recId) => void cloudSync.syncDeletedRecording(recId),
  });
  reloadRecordingsRef.current = () => {
    void recorder.reloadRecordings();
  };

  // Auto-annotate unannotated or Muse-updated plain-text lines when opening a JA/KO song
  useEffect(() => {
    if (!activeSong) return;
    if (activeSong.language !== 'ja' && activeSong.language !== 'ko') return;

    const needsInitialAnnotation = activeSong.sections.some((sec) =>
      sec.lines.some(lineNeedsAnnotation),
    );
    if (!needsInitialAnnotation) return;
    const stamp = `${activeSong.id}:${activeSong.version ?? 0}:${activeSong.updatedAt}`;
    if (autoAnnotatedSongsRef.current.has(stamp)) return;

    autoAnnotatedSongsRef.current.add(stamp);
    let cancelled = false;
    setIsAnnotating(true);

    annotateFullSong(activeSong)
      .then((annotated) => {
        if (cancelled) return;
        updateActiveSong(
          (prev) => {
            if (prev.id !== annotated.id) return prev;
            const next = { ...prev, sections: annotated.sections };
            delete next.needs_annotation;
            return next;
          },
          true,
          { silentSync: true, preserveUpdatedAt: true },
        );
      })
      .catch((err) => {
        console.error('[auto-annotate]', err);
        autoAnnotatedSongsRef.current.delete(stamp);
      })
      .finally(() => {
        if (!cancelled) setIsAnnotating(false);
      });

    return () => {
      cancelled = true;
      setIsAnnotating(false);
    };
  }, [activeSong, updateActiveSong]);

  const suggestedChords = useMemo(() => {
    if (!activeSong) return [];
    const flats = shouldUseFlats(activeSong.musicalKey, activeSong.transpose);
    return Array.from(
      new Set(
        activeSong.chords.map((c) => formatChordSlot(c, activeSong.transpose, flats)),
      ),
    );
  }, [activeSong]);

  const handleToggleView = useCallback((key: keyof ViewToggles) => {
    setViewToggles((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleAnnotateFullSong = useCallback(async () => {
    if (!activeSong) return;
    setIsAnnotating(true);
    try {
      const annotated = await annotateFullSong(activeSong);
      updateActiveSong(
        (prev) => (prev.id === annotated.id ? { ...prev, sections: annotated.sections } : prev),
        true,
      );
      showToast('全曲自动注音完成（已锁定词读音均已保留）');
    } catch (err) {
      showToast(err instanceof Error ? `注音失败：${err.message}` : '注音失败');
    } finally {
      setIsAnnotating(false);
    }
  }, [activeSong, updateActiveSong, showToast]);

  const handleChangeLanguage = useCallback(
    async (lang: SongLanguage) => {
      if (!activeSong || activeSong.language === lang) return;
      const nextRubyMode: RubyMode = lang === 'ko' ? 'romaji' : activeSong.rubyMode;
      const updatedSnapshot = { ...activeSong, language: lang, rubyMode: nextRubyMode };
      updateActiveSong((prev) => ({ ...prev, language: lang, rubyMode: nextRubyMode }), true);

      if (lang === 'ja' || lang === 'ko') {
        setIsAnnotating(true);
        try {
          const annotated = await annotateFullSong(updatedSnapshot);
          updateActiveSong(
            (prev) => (prev.id === annotated.id ? { ...prev, sections: annotated.sections } : prev),
            true,
          );
        } catch (err) {
          console.error('[lang-switch-annotate]', err);
        } finally {
          setIsAnnotating(false);
        }
      }
    },
    [activeSong, updateActiveSong],
  );

  const handleChangeRubyMode = useCallback(
    (mode: RubyMode) => {
      updateActiveSong((prev) => switchRubyModePreservingLocked(prev, mode), true);
    },
    [updateActiveSong],
  );

  const handleBlurLineText = useCallback(
    async (sectionId: string, lineId: string, text: string) => {
      if (!activeSong) return;
      const targetSection = activeSong.sections.find((s) => s.id === sectionId);
      const targetLine = targetSection?.lines.find((l) => l.id === lineId);
      if (!targetLine) return;

      const lineDraft: LyricLine = { ...targetLine, text };
      try {
        const annotatedLine = await annotateLyricLine(
          lineDraft,
          activeSong.language,
          activeSong.rubyMode,
        );
        updateActiveSong((prev) => ({
          ...prev,
          sections: prev.sections.map((sec) =>
            sec.id !== sectionId
              ? sec
              : {
                  ...sec,
                  lines: sec.lines.map((l) =>
                    l.id === lineId ? { ...l, text, tokens: annotatedLine.tokens } : l,
                  ),
                },
          ),
        }));
      } catch (err) {
        console.error('[line-annotate]', err);
      }
    },
    [activeSong, updateActiveSong],
  );

  const handleAnnotateSection = useCallback(
    async (sectionId: string) => {
      if (!activeSong) return;
      const sec = activeSong.sections.find((s) => s.id === sectionId);
      if (!sec) return;
      setIsAnnotating(true);
      try {
        const annotatedLines = await Promise.all(
          sec.lines.map((line) =>
            annotateLyricLine(line, activeSong.language, activeSong.rubyMode),
          ),
        );
        updateActiveSong(
          (prev) => ({
            ...prev,
            sections: prev.sections.map((s) =>
              s.id === sectionId ? { ...s, lines: annotatedLines } : s,
            ),
          }),
          true,
        );
        showToast(`段落 [${sec.label}] 注音完成`);
      } catch (err) {
        console.error('[section-annotate]', err);
      } finally {
        setIsAnnotating(false);
      }
    },
    [activeSong, updateActiveSong, showToast],
  );

  const handleResetToken = useCallback(
    async (sectionId: string, lineId: string, tokenId: string) => {
      if (!activeSong) return;
      const sec = activeSong.sections.find((s) => s.id === sectionId);
      const line = sec?.lines.find((l) => l.id === lineId);
      if (!line) return;

      const unlockedLine: LyricLine = {
        ...line,
        tokens: line.tokens.map((t) => (t.id === tokenId ? { ...t, locked: false } : t)),
      };
      try {
        const reannotated = await annotateLyricLine(
          unlockedLine,
          activeSong.language,
          activeSong.rubyMode,
        );
        updateActiveSong(
          (prev) => ({
            ...prev,
            sections: prev.sections.map((s) =>
              s.id !== sectionId
                ? s
                : {
                    ...s,
                    lines: s.lines.map((l) => (l.id === lineId ? reannotated : l)),
                  },
            ),
          }),
          true,
        );
      } catch (err) {
        console.error('[reset-token]', err);
      }
    },
    [activeSong, updateActiveSong],
  );

  const handleBulkUpdateLines = useCallback(
    async (sectionId: string, rawLines: string[]) => {
      if (!activeSong) return;
      const sec = activeSong.sections.find((s) => s.id === sectionId);
      if (!sec) return;

      const normalized = rawLines.length > 0 ? rawLines : [''];
      const merged: LyricLine[] = normalized.map((text, idx) => {
        const existing = sec.lines[idx];
        return {
          id: existing?.id ?? createId('line'),
          text,
          chord: existing?.chord,
          annotation: existing?.annotation ?? '',
          tokens: existing?.tokens ?? [],
        };
      });

      const annotated = await Promise.all(
        merged.map((l) => annotateLyricLine(l, activeSong.language, activeSong.rubyMode)),
      );

      updateActiveSong(
        (prev) => ({
          ...prev,
          sections: prev.sections.map((s) =>
            s.id === sectionId ? { ...s, lines: annotated } : s,
          ),
        }),
        true,
      );
    },
    [activeSong, updateActiveSong],
  );

  const handleAddSection = useCallback(
    (type: SectionType) => {
      if (!activeSong) return;
      const preset = SECTION_PRESETS.find((p) => p.type === type);
      const sameCount = activeSong.sections.filter((s) => s.type === type).length;
      const label =
        type === 'Verse'
          ? `Verse ${sameCount + 1}`
          : sameCount > 0
            ? `${preset?.defaultLabel ?? type} ${sameCount + 1}`
            : preset?.defaultLabel ?? type;

      const newSec: LyricSection = {
        id: createId('sec'),
        type,
        label,
        collapsed: false,
        lines: [
          {
            id: createId('line'),
            text: '',
            tokens: [],
            annotation: '',
          },
        ],
      };

      updateActiveSong((prev) => ({
        ...prev,
        sections: [...prev.sections, newSec],
      }));

      window.setTimeout(() => {
        document
          .getElementById(`section-${newSec.id}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
    },
    [activeSong, updateActiveSong],
  );

  const handleReorderSections = useCallback(
    (fromIndex: number, toIndex: number) => {
      updateActiveSong((prev) => {
        const next = [...prev.sections];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        return { ...prev, sections: next };
      }, true);
    },
    [updateActiveSong],
  );

  const handleScrollToSection = useCallback((sectionId: string) => {
    const el = document.getElementById(`section-${sectionId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleImportFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const { isBundle, songs: parsedSongs } = parseImportedJson(text);
        await importSongs(parsedSongs, isBundle);
        if (isBundle) {
          showToast(`已导入并合并 ${parsedSongs.length} 首工程`);
        } else {
          showToast(`已导入工程「${parsedSongs[0].title}」`);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '导入 JSON 失败');
      }
    },
    [importSongs, showToast],
  );

  const handleInsertScratchToLyric = useCallback(
    async (text: string) => {
      if (!activeSong) return;
      const firstLine = text.split('\n')[0]?.trim();
      if (!firstLine) return;

      const targetSection = activeSong.sections[activeSong.sections.length - 1];
      if (!targetSection) return;

      const newLine: LyricLine = {
        id: createId('line'),
        text: firstLine,
        tokens: [],
        annotation: '',
      };

      const annotated = await annotateLyricLine(
        newLine,
        activeSong.language,
        activeSong.rubyMode,
      );

      updateActiveSong((prev) => ({
        ...prev,
        sections: prev.sections.map((s) =>
          s.id === targetSection.id ? { ...s, lines: [...s.lines, annotated] } : s,
        ),
      }));
      showToast(`已插入到 [${targetSection.label}]`);
    },
    [activeSong, updateActiveSong, showToast],
  );

  if (!isLoaded || !activeSong) {
    return (
      <div className="fixed inset-0 bg-[#0D0E12] text-[#8C95A8] flex items-center justify-center text-sm">
        正在载入本地创作工作台...
      </div>
    );
  }

  const showMobileBackdrop = !isDesktop && (leftOpen || rightOpen);

  return (
    <div className="fixed inset-0 flex overflow-hidden bg-[#0D0E12] text-[#E8EAF0]">
      {/* Mobile/Tablet Backdrop when side drawer is open */}
      {showMobileBackdrop && (
        <div
          onClick={() => {
            setLeftOpen(false);
            setRightOpen(false);
          }}
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-[1px] lg:hidden"
        />
      )}

      {/* Left Sidebar: Desktop static panel / Mobile slide-over drawer */}
      {leftOpen && (
        <div className={isDesktop ? 'h-full shrink-0' : 'fixed inset-y-0 left-0 z-40 h-full'}>
          <LeftSidebar
            songs={songs}
            activeSong={activeSong}
            recordingsBySection={recorder.recordingsBySection}
            onSelectSong={(id) => {
              chordStudio.stop();
              selectSong(id);
              if (!isDesktop) setLeftOpen(false);
            }}
            onCreateSong={() => {
              chordStudio.stop();
              void createSong();
              if (!isDesktop) setLeftOpen(false);
            }}
            onRenameSong={(id, title) => void renameSong(id, title)}
            onDeleteSong={(id) => {
              chordStudio.stop();
              void deleteSong(id);
            }}
            onExportSongJson={(song) => {
              exportSongAsJson(song);
              showToast(`已导出单曲备份：${song.title}`);
            }}
            onExportAllSongsJson={() => {
              exportAllSongsAsJson(songs);
              showToast(`已导出全部 ${songs.length} 首工程包（可用于跨设备同步）`);
            }}
            onImportSongFile={(file) => void handleImportFile(file)}
            onScrollToSection={(sectionId) => {
              handleScrollToSection(sectionId);
              if (!isDesktop) setLeftOpen(false);
            }}
            onReorderSections={handleReorderSections}
            onCollapse={() => setLeftOpen(false)}
          />
        </div>
      )}

      {/* Center Workspace: TopBar + Lyric Editor Canvas + Bottom Chord Studio Dock */}
      <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        <TopBar
          song={activeSong}
          saveState={saveState}
          syncStatus={cloudSync.status}
          conflictCount={cloudSync.conflicts.length}
          dictStatus={dictStatus}
          dictError={dictError}
          isAnnotating={isAnnotating}
          viewToggles={viewToggles}
          leftOpen={leftOpen}
          rightOpen={rightOpen}
          scratchCount={activeSong.scratchNotes.length}
          onToggleLeft={() => {
            setLeftOpen((v) => !v);
            if (!isDesktop) setRightOpen(false);
          }}
          onToggleRight={() => {
            setRightOpen((v) => !v);
            if (!isDesktop) setLeftOpen(false);
          }}
          onUpdateTitle={(title) => updateActiveSong((prev) => ({ ...prev, title }))}
          onChangeLanguage={(lang) => void handleChangeLanguage(lang)}
          onChangeRubyMode={handleChangeRubyMode}
          onChangeBpm={(bpm) => updateActiveSong((prev) => ({ ...prev, bpm }))}
          onChangeKey={(musicalKey: NoteName, keyMode: 'major' | 'minor') =>
            updateActiveSong((prev) => ({ ...prev, musicalKey, keyMode }))
          }
          onToggleView={handleToggleView}
          onTriggerAutoAnnotate={() => void handleAnnotateFullSong()}
          onOpenSyncModal={() => setShowSyncModal(true)}
          onOpenConflictModal={() => setConflictModalDismissed(false)}
          onOpenCopyModal={() => setShowCopyModal(true)}
          onOpenDocxModal={() => setShowDocxModal(true)}
        />

        {/* Recorder Error Banner if microphone permission denied */}
        {recorder.recorderError && (
          <div className="px-4 py-2 bg-[#7F1D1D]/25 border-b border-[#EF4444]/35 flex items-center justify-between text-xs text-[#FCA5A5]">
            <span>{recorder.recorderError}</span>
            <button
              type="button"
              onClick={recorder.clearRecorderError}
              className="p-0.5 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Scrollable Lyric Editor Area */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-7 py-6">
          <div className="max-w-4xl mx-auto space-y-5 pb-8">
            {activeSong.sections.map((section) => (
              <LyricSectionCard
                key={section.id}
                section={section}
                language={activeSong.language}
                viewToggles={viewToggles}
                suggestedChords={suggestedChords}
                recording={recorder.recordingsBySection[section.id]}
                isRecordingThis={recorder.recordingSectionId === section.id}
                recordingElapsedSec={recorder.elapsedSec}
                maxRecordingSec={recorder.maxSeconds}
                onStartRecording={() => void recorder.startRecording(section.id)}
                onStopRecording={recorder.stopRecording}
                onDeleteRecording={() => void recorder.deleteRecording(section.id)}
                onUpdateLabel={(label) =>
                  updateActiveSong((prev) => ({
                    ...prev,
                    sections: prev.sections.map((s) =>
                      s.id === section.id ? { ...s, label } : s,
                    ),
                  }))
                }
                onToggleCollapse={() =>
                  updateActiveSong((prev) => ({
                    ...prev,
                    sections: prev.sections.map((s) =>
                      s.id === section.id ? { ...s, collapsed: !s.collapsed } : s,
                    ),
                  }))
                }
                onDuplicateSection={() =>
                  updateActiveSong((prev) => {
                    const idx = prev.sections.findIndex((s) => s.id === section.id);
                    if (idx === -1) return prev;
                    const cloned: LyricSection = {
                      ...section,
                      id: createId('sec'),
                      label: `${section.label} (副本)`,
                      lines: section.lines.map((l) => ({
                        ...l,
                        id: createId('line'),
                        tokens: l.tokens.map((t) => ({ ...t, id: createId('tok') })),
                      })),
                    };
                    const next = [...prev.sections];
                    next.splice(idx + 1, 0, cloned);
                    return { ...prev, sections: next };
                  })
                }
                onDeleteSection={() => {
                  if (
                    section.lines.some((l) => l.text.trim()) &&
                    !window.confirm(`确定删除段落 [${section.label}] 吗？`)
                  ) {
                    return;
                  }
                  void recorder.deleteRecording(section.id);
                  updateActiveSong((prev) => ({
                    ...prev,
                    sections: prev.sections.filter((s) => s.id !== section.id),
                  }));
                }}
                onAnnotateSection={() => void handleAnnotateSection(section.id)}
                onAddLine={(afterIndex) =>
                  updateActiveSong((prev) => ({
                    ...prev,
                    sections: prev.sections.map((s) => {
                      if (s.id !== section.id) return s;
                      const newLine: LyricLine = {
                        id: createId('line'),
                        text: '',
                        tokens: [],
                        annotation: '',
                      };
                      const nextLines = [...s.lines];
                      if (afterIndex !== undefined) {
                        nextLines.splice(afterIndex + 1, 0, newLine);
                      } else {
                        nextLines.push(newLine);
                      }
                      return { ...s, lines: nextLines };
                    }),
                  }))
                }
                onUpdateLineText={(lineId, text) =>
                  updateActiveSong((prev) => ({
                    ...prev,
                    sections: prev.sections.map((s) =>
                      s.id !== section.id
                        ? s
                        : {
                            ...s,
                            lines: s.lines.map((l) =>
                              l.id === lineId ? { ...l, text } : l,
                            ),
                          },
                    ),
                  }))
                }
                onBlurLineText={(lineId, text) =>
                  void handleBlurLineText(section.id, lineId, text)
                }
                onUpdateLineAnnotation={(lineId, annotation) =>
                  updateActiveSong((prev) => ({
                    ...prev,
                    sections: prev.sections.map((s) =>
                      s.id !== section.id
                        ? s
                        : {
                            ...s,
                            lines: s.lines.map((l) =>
                              l.id === lineId ? { ...l, annotation } : l,
                            ),
                          },
                    ),
                  }))
                }
                onUpdateLineChord={(lineId, chord) =>
                  updateActiveSong((prev) => ({
                    ...prev,
                    sections: prev.sections.map((s) =>
                      s.id !== section.id
                        ? s
                        : {
                            ...s,
                            lines: s.lines.map((l) =>
                              l.id === lineId ? { ...l, chord } : l,
                            ),
                          },
                    ),
                  }))
                }
                onUpdateToken={(lineId, tokenId, updater: (t: LyricToken) => LyricToken) =>
                  updateActiveSong(
                    (prev) => ({
                      ...prev,
                      sections: prev.sections.map((s) =>
                        s.id !== section.id
                          ? s
                          : {
                              ...s,
                              lines: s.lines.map((l) =>
                                l.id !== lineId
                                  ? l
                                  : {
                                      ...l,
                                      tokens: l.tokens.map((t) =>
                                        t.id === tokenId ? updater(t) : t,
                                      ),
                                    },
                              ),
                            },
                      ),
                    }),
                    true,
                  )
                }
                onResetToken={(lineId, tokenId) =>
                  void handleResetToken(section.id, lineId, tokenId)
                }
                onDeleteLine={(lineId) =>
                  updateActiveSong((prev) => ({
                    ...prev,
                    sections: prev.sections.map((s) => {
                      if (s.id !== section.id) return s;
                      const filtered = s.lines.filter((l) => l.id !== lineId);
                      return {
                        ...s,
                        lines:
                          filtered.length > 0
                            ? filtered
                            : [
                                {
                                  id: createId('line'),
                                  text: '',
                                  tokens: [],
                                  annotation: '',
                                },
                              ],
                      };
                    }),
                  }))
                }
                onBulkUpdateLines={(rawLines) =>
                  void handleBulkUpdateLines(section.id, rawLines)
                }
              />
            ))}

            {/* Quick Add Section Bar */}
            <div className="rounded-xl border border-dashed border-[#282D3B] bg-[#12141B]/70 px-4 py-3 flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-[#7B8396] mr-1">
                添加段落：
              </span>
              {SECTION_PRESETS.map((preset) => (
                <button
                  key={preset.type}
                  type="button"
                  onClick={() => handleAddSection(preset.type)}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs bg-[#181B24] hover:bg-[#232735] text-[#C4CAD8] hover:text-white border border-[#282D3B] transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3" style={{ color: preset.color }} />
                  <span>{preset.defaultLabel}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Dock: Tone.js Chord Progression Studio */}
        <ChordStudioDock
          chords={activeSong.chords}
          bpm={activeSong.bpm}
          musicalKey={activeSong.musicalKey}
          transpose={activeSong.transpose}
          isPlaying={chordStudio.isPlaying}
          activeChordIndex={chordStudio.activeChordIndex}
          preset={chordStudio.preset}
          pattern={chordStudio.pattern}
          drumMode={chordStudio.drumMode}
          audioError={chordStudio.audioError}
          onTogglePlay={() => void chordStudio.togglePlay()}
          onAuditionChord={(slot) => void chordStudio.auditionChord(slot)}
          onChangeBpm={(bpm) => updateActiveSong((prev) => ({ ...prev, bpm }))}
          onChangeTranspose={(transpose) =>
            updateActiveSong((prev) => ({ ...prev, transpose }))
          }
          onChangePreset={chordStudio.setPreset}
          onChangePattern={chordStudio.setPattern}
          onChangeDrumMode={chordStudio.setDrumMode}
          onUpdateChords={(chords) => updateActiveSong((prev) => ({ ...prev, chords }))}
        />
      </main>

      {/* Right Sidebar: Desktop static panel / Mobile slide-over drawer */}
      {rightOpen && (
        <div className={isDesktop ? 'h-full shrink-0' : 'fixed inset-y-0 right-0 z-40 h-full'}>
          <ScratchpadSidebar
            notes={activeSong.scratchNotes}
            onAddNote={(note: ScratchNote) =>
              updateActiveSong((prev) => ({
                ...prev,
                scratchNotes: [note, ...prev.scratchNotes],
              }))
            }
            onUpdateNote={(id, content) =>
              updateActiveSong((prev) => ({
                ...prev,
                scratchNotes: prev.scratchNotes.map((n) =>
                  n.id === id ? { ...n, content } : n,
                ),
              }))
            }
            onDeleteNote={(id) =>
              updateActiveSong((prev) => ({
                ...prev,
                scratchNotes: prev.scratchNotes.filter((n) => n.id !== id),
              }))
            }
            onInsertToLyric={(text) => {
              void handleInsertScratchToLyric(text);
              if (!isDesktop) setRightOpen(false);
            }}
            onClose={() => setRightOpen(false)}
          />
        </div>
      )}

      {/* Modals */}
      {showDocxModal && (
        <DocxExportModal
          song={activeSong}
          onClose={() => setShowDocxModal(false)}
          onExported={showToast}
        />
      )}

      {showCopyModal && (
        <CopyTextModal
          song={activeSong}
          onClose={() => setShowCopyModal(false)}
          onCopied={showToast}
        />
      )}

      {showSyncModal && (
        <CloudSyncModal
          status={cloudSync.status}
          passcode={cloudSync.passcode}
          lastSyncAt={cloudSync.lastSyncAt}
          error={cloudSync.error}
          onConnect={cloudSync.connect}
          onSyncNow={cloudSync.syncNow}
          onDisconnect={cloudSync.disconnect}
          onClose={() => setShowSyncModal(false)}
          onToast={showToast}
        />
      )}

      {cloudSync.conflicts.length > 0 && !conflictModalDismissed && (
        <SyncConflictModal
          conflicts={cloudSync.conflicts}
          onResolve={cloudSync.resolveConflict}
          onDismiss={() => setConflictModalDismissed(true)}
        />
      )}

      {/* Subtle Floating Toast */}
      {toast && (
        <div className="fixed bottom-16 right-6 z-50 px-3.5 py-2 rounded-lg bg-[#1F2433] border border-[#3B435B] shadow-xl text-xs text-[#E8EAF0] pointer-events-none">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
