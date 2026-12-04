import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { SelectionAnchor } from './BPMNViewer';
import type { StudioCopy as UiText } from '../i18n';

const POPOVER_WIDTH = 320;
const MARGIN = 12;

export default function SelectionPromptPopover({
  anchor,
  count,
  copy,
  pending,
  error,
  onApply,
  onCancel,
}: {
  anchor: SelectionAnchor | null;
  count: number;
  copy: UiText;
  pending: boolean;
  error: string;
  onApply: (prompt: string) => void;
  onCancel: () => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const height = panel.current?.offsetHeight ?? 170;
    const maxLeft = window.innerWidth - POPOVER_WIDTH - MARGIN;
    const maxTop = window.innerHeight - height - MARGIN;
    if (!anchor) {
      setPosition({ left: Math.max(MARGIN, (window.innerWidth - POPOVER_WIDTH) / 2), top: Math.max(MARGIN, (window.innerHeight - height) / 2) });
      return;
    }
    setPosition({
      left: Math.max(MARGIN, Math.min(anchor.clientX + 8, maxLeft)),
      top: Math.max(MARGIN, Math.min(anchor.clientY + 8, maxTop)),
    });
  }, [anchor, error]);

  useEffect(() => { input.current?.focus(); }, []);

  const submit = () => {
    const value = prompt.trim();
    if (!value || pending) return;
    onApply(value);
  };

  return <div
    ref={panel}
    className="selection-popover"
    role="dialog"
    aria-label={copy.selectionPromptTitle(count)}
    data-testid="popover-selection-prompt"
    style={{ left: position?.left ?? -9999, top: position?.top ?? -9999, width: POPOVER_WIDTH }}
  >
    <div className="selection-popover-head">
      <span><Sparkles size={12} /> {copy.selectionPromptTitle(count)}</span>
      <button type="button" className="selection-popover-close" onClick={onCancel} aria-label={copy.selectionCancel} data-testid="button-close-selection-prompt"><X size={13} /></button>
    </div>
    <textarea
      ref={input}
      className="selection-popover-input"
      value={prompt}
      onChange={event => setPrompt(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(); }
      }}
      placeholder={copy.selectionPromptPlaceholder}
      disabled={pending}
      rows={3}
      data-testid="input-selection-prompt"
    />
    {error && <p className="selection-popover-error" role="alert" data-testid="status-selection-error">{error}</p>}
    <div className="selection-popover-actions">
      <button type="button" className="selection-cancel" onClick={onCancel} data-testid="button-cancel-selection">{copy.selectionCancel}</button>
      <button type="button" className="selection-apply" onClick={submit} disabled={!prompt.trim() || pending} data-testid="button-apply-selection">
        {pending ? copy.selectionApplying : copy.selectionApply}
      </button>
    </div>
  </div>;
}
