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
        <strong key={key++} className="font-semibold text-white">
          {renderInline(token.slice(2, -2))}
        </strong>,
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key++}
          className="font-mono text-[0.86em] px-1.5 py-0.5 rounded bg-slate-800/90 text-[#00F5D4] border border-slate-700/70"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key++} className="italic text-slate-200">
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
          className="my-5 p-4 rounded-xl bg-[#070B13] border border-slate-800 overflow-x-auto font-mono text-xs leading-relaxed text-[#00F5D4]"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim())) {
      elements.push(<hr key={blockKey++} className="my-6 border-slate-800/90" />);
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
          className="my-5 overflow-x-auto rounded-xl border border-slate-800/90 bg-[#070B13]/80"
        >
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0E1626]">
                {headers.map((h, idx) => (
                  <th key={idx} className="px-3.5 py-2.5 font-semibold text-white">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {rows.map((r, rIdx) => (
                <tr key={rIdx} className="hover:bg-slate-800/20">
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3.5 py-2.5 text-slate-300 align-top">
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
          className="font-display text-base font-semibold text-slate-100 mt-6 mb-2"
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
          className="font-display text-lg font-semibold text-white mt-7 mb-3 pb-2 border-b border-slate-800/80"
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
          className="font-display text-2xl font-bold tracking-tight text-white mt-2 mb-4"
        >
          {renderInline(line.slice(2))}
        </h2>,
      );
      i++;
      continue;
    }

    // Blockquote / key takeaway
    if (line.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].startsWith('> ')) {
        quoteLines.push(lines[i].slice(2));
        i++;
      }
      elements.push(
        <blockquote
          key={blockKey++}
          className="my-5 px-4 py-3.5 rounded-xl bg-[#0D1628] border-l-2 border-[#00F5D4] text-sm text-slate-200 leading-relaxed"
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
        <ul key={blockKey++} className="my-3.5 space-y-2 pl-5 list-disc marker:text-[#00F5D4]">
          {items.map((item, idx) => (
            <li key={idx} className="text-[15px] text-slate-300 leading-7">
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
          className="my-3.5 space-y-2 pl-5 list-decimal marker:text-[#FFBE0B] marker:font-mono"
        >
          {items.map((item, idx) => (
            <li key={idx} className="text-[15px] text-slate-300 leading-7">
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
      <p key={blockKey++} className="my-3 text-[15px] text-slate-300 leading-7">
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
      <header className="pb-4 border-b border-slate-800/80 space-y-2.5">
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
          <span className="inline-flex items-center gap-1.5 text-[#00F5D4] font-medium">
            <BookOpen className="w-3.5 h-3.5" />
            <span>Chapter {chapterNumber} Study Article</span>
          </span>
          <span aria-hidden="true" className="text-slate-700">·</span>
          <span className="inline-flex items-center gap-1 font-mono text-[11px]">
            <Clock className="w-3 h-3" />
            <span>{readMins} min read</span>
          </span>
          {sourceFile && (
            <>
              <span aria-hidden="true" className="text-slate-700">·</span>
              <span className="inline-flex items-center gap-1 text-slate-300">
                <FileText className="w-3 h-3 text-[#9D4EDD]" />
                <span className="truncate max-w-[220px]">{sourceFile.file_name}</span>
              </span>
            </>
          )}
        </div>
        {!content.trim().startsWith('# ') && (
          <h2 className="font-display text-2xl font-bold tracking-tight text-white">{title}</h2>
        )}
      </header>

      {content.trim() ? (
        <SafeMarkdown content={content} />
      ) : (
        <p className="text-sm text-slate-500 py-4">
          No study article published yet. Upload a PDF or Word (.docx) note to render it here as a formatted study blog.
        </p>
      )}
    </article>
  );
}
