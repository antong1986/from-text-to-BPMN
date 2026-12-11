import { useEffect, useId, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Check, Clipboard, Download, Info, LoaderCircle, X } from 'lucide-react';
import type { BpmnUserFlowResponse } from '@workspace/api-client-react';
import type { Language, StudioCopy } from '../i18n';
import { downloadFile } from '../utils/downloadFile';
import { sanitizeUserFlowMermaid } from '../utils/userFlowMermaid';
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

const svgPresentationProperties = [
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-opacity',
  'opacity',
  'font-family',
  'font-size',
  'font-style',
  'font-weight',
  'text-anchor',
  'dominant-baseline',
  'paint-order',
  'marker-start',
  'marker-mid',
  'marker-end',
  'vector-effect',
  'visibility',
  'display',
  'shape-rendering',
  'clip-path',
  'filter',
  'mask',
] as const;

function serializeFigmaCompatibleSvg(source: SVGSVGElement): string {
  const exported = source.cloneNode(true) as SVGSVGElement;
  exported.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  exported.setAttribute('xml:space', 'preserve');
  const { width, height } = exported.viewBox.baseVal;
  if (width > 0 && height > 0) {
    exported.setAttribute('width', String(width));
    exported.setAttribute('height', String(height));
  }

  const sourceNodes = [source, ...Array.from(source.querySelectorAll<SVGElement>('*'))];
  const exportedNodes = [exported, ...Array.from(exported.querySelectorAll<SVGElement>('*'))];

  sourceNodes.forEach((sourceNode, index) => {
    const exportedNode = exportedNodes[index];
    if (!exportedNode) return;

    const computedStyle = window.getComputedStyle(sourceNode);
    svgPresentationProperties.forEach((property) => {
      const value = computedStyle.getPropertyValue(property).trim();
      if (value) exportedNode.setAttribute(property, value);
    });
  });

  exported.querySelectorAll('.node rect, .node polygon, .node circle').forEach((shape) => {
    shape.setAttribute('fill', '#FFFFFF');
    shape.setAttribute('stroke', '#64748B');
    shape.setAttribute('stroke-width', '1.5');
    if (shape.tagName.toLowerCase() === 'rect') shape.setAttribute('rx', '6');
  });

  exported.querySelectorAll('.cluster rect').forEach((shape) => {
    shape.setAttribute('fill', '#F8FAFC');
    shape.setAttribute('stroke', '#CBD5E1');
    shape.setAttribute('stroke-width', '1.5');
    shape.setAttribute('rx', '8');
  });

  exported.querySelectorAll('.edgePath path, .flowchart-link').forEach((path) => {
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', '#475569');
    path.setAttribute('stroke-width', '1.5');
  });

  exported.querySelectorAll('marker path, .arrowheadPath').forEach((path) => {
    path.setAttribute('fill', '#475569');
    path.setAttribute('stroke', 'none');
  });

  exported.querySelectorAll('text, tspan').forEach((text) => {
    text.setAttribute('xml:space', 'preserve');
    text.setAttribute('fill', '#0F172A');
    text.setAttribute('font-family', 'Inter, Arial, sans-serif');
    text.setAttribute('font-size', '13px');
  });

  exported.querySelectorAll('[class], [style]').forEach((element) => {
    element.removeAttribute('class');
    element.removeAttribute('style');
  });
  exported.querySelectorAll('style').forEach((style) => style.remove());
  exported.setAttribute('style', 'background-color: transparent');
  return new XMLSerializer().serializeToString(exported);
}

function buildMarkdown(mermaid: string, copy: StudioCopy): string {
  return [
    `# ${copy.userFlowTitle}`,
    '',
    '```mermaid',
    mermaid.replace(/```/g, `\`\`${String.fromCharCode(0x200b)}\``),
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
  const safeMermaid = data?.mermaid ? sanitizeUserFlowMermaid(data.mermaid) : '';

  useEffect(() => {
    if (!open || !safeMermaid) {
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
          suppressErrorRendering: true,
          htmlLabels: false,
          flowchart: {
            htmlLabels: false,
            curve: 'linear',
            nodeSpacing: 60,
            rankSpacing: 65,
            padding: 16,
          },
          theme: 'base',
          themeVariables: {
            primaryColor: '#ffffff',
            primaryTextColor: '#0f172a',
            primaryBorderColor: '#cbd5e1',
            lineColor: '#64748b',
            secondaryColor: '#f8fafc',
            tertiaryColor: '#f1f5f9',
            clusterBkg: '#f8fafc',
            clusterBorder: '#cbd5e1',
            fontFamily: 'Inter, Arial, sans-serif',
          },
        });
        try {
          const { svg: rendered } = await mermaid.render(`user-flow-${chartId}`, safeMermaid);
          if (!cancelled) setSvg(rendered);
        } catch (error) {
          console.error('Could not render the generated User Flow Mermaid diagram.', error);
          if (!cancelled) setRenderError(true);
        }
      })
      .catch((error: unknown) => {
        console.error('Could not initialize the Mermaid renderer for User Flow.', error);
        if (!cancelled) setRenderError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [chartId, safeMermaid, open]);

  const copyCode = async () => {
    if (!safeMermaid) return;
    try {
      await navigator.clipboard.writeText(safeMermaid);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = safeMermaid;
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
    downloadFile(
      serializeFigmaCompatibleSvg(source),
      'image/svg+xml;charset=UTF-8',
      'user-flow.svg',
    );
  };

  const downloadMarkdown = () => {
    if (!data) return;
    downloadFile(
      buildMarkdown(safeMermaid, copy),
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
          {data?.mermaid && (
            <aside className="user-flow-figma-tip" role="note" data-testid="user-flow-figma-tip">
              <Info size={15} aria-hidden="true" />
              <span>{copy.userFlowFigmaTip}</span>
            </aside>
          )}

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
                    <div className="user-flow-render-error" role="alert" data-testid="status-user-flow-render-error">
                      <p>{copy.userFlowRenderError}</p>
                      <pre data-testid="code-user-flow-render-fallback"><code>{safeMermaid}</code></pre>
                    </div>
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
