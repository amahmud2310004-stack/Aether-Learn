import React from 'react';
import { BookOpen, Clock, FileText } from 'lucide-react';
import type { NoteSourceMeta } from '../types/domain';

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key++} className="font-semibold text-[#171C1E]">
          {renderInline(token.slice(2, -2))}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key++}
          className="font-mono text-[0.86em] px-1.5 py-0.5 rounded bg-[#D2F7FF] text-[#001F24] border border-[#BDC9CB]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key++} className="italic text-[#3D494B]">
          {renderInline(token.slice(1, -1))}
        </em>,
      );
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

export function estimateReadMinutes(content: string): number {
  const words = content.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

export function SafeMarkdown({ content }: { content: string }) {
  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      elements.push(
        <pre
          key={blockKey++}
          className="my-5 p-4 rounded-xl bg-[#001F24] border border-[#BDC9CB] overflow-x-auto font-mono text-xs leading-relaxed text-[#D2F7FF]"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim())) {
      elements.push(<hr key={blockKey++} className="my-6 border-[#BDC9CB]" />);
      i++;
      continue;
    }

    // GFM Markdown Table
    if (
      line.trim().startsWith('|') &&
      i + 1 < lines.length &&
      /^\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1].trim())
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      elements.push(
        <div
          key={blockKey++}
          className="my-5 overflow-x-auto rounded-xl border border-[#BDC9CB] bg-white"
        >
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-[#BDC9CB] bg-[#F0F4F5]">
                {headers.map((h, idx) => (
                  <th key={idx} className="px-3.5 py-2.5 font-semibold text-[#171C1E]">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAEFF0]">
              {rows.map((r, rIdx) => (
                <tr key={rIdx} className="hover:bg-[#F6FAFB]">
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3.5 py-2.5 text-[#3D494B] align-top">
                      {renderInline(r[cIdx] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Headings
    if (line.startsWith('### ')) {
      elements.push(
        <h4
          key={blockKey++}
          className="font-display text-base font-semibold text-[#171C1E] mt-6 mb-2"
        >
          {renderInline(line.slice(4))}
        </h4>,
      );
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      elements.push(
        <h3
          key={blockKey++}
          className="font-display text-lg font-semibold text-[#171C1E] mt-7 mb-3 pb-2 border-b border-[#EAEFF0]"
        >
          {renderInline(line.slice(3))}
        </h3>,
      );
      i++;
      continue;
    }
    if (line.startsWith('# ')) {
      elements.push(
        <h2
          key={blockKey++}
          className="font-display text-2xl font-bold tracking-tight text-[#171C1E] mt-2 mb-4"
        >
          {renderInline(line.slice(2))}
        </h2>,
      );
      i++;
      continue;
    }

    // Blockquote / key concept highlight (matches Teen Edition reference card!)
    if (line.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('> ')) {
        quoteLines.push(lines[i].slice(2));
        i++;
      }
      elements.push(
        <blockquote
          key={blockKey++}
          className="my-5 px-4 py-3.5 rounded-xl bg-[#FFF56C]/55 border border-[#BDC9CB] text-sm text-[#171C1E] leading-relaxed"
        >
          {renderInline(quoteLines.join(' '))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i++;
      }
      elements.push(
        <ul key={blockKey++} className="my-3.5 space-y-2 pl-5 list-disc marker:text-[#006673]">
          {items.map((item, idx) => (
            <li key={idx} className="text-[15px] text-[#3D494B] leading-7">
              {renderInline(item)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i++;
      }
      elements.push(
        <ol
          key={blockKey++}
          className="my-3.5 space-y-2 pl-5 list-decimal marker:text-[#D5563E] marker:font-mono"
        >
          {items.map((item, idx) => (
            <li key={idx} className="text-[15px] text-[#3D494B] leading-7">
              {renderInline(item)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Blank line
    if (line.trim() === '') {
      i++;
      continue;
    }

    // Regular paragraph
    elements.push(
      <p key={blockKey++} className="my-3 text-[15px] text-[#3D494B] leading-7">
        {renderInline(line)}
      </p>,
    );
    i++;
  }

  return <div className="max-w-[68ch]">{elements}</div>;
}

interface NoteBlogArticleProps {
  title: string;
  chapterNumber: number;
  content: string;
  sourceFile?: NoteSourceMeta | null;
}

export function NoteBlogArticle({
  title,
  chapterNumber,
  content,
  sourceFile,
}: NoteBlogArticleProps) {
  const readMins = estimateReadMinutes(content);

  return (
    <article className="space-y-5">
      <header className="pb-4 border-b border-[#BDC9CB] space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#3D494B]">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFDAD3] text-[#5B190E] font-medium">
            <BookOpen className="w-3.5 h-3.5" />
            <span>Chapter {chapterNumber} Study Reader</span>
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#3D494B]">
            <Clock className="w-3 h-3 text-[#006673]" />
            <span>{readMins} min read</span>
          </span>
          {sourceFile && (
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#D2F7FF] text-[#001F24] text-[11px] font-medium">
              <FileText className="w-3 h-3 text-[#006673]" />
              <span className="truncate max-w-[220px]">{sourceFile.file_name}</span>
            </span>
          )}
        </div>
        {!content.trim().startsWith('# ') && (
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#171C1E]">{title}</h2>
        )}
      </header>

      {content.trim() ? (
        <SafeMarkdown content={content} />
      ) : (
        <p className="text-sm text-[#6D797C] py-4">
          No study article published yet. Upload a PDF or Word (.docx) note to render it here as a clean study reader.
        </p>
      )}
    </article>
  );
}
