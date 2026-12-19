'use client';

import { useEffect, useState } from 'react';
import { cleanMarkdown, fewerLineBreaks, findMarkdown, platformLength, PLATFORM_LIMIT, toggleBold, toggleBullets, toggleItalic, toggleNumbers, toPlain } from '@/domain/format';

/**
 * Formatting that the platforms actually display (UX redesign). X, LinkedIn and
 * Threads show Markdown as literal symbols, so this toolbar never inserts
 * Markdown: bold and italic use Unicode letters, lists use real bullet and
 * number characters, and "Clean up Markdown" converts pasted Markdown. Every
 * change goes through the normal text state, so undo, recovery and the explicit
 * save still apply.
 */
type Props = {
  textarea: React.RefObject<HTMLTextAreaElement | null>;
  text: string;
  platform: string;
  disabled?: boolean;
  /** Every edit goes through here so the editor can record history and keep the caret. */
  onChange: (next: string, opts?: { selection?: [number, number]; focus?: boolean }) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  /** Workspace layout: the length moves to the section header, and a host element holds the AI check button (CS-100). */
  hideCount?: boolean;
  trailingRef?: (element: HTMLDivElement | null) => void;
};

function lineRange(text: string, start: number, end: number): [number, number] {
  const s = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const nl = text.indexOf('\n', end > start ? end - 1 : end);
  return [start === end && start > 0 && text[start - 1] === '\n' ? start : s, nl === -1 ? text.length : nl];
}

export function FormatToolbar({ textarea, text, platform, disabled, onChange, canUndo = false, canRedo = false, onUndo, onRedo, hideCount = false, trailingRef }: Props) {
  const [removed, setRemoved] = useState<number | null>(null);
  useEffect(() => {
    if (removed === null) return;
    const timer = setTimeout(() => setRemoved(null), 3500);
    return () => clearTimeout(timer);
  }, [removed]);
  const compact = fewerLineBreaks(text);
  const markdown = findMarkdown(text);
  const length = platformLength(text);
  const limit = PLATFORM_LIMIT[platform];

  function apply(scope: 'selection' | 'lines', fn: (s: string) => string) {
    const el = textarea.current;
    if (!el || disabled) return;
    let start = el.selectionStart;
    let end = el.selectionEnd;
    if (scope === 'lines') [start, end] = lineRange(text, start, end);
    else if (start === end) {
      // No selection: apply to the word under the cursor.
      const left = text.slice(0, start).search(/\S+$/);
      const right = text.slice(end).search(/\s|$/);
      start = left === -1 ? start : left;
      end = end + (right === -1 ? 0 : right);
    }
    const middle = fn(text.slice(start, end));
    const next = text.slice(0, start) + middle + text.slice(end);
    onChange(next, { selection: [start, start + middle.length], focus: true });
  }

  const btn =
    'inline-flex min-h-9 min-w-9 items-center justify-center rounded-md border border-line bg-card px-2 text-sm hover:border-ink disabled:opacity-50';
  const historyBtn =
    'inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-line bg-card px-2 text-lg hover:border-ink disabled:opacity-50';
  return (
    <div className="flex flex-col gap-2">
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={historyBtn} disabled={disabled || !canUndo} onClick={onUndo} aria-label="Undo edit" title="Undo (Ctrl/Cmd+Z)"><span aria-hidden="true">↶</span></button>
        <button type="button" className={historyBtn} disabled={disabled || !canRedo} onClick={onRedo} aria-label="Redo edit" title="Redo (Shift+Ctrl/Cmd+Z)"><span aria-hidden="true">↷</span></button>
        <button type="button" className={`${btn} font-bold`} disabled={disabled} onClick={() => apply('selection', toggleBold)} aria-label="Bold (Unicode letters)" title="Bold (special letters; screen readers may spell them out)">
          B
        </button>
        <button type="button" className={`${btn} italic`} disabled={disabled} onClick={() => apply('selection', toggleItalic)} aria-label="Italic (Unicode letters)" title="Italic (special letters)">
          I
        </button>
        <button type="button" className={btn} disabled={disabled} onClick={() => apply('lines', toggleBullets)} aria-label="Bulleted list">
          • List
        </button>
        <button type="button" className={btn} disabled={disabled} onClick={() => apply('lines', toggleNumbers)} aria-label="Numbered list">
          1. List
        </button>
        <button type="button" className={btn} disabled={disabled} onClick={() => apply('selection', toPlain)} aria-label="Remove bold and italic from the selection">
          Clear style
        </button>
        <button type="button" className={btn} disabled={disabled || compact === text} onClick={() => {
          setRemoved((text.match(/\n/g)?.length ?? 0) - (compact.match(/\n/g)?.length ?? 0));
          onChange(compact, { focus: true });
        }}>Fewer line breaks</button>
        {removed !== null ? <span role="status" className="text-sm">{removed} fewer line breaks</span> : null}
        {trailingRef ? <div ref={trailingRef} className="ml-auto flex items-center gap-2" data-toolbar-trailing /> : null}
        {hideCount ? null : <span className="ml-auto text-xs tabular-nums text-ink-soft">
          {length.toLocaleString('en-GB')}
          {limit ? ` / ${limit.toLocaleString('en-GB')}` : ''} characters
          {limit && length > limit ? <strong className="ml-1 text-block">Over the {platform} limit</strong> : null}
        </span>}
      </div>
      {markdown.length > 0 ? (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-paper px-3 py-2 text-sm">
          <span>
            This text contains Markdown ({markdown.map((m) => m.kind).join(', ')}). {platform || 'The platform'} will show those symbols as typed.
          </span>
          <button type="button" className="underline" disabled={disabled} onClick={() => onChange(cleanMarkdown(text), { focus: true })}>
            Clean up Markdown
          </button>
        </div>
      ) : null}
    </div>
  );
}
