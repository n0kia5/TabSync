import React, { useEffect, useRef, useState } from 'react';

interface EditableNumericValueProps {
  value: number;
  formatDisplay: (value: number) => string;
  formatEdit?: (value: number) => string;
  min?: number;
  max?: number;
  integer?: boolean;
  onCommit: (value: number) => void;
  className?: string;
  style?: React.CSSProperties;
  title?: string;
}

/**
 * Normalizes full-width Japanese digits/punctuation (e.g. `３`, `－`, `．`)
 * so numeric input works smoothly even if IME is active.
 */
function normalizeNumericInput(raw: string): string {
  return raw
    .trim()
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[＋]/g, '+')
    .replace(/[－ー−]/g, '-')
    .replace(/[．]/g, '.')
    .replace(/[^\d.+\-]/g, '');
}

/**
 * Cubase-style numeric readout that turns into a pre-selected inline text input
 * on double-click. Commits on Enter or blur; cancels on Escape.
 */
export const EditableNumericValue: React.FC<EditableNumericValueProps> = ({
  value,
  formatDisplay,
  formatEdit,
  min,
  max,
  integer = false,
  onCommit,
  className = '',
  style,
  title = 'ダブルクリックで数値を直接入力',
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const startEditing = () => {
    cancelledRef.current = false;
    setDraft(formatEdit ? formatEdit(value) : String(value));
    setEditing(true);
  };

  const commitDraft = () => {
    if (cancelledRef.current) {
      setEditing(false);
      return;
    }
    const normalized = normalizeNumericInput(draft);
    const parsed = Number(normalized);
    if (normalized !== '' && Number.isFinite(parsed)) {
      let next = integer ? Math.round(parsed) : Math.round(parsed * 1000) / 1000;
      if (min !== undefined) next = Math.max(min, next);
      if (max !== undefined) next = Math.min(max, next);
      onCommit(next);
    }
    setEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      commitDraft();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelledRef.current = true;
      setEditing(false);
    }
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        inputMode={integer ? 'numeric' : 'decimal'}
        className={`editable-num-input ${className}`}
        style={style}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitDraft}
        onKeyDown={handleKeyDown}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      />
    );
  }

  return (
    <span
      className={`editable-num-display ${className}`}
      style={style}
      title={title}
      onDoubleClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        startEditing();
      }}
    >
      {formatDisplay(value)}
    </span>
  );
};
