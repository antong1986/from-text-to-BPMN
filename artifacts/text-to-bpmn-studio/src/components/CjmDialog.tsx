import { useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Download, X } from 'lucide-react';
import { toPng, toSvg } from 'html-to-image';
import type { BpmnCjmResponse } from '@workspace/api-client-react';
import type { Language, StudioCopy } from '../i18n';
import { downloadFile } from '../utils/downloadFile';
import { buildCjmCsv, buildCjmMarkdown } from '../utils/cjmExports';
import './CjmDialog.css';

type Props = {
  open: boolean;
  loading: boolean;
  error: string;
  data: BpmnCjmResponse | null;
  language: Language;
  copy: StudioCopy;
  onOpenChange: (open: boolean) => void;
  onRetry?: () => void;
};

function EmotionIndicator({ description, score, emoji, label, testId }: { description: string; score: number; emoji: string; label: string; testId: string }) {
  const boundedScore = Math.max(-2, Math.min(2, score));
  const tone = boundedScore < 0 ? `negative-${Math.abs(boundedScore)}` : boundedScore > 0 ? `positive-${boundedScore}` : 'neutral';
  return (
    <div className={`cjm-emotion cjm-emotion-${tone}`} data-testid={testId} aria-label={`${label}: ${description}, ${score}`}>
      <span className="cjm-emotion-emoji" aria-hidden="true">{emoji}</span>
      <span className="cjm-emotion-copy">{description}</span>
      <span className="cjm-emotion-score">{score > 0 ? '+' : ''}{score}</span>
    </div>
  );
}

export default function CjmDialog({ open, loading, error, data, language, copy, onOpenChange, onRetry }: Props) {
  const [exportError, setExportError] = useState('');
  const [exportingFormat, setExportingFormat] = useState<'png' | 'svg' | null>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const canExport = Boolean(data?.hasHumanPersona && data.persona && data.stages.length);
  const downloadMarkdown = () => {
    if (!data || !canExport) return;
    setExportError('');
    try { downloadFile(buildCjmMarkdown(data, copy), 'text/markdown;charset=UTF-8', 'customer-journey-map.md'); }
    catch { setExportError(copy.cjmGenerationError); }
  };
  const downloadCsv = () => {
    if (!data || !canExport) return;
    setExportError('');
    try { downloadFile(buildCjmCsv(data, copy), 'text/csv;charset=UTF-8', 'customer-journey-map.csv'); }
    catch { setExportError(copy.cjmGenerationError); }
  };
  const downloadImage = async (format: 'png' | 'svg') => {
    const capture = exportRef.current;
    const matrixScroll = capture?.querySelector<HTMLElement>('[data-testid="scroll-cjm-matrix"]');
    const matrix = capture?.querySelector<HTMLElement>('[data-testid="table-cjm-stages"]');
    if (!capture || !matrixScroll || !matrix || !canExport || exportingFormat) return;

    setExportingFormat(format);
    setExportError('');
    const originalCaptureStyles = {
      width: capture.style.width,
      minWidth: capture.style.minWidth,
      maxWidth: capture.style.maxWidth,
      padding: capture.style.padding,
      backgroundColor: capture.style.backgroundColor,
      boxSizing: capture.style.boxSizing,
    };
    const originalScrollStyles = {
      width: matrixScroll.style.width,
      minWidth: matrixScroll.style.minWidth,
      maxWidth: matrixScroll.style.maxWidth,
      overflow: matrixScroll.style.overflow,
      overflowX: matrixScroll.style.overflowX,
    };

    try {
      const tableWidth = Math.max(matrix.scrollWidth, matrixScroll.scrollWidth);
      const expandedScrollWidth = tableWidth + 2;
      const captureWidth = expandedScrollWidth + 48;
      capture.style.width = `${captureWidth}px`;
      capture.style.minWidth = `${captureWidth}px`;
      capture.style.maxWidth = 'none';
      capture.style.padding = '24px';
      capture.style.backgroundColor = '#ffffff';
      capture.style.boxSizing = 'border-box';
      capture.classList.add('cjm-exporting');
      matrixScroll.style.width = `${expandedScrollWidth}px`;
      matrixScroll.style.minWidth = `${expandedScrollWidth}px`;
      matrixScroll.style.maxWidth = 'none';
      matrixScroll.style.overflow = 'visible';
      matrixScroll.style.overflowX = 'visible';

      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const imageOptions = {
        backgroundColor: '#ffffff',
        cacheBust: true,
        width: captureWidth,
        height: capture.scrollHeight,
      };
      const image = format === 'png'
        ? await toPng(capture, { ...imageOptions, pixelRatio: 2 })
        : await toSvg(capture, imageOptions);
      const imageBlob = await (await fetch(image)).blob();
      downloadFile(
        imageBlob,
        format === 'png' ? 'image/png' : 'image/svg+xml;charset=UTF-8',
        `customer-journey-map.${format}`,
      );
    } catch (cause) {
      console.error(`Could not export the Customer Journey Map as ${format.toUpperCase()}.`, cause);
      setExportError(format === 'png' ? copy.cjmExportPngError : copy.cjmExportSvgError);
    } finally {
      Object.assign(capture.style, originalCaptureStyles);
      capture.classList.remove('cjm-exporting');
      Object.assign(matrixScroll.style, originalScrollStyles);
      setExportingFormat(null);
    }
  };
  const rowDefinitions = [
    { key: 'actions', label: copy.cjmActions },
    { key: 'touchpoints', label: copy.cjmTouchpoints },
    { key: 'emotions', label: copy.cjmEmotions },
    { key: 'painPoints', label: copy.cjmPainPoints },
    { key: 'opportunities', label: copy.cjmOpportunities },
  ] as const;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="cjm-overlay" />
        <Dialog.Content className="cjm-modal" lang={language} aria-describedby="cjm-description" data-testid="modal-cjm">
          <header className="cjm-header">
            <div className="cjm-heading">
              <span className="cjm-kicker">{copy.cjmPersona}</span>
              <Dialog.Title className="cjm-title">{copy.cjmTitle}</Dialog.Title>
              <Dialog.Description id="cjm-description" className="cjm-description">{copy.cjmDescription}</Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="cjm-close" aria-label={copy.close} data-testid="button-close-cjm"><X size={17} aria-hidden="true" /></button>
            </Dialog.Close>
          </header>
          <div className="cjm-toolbar">
            <div className="cjm-toolbar-note">{data?.stages.length ? `${data.stages.length} · ${copy.cjmTitle}` : copy.cjmDescription}</div>
            <div className="cjm-export-actions">
              <button type="button" onClick={downloadMarkdown} disabled={!canExport} title={copy.cjmExportMarkdownTitle} data-testid="button-download-cjm-markdown">
                <Download size={13} aria-hidden="true" />{copy.cjmDownloadMarkdown}
              </button>
              <button type="button" onClick={downloadCsv} disabled={!canExport} title={copy.cjmExportCsvTitle} data-testid="button-download-cjm-csv">
                <Download size={13} aria-hidden="true" />{copy.cjmDownloadCsv}
              </button>
              <button type="button" onClick={() => void downloadImage('png')} disabled={!canExport || Boolean(exportingFormat)} title={copy.cjmExportPngTitle} data-testid="button-download-cjm-png">
                <Download size={13} aria-hidden="true" />{exportingFormat === 'png' ? copy.cjmDownloadingPng : copy.cjmDownloadPng}
              </button>
              <button type="button" onClick={() => void downloadImage('svg')} disabled={!canExport || Boolean(exportingFormat)} title={copy.cjmExportSvgTitle} data-testid="button-download-cjm-svg">
                <Download size={13} aria-hidden="true" />{exportingFormat === 'svg' ? copy.cjmDownloadingSvg : copy.cjmDownloadSvg}
              </button>
            </div>
          </div>
          <main className="cjm-body">
            {loading && (
              <div className="cjm-loading" role="status" aria-live="polite" data-testid="status-cjm-loading">
                <p>{copy.cjmLoading}</p>
                <div className="cjm-loading-lines" aria-hidden="true"><i /><i /><i /><i /></div>
              </div>
            )}
            {error && (
              <div className="cjm-error" role="alert" data-testid="status-cjm-error">
                <p>{error}</p>
                {onRetry && <button type="button" onClick={onRetry} data-testid="button-retry-cjm">{copy.tryAgain}</button>}
              </div>
            )}
            {exportError && <div className="cjm-error" role="alert" data-testid="status-cjm-export-error">{exportError}</div>}
            {data && !loading && !error && (
              <>
                {!data.hasHumanPersona || !data.persona ? (
                  <section className="cjm-no-persona" data-testid="status-cjm-no-persona">
                    <span className="cjm-no-persona-mark" aria-hidden="true">—</span>
                    <div><h3>{copy.cjmNoPersona}</h3><p>{data.message || copy.cjmNoPersonaDetail}</p></div>
                  </section>
                ) : (
                  <>
                    <div ref={exportRef} className="cjm-export-capture" data-testid="cjm-export-capture">
                      <section className="cjm-persona-card" data-testid="card-cjm-persona">
                        <div className="cjm-persona-monogram" aria-hidden="true">{data.persona.name.trim().charAt(0).toLocaleUpperCase()}</div>
                        <div className="cjm-persona-main">
                          <span className="cjm-persona-label">{copy.cjmPersona}</span>
                          <h3 data-testid="text-cjm-persona-name">{data.persona.name}</h3>
                          <p>{data.persona.summary}</p>
                        </div>
                        <div className="cjm-persona-goal"><span>{copy.cjmGoal}</span><p>{data.persona.goal}</p></div>
                      </section>
                      {data.message && <p className="cjm-result-note" data-testid="text-cjm-message">{data.message}</p>}
                      <div className="cjm-matrix-scroll" role="region" aria-label={copy.cjmTitle} tabIndex={0} data-testid="scroll-cjm-matrix">
                        <table className="cjm-matrix" data-testid="table-cjm-stages">
                          <thead>
                          <tr><th className="cjm-row-label cjm-corner">{copy.cjmStage}</th>
                              {data.stages.map((stage, index) => <th key={`${stage.stage}-${index}`} data-testid={`cjm-stage-heading-${index}`}><span className="cjm-stage-index">{String(index + 1).padStart(2, '0')}</span><span>{stage.stage}</span></th>)}
                            </tr>
                          </thead>
                          <tbody>
                            {rowDefinitions.map(({ key, label }) => (
                              <tr key={key}>
                                <th scope="row" className="cjm-row-label">{label}</th>
                                {data.stages.map((stage, index) => (
                                  <td key={`${key}-${index}`} data-testid={`cjm-cell-${key}-${index}`}>
                                    {key === 'emotions'
                                       ? <EmotionIndicator description={stage.emotions.description} score={stage.emotions.score} emoji={stage.emotions.emoji} label={copy.cjmScore} testId={`cjm-emotion-${index}`} />
                                      : stage[key].length
                                         ? <ul className="cjm-cell-list">{stage[key].map((item, itemIndex) => <li key={`${index}-${itemIndex}`} data-testid={`cjm-list-item-${key}-${index}-${itemIndex}`}>{item}</li>)}</ul>
                                        : <span className="cjm-empty-cell">{copy.cjmEmptyCell}</span>}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                    <div className="cjm-scroll-hint" aria-hidden="true">{language === 'ru' ? 'Прокрутите карту по горизонтали' : 'Scroll horizontally to explore each stage'}</div>
                  </>
                )}
              </>
            )}
          </main>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
