import { useCallback, useEffect, useState } from 'react';
import { chordAudioEngine } from '../lib/audio/engine';
import type {
  ChordSlot,
  DrumMode,
  RhythmPattern,
  SynthPreset,
} from '../types/song';

export function useChordStudio(params: {
  chords: ChordSlot[];
  bpm: number;
  transpose: number;
}) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [activeChordIndex, setActiveChordIndex] = useState(-1);
  const [preset, setPreset] = useState<SynthPreset>('epiano');
  const [pattern, setPattern] = useState<RhythmPattern>('groove');
  const [drumMode, setDrumMode] = useState<DrumMode>('off');
  const [audioError, setAudioError] = useState<string | null>(null);

  useEffect(() => {
    chordAudioEngine.setOnActiveChordChange((idx) => {
      setActiveChordIndex(idx);
    });
    return () => {
      chordAudioEngine.setOnActiveChordChange(null);
      chordAudioEngine.stop();
    };
  }, []);

  // Push live updates into running engine without interrupting transport
  useEffect(() => {
    chordAudioEngine.updateConfig({
      chords: params.chords,
      bpm: params.bpm,
      transpose: params.transpose,
      preset,
      pattern,
      drumMode,
    });
  }, [params.chords, params.bpm, params.transpose, preset, pattern, drumMode]);

  const togglePlay = useCallback(async () => {
    setAudioError(null);
    if (isPlaying) {
      chordAudioEngine.stop();
      setIsPlaying(false);
      setActiveChordIndex(-1);
      return;
    }

    if (params.chords.length === 0) {
      setAudioError('请先添加和弦或载入预设进行');
      return;
    }

    try {
      await chordAudioEngine.start({
        chords: params.chords,
        bpm: params.bpm,
        transpose: params.transpose,
        preset,
        pattern,
        drumMode,
      });
      setIsPlaying(true);
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : '音频引擎启动失败');
      setIsPlaying(false);
    }
  }, [isPlaying, params.chords, params.bpm, params.transpose, preset, pattern, drumMode]);

  const stop = useCallback(() => {
    chordAudioEngine.stop();
    setIsPlaying(false);
    setActiveChordIndex(-1);
  }, []);

  const auditionChord = useCallback(
    async (slot: ChordSlot) => {
      setAudioError(null);
      try {
        chordAudioEngine.updateConfig({ preset, transpose: params.transpose });
        await chordAudioEngine.auditionChord(slot, params.transpose);
      } catch (err) {
        setAudioError(err instanceof Error ? err.message : '无法试听和弦');
      }
    },
    [preset, params.transpose],
  );

  return {
    isPlaying,
    activeChordIndex,
    preset,
    setPreset,
    pattern,
    setPattern,
    drumMode,
    setDrumMode,
    audioError,
    togglePlay,
    stop,
    auditionChord,
  };
}
