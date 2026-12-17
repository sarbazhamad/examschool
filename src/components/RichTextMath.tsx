import React from 'react';
import katex from 'katex';

interface RichTextMathProps {
  text: string;
  className?: string;
}

/**
 * Safely renders mixed Kurdish/Arabic/English text with inline ($...$) and block ($$...$$) LaTeX
 * via KaTeX without injecting raw untrusted HTML.
 */
export const RichTextMath: React.FC<RichTextMathProps> = ({ text, className = '' }) => {
  if (!text) return null;

  // Split on $$...$$ or $...$
  const tokens: { type: 'text' | 'inline' | 'display'; value: string }[] = [];
  const regex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('$$') && raw.endsWith('$$')) {
      tokens.push({ type: 'display', value: raw.slice(2, -2).trim() });
    } else {
      tokens.push({ type: 'inline', value: raw.slice(1, -1).trim() });
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return (
    <span className={className}>
      {tokens.map((tok, idx) => {
        if (tok.type === 'text') {
          return <React.Fragment key={idx}>{tok.value}</React.Fragment>;
        }
        try {
          const html = katex.renderToString(tok.value, {
            displayMode: tok.type === 'display',
            throwOnError: false,
            strict: false,
          });
          return (
            <span
              key={idx}
              dir="ltr"
              className={
                tok.type === 'display'
                  ? 'my-2 block overflow-x-auto text-center'
                  : 'inline-block align-middle mx-0.5'
              }
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        } catch {
          return (
            <code key={idx} dir="ltr" className="font-mono text-xs bg-slate-100 px-1 rounded">
              {tok.value}
            </code>
          );
        }
      })}
    </span>
  );
};
