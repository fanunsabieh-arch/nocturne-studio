import {
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  TextRun,
} from 'docx';
import { saveAs } from 'file-saver';
import type {
  DocxExportOptions,
  LyricLine,
  SongProject,
} from '../../types/song';
import {
  displayNoteName,
  formatChordSlot,
  shouldUseFlats,
  transposeNote,
} from '../audio/chords';

const FONT_MAIN = 'Noto Sans SC';
const FONT_MONO = 'Consolas';

function buildReadingLineText(line: LyricLine, song: SongProject): string {
  if (line.tokens.length === 0) return '';
  const hasAnyReading = line.tokens.some((t) => t.reading.trim().length > 0);
  if (!hasAnyReading) return '';

  const parts: string[] = [];
  for (const tok of line.tokens) {
    if (!tok.surface.trim()) {
      parts.push(' ');
      continue;
    }
    if (tok.reading.trim()) {
      parts.push(tok.reading.trim());
    } else if (song.language === 'ja' && song.rubyMode === 'hiragana' && tok.hiragana) {
      parts.push(tok.hiragana);
    } else if (song.language === 'ja' && song.rubyMode === 'romaji' && tok.romaji) {
      parts.push(tok.romaji);
    } else if (!/^[\p{P}\p{S}]+$/u.test(tok.surface)) {
      parts.push(tok.surface);
    }
  }

  return parts.join(' ').replace(/\s{2,}/g, ' ').trim();
}

function buildChordLineText(line: LyricLine): string {
  const tags: string[] = [];
  if (line.chord) {
    tags.push(`[${line.chord}]`);
  }
  for (const tok of line.tokens) {
    if (tok.chord) {
      tags.push(`[${tok.chord} · ${tok.surface}]`);
    }
  }
  return tags.join('   ');
}

/**
 * Generates a clean, 100% Word-compatible .docx file.
 * Uses stable dual-line typography (small light-gray reading line directly above lyric line
 * with keepNext: true to prevent page-break splitting) instead of fragile raw Ruby XML.
 */
export async function exportSongAsDocx(
  song: SongProject,
  options: DocxExportOptions,
): Promise<void> {
  const children: Paragraph[] = [];

  if (options.includeMeta) {
    const useFlats = shouldUseFlats(song.musicalKey, song.transpose);
    const effectiveKey = displayNoteName(
      transposeNote(song.musicalKey, song.transpose),
      useFlats,
    );
    const keyText = `${effectiveKey}${song.keyMode === 'minor' ? ' Minor' : ' Major'}${
      song.transpose !== 0
        ? ` (${song.transpose > 0 ? '+' : ''}${song.transpose} st)`
        : ''
    }`;
    const langMap = {
      ja: '日语 (Japanese)',
      ko: '韩语 (Korean)',
      'zh-en': '中英混合',
    };

    children.push(
      new Paragraph({
        spacing: { after: 80 },
        children: [
          new TextRun({
            text: song.title || '未命名歌曲',
            bold: true,
            size: 36,
            color: '111827',
            font: FONT_MAIN,
          }),
        ],
      }),
    );

    children.push(
      new Paragraph({
        spacing: { after: 100 },
        children: [
          new TextRun({
            text: `Key: ${keyText}   |   BPM: ${song.bpm}   |   语言: ${langMap[song.language]}`,
            size: 19,
            color: '4B5563',
            font: FONT_MAIN,
          }),
        ],
      }),
    );

    if (song.chords.length > 0) {
      const chordLine = song.chords
        .map((slot) => formatChordSlot(slot, song.transpose, useFlats))
        .join('  |  ');
      children.push(
        new Paragraph({
          spacing: { after: 220 },
          border: {
            bottom: {
              color: 'D1D5DB',
              space: 8,
              style: BorderStyle.SINGLE,
              size: 6,
            },
          },
          children: [
            new TextRun({
              text: '和弦进行：',
              bold: true,
              size: 19,
              color: '374151',
              font: FONT_MAIN,
            }),
            new TextRun({
              text: chordLine,
              size: 19,
              color: 'B45309',
              font: FONT_MONO,
            }),
          ],
        }),
      );
    }
  }

  for (const section of song.sections) {
    if (options.includeSections) {
      children.push(
        new Paragraph({
          keepNext: true,
          spacing: { before: 240, after: 100 },
          children: [
            new TextRun({
              text: `[${section.label}]`,
              bold: true,
              size: 22,
              color: '4338CA',
              font: FONT_MONO,
            }),
          ],
        }),
      );
    }

    for (const line of section.lines) {
      if (!line.text.trim()) continue;

      const chordText = options.includeChords ? buildChordLineText(line) : '';
      const readingText = options.includeRuby ? buildReadingLineText(line, song) : '';
      const annotationText =
        options.includeAnnotations && line.annotation.trim() ? line.annotation.trim() : '';

      // 1. Chord tag line (kept with reading & lyric)
      if (chordText) {
        children.push(
          new Paragraph({
            keepNext: true,
            spacing: { before: 100, after: 20 },
            children: [
              new TextRun({
                text: chordText,
                bold: true,
                size: 18,
                color: 'B45309',
                font: FONT_MONO,
              }),
            ],
          }),
        );
      }

      // 2. Small light-colored reading line directly above lyric (keepNext: true prevents orphan split)
      if (readingText) {
        children.push(
          new Paragraph({
            keepNext: true,
            spacing: { before: chordText ? 10 : 90, after: 20 },
            children: [
              new TextRun({
                text: readingText,
                size: 17,
                color: '6B7280',
                font: FONT_MAIN,
              }),
            ],
          }),
        );
      }

      // 3. Main lyric line
      children.push(
        new Paragraph({
          keepNext: Boolean(annotationText),
          spacing: {
            before: !chordText && !readingText ? 80 : 0,
            after: annotationText ? 30 : 120,
          },
          children: [
            new TextRun({
              text: line.text,
              size: 23,
              color: '111827',
              font: FONT_MAIN,
            }),
          ],
        }),
      );

      // 4. Optional Chinese translation / mood annotation
      if (annotationText) {
        children.push(
          new Paragraph({
            spacing: { before: 0, after: 140 },
            children: [
              new TextRun({
                text: annotationText,
                italics: true,
                size: 18,
                color: '6B7280',
                font: FONT_MAIN,
              }),
            ],
          }),
        );
      }
    }
  }

  const doc = new Document({
    creator: 'Nocturne Lyric Studio',
    title: song.title || 'Untitled Song',
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1134, // 2cm
              right: 1134,
              bottom: 1134,
              left: 1134,
            },
          },
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const safeName = (song.title || 'untitled').replace(/[\\/:*?"<>|]/g, '_');
  saveAs(blob, `${safeName}.docx`);
}
