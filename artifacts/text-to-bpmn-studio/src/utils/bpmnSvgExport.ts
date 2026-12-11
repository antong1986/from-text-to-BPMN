const SVG_NS = 'http://www.w3.org/2000/svg';
const BPMN_NS = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
const ARROW_MARKER_ID = 'bpmn-arrow-end';
const ARROW_COLOR = '#22242a';

type MarkerReference = 'marker-end' | 'marker-start';

function descendants(root: Element): Element[] {
  const result: Element[] = [];
  const visit = (parent: Element) => {
    for (const child of Array.from(parent.childNodes)) {
      if (child.nodeType !== 1) continue;
      const element = child as Element;
      result.push(element);
      visit(element);
    }
  };
  visit(root);
  return result;
}

function hasClass(element: Element, name: string): boolean {
  return (element.getAttribute('class') ?? '').split(/\s+/).includes(name);
}

function readStyle(style: string, property: string): string | null {
  let value: string | null = null;
  for (const declaration of style.split(';')) {
    const separator = declaration.indexOf(':');
    if (separator < 0) continue;
    if (declaration.slice(0, separator).trim().toLowerCase() === property) {
      value = declaration.slice(separator + 1).replace(/\s*!important\s*$/i, '').trim();
    }
  }
  return value;
}

function updateStyle(
  style: string,
  changes: Record<string, string | null>,
): string {
  const retained = style.split(';').filter((declaration) => {
    const separator = declaration.indexOf(':');
    if (separator < 0) return declaration.trim().length > 0;
    return !(declaration.slice(0, separator).trim().toLowerCase() in changes);
  });
  for (const [property, value] of Object.entries(changes)) {
    if (value) retained.push(`${property}: ${value}`);
  }
  return retained.join('; ');
}

function setInlinePaint(element: Element): void {
  element.setAttribute('fill', ARROW_COLOR);
  element.setAttribute('stroke', ARROW_COLOR);
  element.setAttribute('stroke-width', '1');
  element.setAttribute(
    'style',
    updateStyle(element.getAttribute('style') ?? '', {
      fill: ARROW_COLOR,
      stroke: ARROW_COLOR,
      'stroke-width': '1',
    }),
  );
}

function normalizeMarker(marker: Element): void {
  marker.setAttribute('markerUnits', 'strokeWidth');
  marker.setAttribute('orient', 'auto');
  if (!marker.hasAttribute('refX')) marker.setAttribute('refX', '11');
  if (!marker.hasAttribute('refY')) marker.setAttribute('refY', '10');

  for (const shape of descendants(marker).filter(
    (element) => element.localName === 'path' || element.localName === 'polygon',
  )) {
    setInlinePaint(shape);
  }
}

function parseLocalMarkerId(value: string | null): string | null {
  const match = value?.trim().match(/^url\(\s*(['"]?)\s*#([^'"\s)]+)\1\s*\)$/i);
  return match?.[2] ?? null;
}

function getReferenceValue(element: Element, reference: MarkerReference): string | null {
  const attribute = element.getAttribute(reference);
  return attribute?.trim()
    ? attribute
    : readStyle(element.getAttribute('style') ?? '', reference);
}

function setReferenceValue(
  element: Element,
  reference: MarkerReference,
  value: string | null,
): void {
  if (value) element.setAttribute(reference, value);
  else element.removeAttribute(reference);
  element.setAttribute(
    'style',
    updateStyle(element.getAttribute('style') ?? '', { [reference]: null }),
  );
}

function addStandardArrowMarker(document: XMLDocument, defs: Element): Element {
  let marker = descendants(defs).find(
    (element) => element.localName === 'marker' && element.getAttribute('id') === ARROW_MARKER_ID,
  );
  if (!marker) {
    marker = document.createElementNS(SVG_NS, 'marker');
    marker.setAttribute('id', ARROW_MARKER_ID);
    defs.appendChild(marker);
  }
  marker.setAttribute('viewBox', '0 0 20 20');
  marker.setAttribute('refX', '11');
  marker.setAttribute('refY', '10');
  marker.setAttribute('markerWidth', '10');
  marker.setAttribute('markerHeight', '10');
  marker.setAttribute('markerUnits', 'strokeWidth');
  marker.setAttribute('orient', 'auto');

  let path = descendants(marker).find((element) => element.localName === 'path');
  if (!path) {
    path = document.createElementNS(SVG_NS, 'path');
    marker.appendChild(path);
  }
  path.setAttribute('d', 'M 1 5 L 11 10 L 1 15 Z');
  setInlinePaint(path);
  return marker;
}

/**
 * Makes bpmn-js connection arrowheads self-contained in the downloaded SVG.
 */
export function prepareBpmnSvgForDownload(svg: string, bpmnXml: string): string {
  const document = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = document.documentElement;
  if (
    root.localName !== 'svg' ||
    root.namespaceURI !== SVG_NS ||
    document.getElementsByTagName('parsererror').length > 0
  ) {
    throw new Error('SVG export is invalid.');
  }

  const bpmnDocument = new DOMParser().parseFromString(bpmnXml, 'application/xml');
  if (bpmnDocument.getElementsByTagName('parsererror').length > 0) {
    throw new Error('BPMN source XML is invalid.');
  }
  const flowIds = new Set(
    [...Array.from(bpmnDocument.getElementsByTagNameNS(BPMN_NS, 'sequenceFlow')),
      ...Array.from(bpmnDocument.getElementsByTagNameNS(BPMN_NS, 'messageFlow'))]
      .map((flow) => flow.getAttribute('id'))
      .filter((id): id is string => Boolean(id)),
  );

  root.setAttribute('xmlns', SVG_NS);
  let defs = descendants(root).find((element) => element.localName === 'defs');
  if (!defs) {
    defs = document.createElementNS(SVG_NS, 'defs');
    root.insertBefore(defs, root.firstChild);
  }

  const markers = descendants(defs).filter((element) => element.localName === 'marker');
  markers.forEach(normalizeMarker);
  const markerIds = new Set(
    markers.map((marker) => marker.getAttribute('id')).filter((id): id is string => Boolean(id)),
  );

  let needsFallback = false;
  for (const connection of descendants(root).filter(
    (element) => element.localName === 'g' && hasClass(element, 'djs-connection'),
  )) {
    const isArrowFlow = flowIds.has(connection.getAttribute('data-element-id') ?? '');
    const lines = descendants(connection).filter(
      (element) =>
        (element.localName === 'path' || element.localName === 'polyline') &&
        !hasClass(element, 'djs-hit') &&
        (element.hasAttribute('d') || element.hasAttribute('points')),
    );
    for (const line of lines) {
      const endId = parseLocalMarkerId(getReferenceValue(line, 'marker-end'));
      if (endId && markerIds.has(endId)) {
        setReferenceValue(line, 'marker-end', `url(#${endId})`);
      } else if (isArrowFlow) {
        needsFallback = true;
        setReferenceValue(line, 'marker-end', `url(#${ARROW_MARKER_ID})`);
      } else {
        setReferenceValue(line, 'marker-end', null);
      }

      const startValue = getReferenceValue(line, 'marker-start');
      if (startValue !== null) {
        const startId = parseLocalMarkerId(startValue);
        setReferenceValue(
          line,
          'marker-start',
          startId && markerIds.has(startId) ? `url(#${startId})` : null,
        );
      }
    }
  }

  if (needsFallback) {
    const fallback = addStandardArrowMarker(document, defs);
    markerIds.add(fallback.getAttribute('id') ?? ARROW_MARKER_ID);
  }

  return new XMLSerializer().serializeToString(document);
}
