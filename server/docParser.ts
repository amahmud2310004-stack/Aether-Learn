import mammoth from 'mammoth';
import { extractText } from 'unpdf';

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)));
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, '')).trim();
}

function inlineHtmlToMarkdown(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\s*(strong|b)[^>]*>([\s\S]*?)<\/\s*\1\s*>/gi, (_m, _t, inner) => `**${stripTags(inner)}**`)
      .replace(/<\s*(em|i)[^>]*>([\s\S]*?)<\/\s*\1\s*>/gi, (_m, _t, inner) => `*${stripTags(inner)}*`)
      .replace(/<\s*code[^>]*>([\s\S]*?)<\/\s*code\s*>/gi, (_m, inner) => `\`${stripTags(inner)}\``)
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/**
 * Converts clean semantic HTML from mammoth (.docx) into structured Markdown
 * (including headings, lists, blockquotes, and GFM tables) so it renders safely
 * through SafeMarkdown / BlogArticleRenderer with zero raw HTML injection.
 */
export function semanticHtmlToBlogMarkdown(html: string): string {
  let md = html.replace(/\r\n/g, '\n');

  // Convert tables first into GFM Markdown tables
  md = md.replace(/<table[^>]*>([\s\S]*?)<\/table>/gi, (_m, tableInner: string) => {
    const rows: string[][] = [];
    const rowMatches = tableInner.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
    for (const rowHtml of rowMatches) {
      const cells: string[] = [];
      const cellMatches = rowHtml.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) || [];
      for (const cell of cellMatches) {
        cells.push(inlineHtmlToMarkdown(cell).replace(/\|/g, '\\|').replace(/\n+/g, ' '));
      }
      if (cells.length > 0) rows.push(cells);
    }
    if (rows.length === 0) return '\n';
    const colCount = Math.max(...rows.map((r) => r.length));
    const padRow = (r: string[]) => {
      const copy = [...r];
      while (copy.length < colCount) copy.push('');
      return `| ${copy.join(' | ')} |`;
    };
    const header = padRow(rows[0]);
    const divider = `| ${Array(colCount).fill('---').join(' | ')} |`;
    const body = rows.slice(1).map(padRow);
    return `\n\n${[header, divider, ...body].join('\n')}\n\n`;
  });

  // Headings
  md = md.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_m, inner) => `\n\n# ${inlineHtmlToMarkdown(inner)}\n\n`);
  md = md.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_m, inner) => `\n\n## ${inlineHtmlToMarkdown(inner)}\n\n`);
  md = md.replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_m, inner) => `\n\n### ${inlineHtmlToMarkdown(inner)}\n\n`);
  md = md.replace(/<h[4-6][^>]*>([\s\S]*?)<\/h[4-6]>/gi, (_m, inner) => `\n\n### ${inlineHtmlToMarkdown(inner)}\n\n`);

  // Blockquotes
  md = md.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner) => {
    const clean = inlineHtmlToMarkdown(inner);
    return clean ? `\n\n> ${clean}\n\n` : '\n';
  });

  // Ordered lists
  md = md.replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (_m, inner: string) => {
    let idx = 1;
    const items = (inner.match(/<li[^>]*>[\s\S]*?<\/li>/gi) || [])
      .map((li) => `${idx++}. ${inlineHtmlToMarkdown(li)}`)
      .filter((s) => s.length > 3);
    return items.length ? `\n\n${items.join('\n')}\n\n` : '\n';
  });

  // Unordered lists
  md = md.replace(/<ul[^>]*>([\s\S]*?)<\/ul>/gi, (_m, inner: string) => {
    const items = (inner.match(/<li[^>]*>[\s\S]*?<\/li>/gi) || [])
      .map((li) => `- ${inlineHtmlToMarkdown(li)}`)
      .filter((s) => s.length > 2);
    return items.length ? `\n\n${items.join('\n')}\n\n` : '\n';
  });

  // Paragraphs & horizontal rules
  md = md.replace(/<hr[^>]*\/?>/gi, '\n\n---\n\n');
  md = md.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (_m, inner) => {
    const clean = inlineHtmlToMarkdown(inner);
    return clean ? `\n\n${clean}\n\n` : '\n';
  });

  // Clean up any leftover tags & excessive blank lines
  md = decodeHtmlEntities(md.replace(/<[^>]+>/g, ''))
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return md;
}

/**
 * Structures raw PDF / plain text into clean, readable blog-style Markdown:
 * detects section headings, bullet lists, numbered steps, and key-takeaway callouts.
 */
export function rawTextToBlogMarkdown(rawText: string, fallbackTitle: string): string {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ').trim();
  if (!normalized) {
    return `# ${fallbackTitle}\n\nNo extractable text was found in this document.`;
  }

  const rawLines = normalized.split('\n').map((l) => l.trim());
  const out: string[] = [];
  let hasTopHeading = false;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!line) {
      out.push('');
      continue;
    }

    // Convert bullet symbols (•, ▪, ◦, –, —) into markdown lists
    if (/^[•▪◦●■]\s+/.test(line)) {
      out.push(`- ${line.replace(/^[•▪◦●■]\s+/, '')}`);
      continue;
    }

    // Preserve markdown headings / lists / quotes already present
    if (/^(#{1,3}\s+|[-*]\s+|\d+\.\s+|>\s+)/.test(line)) {
      if (line.startsWith('# ')) hasTopHeading = true;
      out.push(line);
      continue;
    }

    // Key takeaway / Note / Tip callouts
    if (/^(Note|Tip|Key Insight|Important|Summary|Definition):/i.test(line)) {
      out.push(`> **${line.slice(0, line.indexOf(':') + 1)}**${line.slice(line.indexOf(':') + 1)}`);
      continue;
    }

    // Heuristic section heading: short standalone line (no trailing period, Title Case or ALL CAPS or numbered section)
    const prevBlank = i === 0 || rawLines[i - 1] === '';
    const nextBlank = i === rawLines.length - 1 || rawLines[i + 1] === '';
    const isShort = line.length >= 3 && line.length <= 72;
    const endsWithSentencePunct = /[.!?;,]$/.test(line);
    const isAllCaps = /^[A-Z0-9\s:&\-()/]+$/.test(line) && /[A-Z]{3,}/.test(line);
    const isSectionPrefix = /^(Chapter|Unit|Section|Module|Lesson|Part)\s+\d+/i.test(line);

    if (isShort && !endsWithSentencePunct && (isAllCaps || isSectionPrefix || (prevBlank && nextBlank && !line.includes('  ')))) {
      if (!hasTopHeading && i < 4) {
        hasTopHeading = true;
        out.push(`# ${line}`);
      } else {
        out.push(`## ${line}`);
      }
      continue;
    }

    out.push(line);
  }

  const joined = out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!hasTopHeading) {
    return `# ${fallbackTitle}\n\n${joined}`;
  }
  return joined;
}

/**
 * Parses an uploaded PDF, DOCX, DOC, TXT, or Markdown file into clean blog-ready Markdown.
 */
export async function parseUploadedNoteToMarkdown(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
): Promise<string> {
  const lower = fileName.toLowerCase();
  const baseTitle = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Chapter Notes';

  // DOCX via mammoth -> semantic HTML -> blog Markdown (preserves headings, lists, tables, bold/italic)
  if (
    lower.endsWith('.docx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const result = await mammoth.convertToHtml({ buffer });
    const markdown = semanticHtmlToBlogMarkdown(result.value || '');
    if (markdown.length > 0) {
      return markdown.startsWith('# ') ? markdown : `# ${baseTitle}\n\n${markdown}`;
    }
    const fallback = await mammoth.extractRawText({ buffer });
    return rawTextToBlogMarkdown(fallback.value || '', baseTitle);
  }

  // PDF via unpdf -> structured blog Markdown
  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') {
    const uint8 = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const extracted = await extractText(uint8, { mergePages: true });
    const text = Array.isArray(extracted.text) ? extracted.text.join('\n\n') : String(extracted.text || '');
    return rawTextToBlogMarkdown(text, baseTitle);
  }

  // Plain text / Markdown / legacy .doc text fallback
  const raw = buffer.toString('utf8');
  if (lower.endsWith('.md') || mimeType === 'text/markdown') {
    return raw.trim() || `# ${baseTitle}`;
  }
  return rawTextToBlogMarkdown(raw, baseTitle);
}
