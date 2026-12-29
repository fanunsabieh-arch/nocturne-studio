import React, { useEffect, useRef, useState } from 'react';
import { Mic, Pause, Play, Trash2, Volume2 } from 'lucide-react';
import type { SectionRecording } from '../../types/song';

interface SectionAudioPlayerProps {
  recording: SectionRecording;
  onRerecord: () => void;
  onDelete: () => void;
}

function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const SectionAudioPlayer: React.FC<SectionAudioPlayerProps> = ({
  recording,
  onRerecord,
  onDelete,
}) => {
  const [objectUrl, setObjectUrl] = useState<string>('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(recording.durationSec || 1);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(recording.blob);
    setObjectUrl(url);
    setCurrentTime(0);
    setIsPlaying(false);
    setDuration(recording.durationSec || 1);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [recording]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    }
  };

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="px-4 py-2 bg-[#141720] border-b border-[#242836] flex items-center gap-3">
      <audio
        ref={audioRef}
        src={objectUrl}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTime(0);
        }}
      />

      <button
        type="button"
        onClick={() => void togglePlay()}
        className="w-7 h-7 rounded-full bg-[#E5A952]/18 hover:bg-[#E5A952]/30 border border-[#E5A952]/40 text-[#F3C87D] flex items-center justify-center shrink-0 transition-colors"
        title={isPlaying ? '暂停哼唱备忘' : '播放哼唱备忘'}
      >
        {isPlaying ? (
          <Pause className="w-3.5 h-3.5" />
        ) : (
          <Play className="w-3.5 h-3.5 ml-0.5" />
        )}
      </button>

      <div className="flex items-center gap-1.5 text-[11px] text-[#9CA3B5] shrink-0">
        <Volume2 className="w-3.5 h-3.5 text-[#F472B6]" />
        <span>哼唱备忘</span>
      </div>

      {/* Scrub bar */}
      <div
        onClick={(e) => {
          const audio = audioRef.current;
          if (!audio || !duration) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          audio.currentTime = ratio * duration;
          setCurrentTime(audio.currentTime);
        }}
        className="flex-1 h-2 bg-[#232735] rounded-full cursor-pointer overflow-hidden relative"
      >
        <div
          className="h-full bg-gradient-to-r from-[#F472B6] to-[#E5A952] rounded-full transition-all duration-75"
          style={{ width: `${progress}%` }}
        />
      </div>

      <span className="font-mono-num text-[11px] text-[#8C95A8] shrink-0">
        {formatSeconds(currentTime)} / {formatSeconds(duration)}
      </span>

      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onRerecord}
          title="重新录制"
          className="px-2 py-1 rounded text-[11px] text-[#9CA3B5] hover:text-[#F472B6] hover:bg-[#222633] flex items-center gap-1 transition-colors"
        >
          <Mic className="w-3 h-3" />
          重录
        </button>
        <button
          type="button"
          onClick={onDelete}
          title="删除录音"
          className="p-1 rounded text-[#7B8396] hover:text-[#F87171] hover:bg-[#222633] transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
