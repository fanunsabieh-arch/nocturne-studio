import { useCallback, useEffect, useRef, useState } from 'react';
import { db } from '../db';
import { recordDeletedRecordingTombstone } from '../lib/sync/cloudSync';
import { createId, type SectionRecording } from '../types/song';

const MAX_RECORDING_SECONDS = 60;

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

export function useSectionRecorder(
  songId: string,
  callbacks?: {
    onRecordingSaved?: (recording: SectionRecording) => void;
    onRecordingDeleted?: (recordingId: string) => void;
  },
) {
  const [recordingsBySection, setRecordingsBySection] = useState<
    Record<string, SectionRecording>
  >({});
  const [recordingSectionId, setRecordingSectionId] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [recorderError, setRecorderError] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const reloadRecordings = useCallback(async () => {
    if (!songId) {
      setRecordingsBySection({});
      return;
    }
    const rows = await db.recordings.where('songId').equals(songId).toArray();
    const map: Record<string, SectionRecording> = {};
    for (const row of rows) {
      map[row.sectionId] = row;
    }
    setRecordingsBySection(map);
  }, [songId]);

  // Load persisted section recordings whenever song changes
  useEffect(() => {
    void reloadRecordings();
  }, [reloadRecordings]);

  const cleanupStream = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    mediaRecorderRef.current = null;
  }, []);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }, []);

  const startRecording = useCallback(
    async (sectionId: string) => {
      setRecorderError(null);
      if (recordingSectionId) {
        stopRecording();
        return;
      }

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia ||
        typeof MediaRecorder === 'undefined'
      ) {
        setRecorderError('当前浏览器不支持录音（MediaRecorder API 不可用）');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;
        chunksRef.current = [];

        const mimeType = pickSupportedMimeType();
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType })
          : new MediaRecorder(stream);

        mediaRecorderRef.current = recorder;
        startTimeRef.current = Date.now();
        setRecordingSectionId(sectionId);
        setElapsedSec(0);

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            chunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          const durationSec = Math.max(
            1,
            Math.round((Date.now() - startTimeRef.current) / 1000),
          );
          const finalType = recorder.mimeType || mimeType || 'audio/webm';
          const blob = new Blob(chunksRef.current, { type: finalType });
          cleanupStream();
          setRecordingSectionId(null);
          setElapsedSec(0);

          if (blob.size > 0 && songId) {
            // Replace existing recording for this section
            const existing = await db.recordings
              .where('[songId+sectionId]')
              .equals([songId, sectionId])
              .toArray();
            if (existing.length > 0) {
              await db.recordings.bulkDelete(existing.map((r) => r.id));
            }
            const record: SectionRecording = {
              id: createId('rec'),
              songId,
              sectionId,
              blob,
              mimeType: finalType,
              durationSec,
              createdAt: Date.now(),
            };
            await db.recordings.put(record);
            setRecordingsBySection((prev) => ({
              ...prev,
              [sectionId]: record,
            }));
            callbacksRef.current?.onRecordingSaved?.(record);
          }
        };

        recorder.start(250);
        timerRef.current = window.setInterval(() => {
          const secs = Math.floor((Date.now() - startTimeRef.current) / 1000);
          setElapsedSec(secs);
          if (secs >= MAX_RECORDING_SECONDS) {
            recorder.stop();
          }
        }, 250);
      } catch (err) {
        cleanupStream();
        setRecordingSectionId(null);
        setRecorderError(
          err instanceof Error
            ? `麦克风访问失败：${err.message}`
            : '无法获取麦克风权限',
        );
      }
    },
    [recordingSectionId, stopRecording, cleanupStream, songId],
  );

  const deleteRecording = useCallback(
    async (sectionId: string) => {
      const existing = recordingsBySection[sectionId];
      if (!existing) return;
      await recordDeletedRecordingTombstone(existing.id);
      await db.recordings.delete(existing.id);
      setRecordingsBySection((prev) => {
        const next = { ...prev };
        delete next[sectionId];
        return next;
      });
      callbacksRef.current?.onRecordingDeleted?.(existing.id);
    },
    [recordingsBySection],
  );

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      cleanupStream();
    };
  }, [cleanupStream]);

  return {
    recordingsBySection,
    recordingSectionId,
    elapsedSec,
    maxSeconds: MAX_RECORDING_SECONDS,
    recorderError,
    clearRecorderError: () => setRecorderError(null),
    startRecording,
    stopRecording,
    deleteRecording,
    reloadRecordings,
  };
}
