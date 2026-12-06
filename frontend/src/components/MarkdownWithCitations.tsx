import React from 'react';
import { FileText } from '../icons';

interface Props {
  content: string;
  onSelectPage: (pageNum: number) => void;
  activePage: number;
}

export function detectTextDir(text: string): 'rtl' | 'ltr' {
  const arabicMatches = text.match(/[\u0600-\u06FF]/g);
  const latinMatches = text.match(/[A-Za-z]/g);
  const arCount = arabicMatches ? arabicMatches.length : 0;
  const enCount = latinMatches ? latinMatches.length : 0;
  if (arCount > 0 && arCount >= enCount * 0.3) {
    return 'rtl';
  }
  return 'ltr';
}

function normalizeCitations(text: string): string {
  // Expand [p. 91, p. 92] or [pp. 91-92] or [Page 413] into canonical [[CITE:413]]
  let out = text.replace(
    /\[(?:pp?\.?|pages?|صفحة|ص)\s*(\d{1,3}(?:\s*[,،\-]\s*(?:pp?\.?\s*)?\d{1,3})*)\]/gi,
    (_full, inner: string) => {
      const nums = inner.match(/\d{1,3}/g);
      if (!nums) return _full;
      return nums.map((n) => `[[CITE:${n}]]`).join(' ');
    }
  );
  out = out.replace(
    /\((?:p\.|page)\s*(\d{1,3})\)/gi,
    (_full, num: string) => `[[CITE:${num}]]`
  );
  return out;
}

function renderInline(
  raw: string,
  onSelectPage: (pageNum: number) => void,
  activePage: number
): React.ReactNode[] {
  const text = normalizeCitations(raw);
  const tokenRegex =
    /(\[\[CITE:(\d{1,3})\]\]|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))/g;

  const nodes: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let k = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(text.slice(lastIdx, match.index));
    }

    if (match[2]) {
      const pageNum = parseInt(match[2], 10);
      const isCurrent = pageNum === activePage;
      nodes.push(
        <button
          key={`cite_${k++}`}
          type="button"
          dir="ltr"
          onClick={() => onSelectPage(pageNum)}
          className={`citation-pill ${isCurrent ? 'citation-pill--active' : ''}`}
          title={`Inspect PDF Page ${pageNum}`}
        >
          <FileText size={11} />
          <span>p.{pageNum}</span>
        </button>
      );
    } else if (match[3] !== undefined) {
      nodes.push(
        <code key={`code_${k++}`} dir="ltr" className="inline-tech-code">
          {match[3]}
        </code>
      );
    } else if (match[4] !== undefined) {
      nodes.push(
        <strong key={`b_${k++}`}>
          {renderInline(match[4], onSelectPage, activePage)}
        </strong>
      );
    } else if (match[5] !== undefined) {
      nodes.push(
        <em key={`i_${k++}`}>
          {renderInline(match[5], onSelectPage, activePage)}
        </em>
      );
    } else if (match[6] !== undefined && match[7] !== undefined) {
      nodes.push(
        <a key={`a_${k++}`} href={match[7]} target="_blank" rel="noreferrer">
          {match[6]}
        </a>
      );
    }

    lastIdx = tokenRegex.lastIndex;
  }

  if (lastIdx < text.length) {
    nodes.push(text.slice(lastIdx));
  }

  return nodes;
}

export const MarkdownWithCitations: React.FC<Props> = ({
  content,
  onSelectPage,
  activePage,
}) => {
  const overallDir = detectTextDir(content);
  const blocks: React.ReactNode[] = [];

  // Split out fenced code blocks first
  const segments = content.split(/(```[\s\S]*?```)/g);

  segments.forEach((seg, segIdx) => {
    if (seg.startsWith('```') && seg.endsWith('```')) {
      const firstNewline = seg.indexOf('\n');
      const codeBody =
        firstNewline !== -1
          ? seg.slice(firstNewline + 1, -3).replace(/\n$/, '')
          : seg.slice(3, -3);
      blocks.push(
        <pre key={`pre_${segIdx}`} dir="ltr" className="cli-code-block">
          <code>{codeBody}</code>
        </pre>
      );
      return;
    }

    const lines = seg.split('\n');
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      // Headings
      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const inner = renderInline(headingMatch[2], onSelectPage, activePage);
        const Tag = (`h${level}` as unknown) as 'h1' | 'h2' | 'h3' | 'h4';
        blocks.push(
          <Tag key={`h_${segIdx}_${i}`} dir="auto">
            {inner}
          </Tag>
        );
        i++;
        continue;
      }

      // Horizontal rule
      if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
        blocks.push(
          <hr
            key={`hr_${segIdx}_${i}`}
            style={{ border: 'none', borderTop: '1px solid var(--border-subtle)', margin: '0.85rem 0' }}
          />
        );
        i++;
        continue;
      }

      // Unordered list
      if (/^[-*•]\s+/.test(trimmed)) {
        const items: React.ReactNode[] = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          const itemTxt = lines[i].trim().replace(/^[-*•]\s+/, '');
          items.push(
            <li key={`ul_item_${i}`} dir="auto">
              {renderInline(itemTxt, onSelectPage, activePage)}
            </li>
          );
          i++;
        }
        blocks.push(<ul key={`ul_${segIdx}_${i}`}>{items}</ul>);
        continue;
      }

      // Ordered list
      if (/^\d+[.)]\s+/.test(trimmed)) {
        const items: React.ReactNode[] = [];
        while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
          const itemTxt = lines[i].trim().replace(/^\d+[.)]\s+/, '');
          items.push(
            <li key={`ol_item_${i}`} dir="auto">
              {renderInline(itemTxt, onSelectPage, activePage)}
            </li>
          );
          i++;
        }
        blocks.push(<ol key={`ol_${segIdx}_${i}`}>{items}</ol>);
        continue;
      }

      // Paragraph accumulation
      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^(#{1,4}\s+|[-*•]\s+|\d+[.)]\s+|-{3,}|\*{3,})/.test(lines[i].trim())
      ) {
        paraLines.push(lines[i].trim());
        i++;
      }
      if (paraLines.length > 0) {
        blocks.push(
          <p key={`p_${segIdx}_${i}`} dir="auto">
            {renderInline(paraLines.join(' '), onSelectPage, activePage)}
          </p>
        );
      }
    }
  });

  return (
    <div className="bilingual-prose" dir={overallDir}>
      {blocks}
    </div>
  );
};
