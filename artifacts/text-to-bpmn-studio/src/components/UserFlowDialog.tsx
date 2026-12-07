import { useEffect, useId, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Check, Clipboard, Download, LoaderCircle, X } from 'lucide-react';
import type { BpmnUserFlowResponse } from '@workspace/api-client-react';
import type { Language, StudioCopy } from '../i18n';
import { downloadFile } from '../utils/downloadFile';
import './UserFlowDialog.css';

type Props = {
  open: boolean;
  loading: boolean;
  error: string;
  data: BpmnUserFlowResponse | null;
  language: Language;
  copy: StudioCopy;
  onOpenChange: (open: boolean) => void;
};

function buildMarkdown(data: BpmnUserFlowResponse, copy: StudioCopy): string {
  return [
    `# ${copy.userFlowTitle}`,
    '',
    '```mermaid',
    data.mermaid.replace(/```/g, `\`\`${String.fromCharCode(0x200b)}\``),
    '```',
    '',
  ].join('\n');
}

export default function UserFlowDialog({
  open,
  loading,
  error,
  data,
  language,
  copy,
  onOpenChange,
}: Props) {
  const chartId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const chartRef = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState('');
  const [renderError, setRenderError] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !data?.mermaid) {
      setSvg('');
      setRenderError(false);
      return;
    }

    let cancelled = false;
    setSvg('');
    setRenderError(false);
    void import('mermaid')
      .then(async ({ default: mermaid }) => {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'neutral',
        });
        return mermaid.render(`user-flow-${chartId}`, data.mermaid);
      })
      .then(({ svg: rendered }) => {
        if (!cancelled) setSvg(rendered);
      })
      .catch(() => {
        if (!cancelled) setRenderError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [chartId, data?.mermaid, open]);

  const copyCode = async () => {
    if (!data?.mermaid) return;
    try {
      await navigator.clipboard.writeText(data.mermaid);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = data.mermaid;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  const downloadSvg = () => {
    const source = chartRef.current?.querySelector('svg');
    if (!source) return;
    const exported = source.cloneNode(true) as SVGSVGElement;
    if (!exported.hasAttribute('xmlns')) {
      exported.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    }
    downloadFile(
      new XMLSerializer().serializeToString(exported),
      'image/svg+xml;charset=UTF-8',
      'user-flow.svg',
    );
  };

  const downloadMarkdown = () => {
    if (!data) return;
    downloadFile(
      buildMarkdown(data, copy),
      'text/markdown;charset=UTF-8',
      'user-flow.md',
    );
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="user-flow-overlay" />
        <Dialog.Content
          className="user-flow-modal"
          lang={language}
          aria-describedby="user-flow-description"
          data-testid="modal-user-flow"
        >
          <div className="user-flow-header">
            <div>
              <Dialog.Title className="user-flow-title">{copy.userFlowTitle}</Dialog.Title>
              <Dialog.Description id="user-flow-description" className="user-flow-description">
                {copy.userFlowDescription}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="user-flow-close" aria-label={copy.close} data-testid="button-close-user-flow">
                <X size={17} aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          <div className="user-flow-actions">
            <button type="button" onClick={()=>void copyCode()} disabled={!data} data-testid="button-copy-user-flow">
              {copied ? <Check size={14} aria-hidden="true" /> : <Clipboard size={14} aria-hidden="true" />}
              {copied ? copy.userFlowCopied : copy.userFlowCopyCode}
            </button>
            <button type="button" onClick={downloadSvg} disabled={!svg} data-testid="button-download-user-flow-svg">
              <Download size={14} aria-hidden="true" />{copy.userFlowDownloadSvg}
            </button>
            <button type="button" onClick={downloadMarkdown} disabled={!data} data-testid="button-download-user-flow-markdown">
              <Download size={14} aria-hidden="true" />{copy.userFlowDownloadMarkdown}
            </button>
          </div>

          <div className="user-flow-body">
            {loading && (
              <div className="user-flow-loading" role="status" aria-live="polite" data-testid="status-user-flow-loading">
                <LoaderCircle className="user-flow-loader" size={20} aria-hidden="true" />
                <span>{copy.userFlowGenerating}</span>
              </div>
            )}
            {error && <div className="user-flow-error" role="alert" data-testid="status-user-flow-error">{error}</div>}
            {data && (
              <>
                <section className="user-flow-section" aria-labelledby="user-flow-diagram-heading">
                  <h3 id="user-flow-diagram-heading">{copy.userFlowDiagram}</h3>
                  {renderError ? (
                    <div className="user-flow-render-error" role="alert">{copy.userFlowRenderError}</div>
                  ) : (
                    <div className="user-flow-chart-scroll">
                      <div
                        ref={chartRef}
                        className="user-flow-chart"
                        dangerouslySetInnerHTML={{ __html: svg }}
                        data-testid="diagram-user-flow"
                      />
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
