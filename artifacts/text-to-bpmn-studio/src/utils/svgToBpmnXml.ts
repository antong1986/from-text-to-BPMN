import type { BpmnGraph, BpmnNode } from '@workspace/api-client-react';
import type { Language } from '../i18n';
import { extractBpmnXmlModel, generateBpmnXmlFromJson } from './bpmnBuilder';

type Point = { x: number; y: number };
type Bounds = { x: number; y: number; width: number; height: number };
type Matrix = { a: number; b: number; c: number; d: number; e: number; f: number };
type SvgNode = { id: string; bounds: Bounds; center: Point; node: BpmnNode };
type SvgEdge = { from: string; to: string; waypoints: Point[]; condition?: string };

const SVG_NS = 'http://www.w3.org/2000/svg';
const BPMNDI_NS = 'http://www.omg.org/spec/BPMN/20100524/DI';
const DC_NS = 'http://www.omg.org/spec/DD/20100524/DC';
const DI_NS = 'http://www.omg.org/spec/DD/20100524/DI';
const EMBEDDED_BPMN_ID = 'text-to-bpmn-source-xml';
const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function embedBpmnXmlInSvg(svg: string, xml: string): string {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || root.namespaceURI !== SVG_NS || doc.querySelector('parsererror')) {
    throw new Error('SVG export is invalid.');
  }
  const metadata = doc.createElementNS(SVG_NS, 'metadata');
  metadata.setAttribute('id', EMBEDDED_BPMN_ID);
  metadata.textContent = xml;
  root.insertBefore(metadata, root.firstChild);
  return new XMLSerializer().serializeToString(doc);
}

function multiply(left: Matrix, right: Matrix): Matrix {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    e: left.a * right.e + left.c * right.f + left.e,
    f: left.b * right.e + left.d * right.f + left.f,
  };
}

function transformPoint(matrix: Matrix, point: Point): Point {
  return {
    x: matrix.a * point.x + matrix.c * point.y + matrix.e,
    y: matrix.b * point.x + matrix.d * point.y + matrix.f,
  };
}

function readTransform(value: string | null): Matrix {
  if (!value) return IDENTITY;
  let result = IDENTITY;
  const transforms = value.matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g);
  for (const [, name, rawValues] of transforms) {
    const values = rawValues.split(/[\s,]+/).map(Number).filter(Number.isFinite);
    let next = IDENTITY;
    if (name === 'matrix' && values.length >= 6) {
      next = { a: values[0], b: values[1], c: values[2], d: values[3], e: values[4], f: values[5] };
    } else if (name === 'translate' && values.length) {
      next = { ...IDENTITY, e: values[0], f: values[1] ?? 0 };
    } else if (name === 'scale' && values.length) {
      next = { ...IDENTITY, a: values[0], d: values[1] ?? values[0] };
    } else if (name === 'rotate' && values.length) {
      const radians = values[0] * Math.PI / 180;
      const rotation = { a: Math.cos(radians), b: Math.sin(radians), c: -Math.sin(radians), d: Math.cos(radians), e: 0, f: 0 };
      if (values.length >= 3) {
        const [cx, cy] = values.slice(1);
        next = multiply(multiply({ ...IDENTITY, e: cx, f: cy }, rotation), { ...IDENTITY, e: -cx, f: -cy });
      } else {
        next = rotation;
      }
    }
    result = multiply(result, next);
  }
  return result;
}

function getElementMatrix(element: Element, stopAt: Element): Matrix {
  const ancestors: Element[] = [];
  for (let current: Element | null = element; current && current !== stopAt.parentElement; current = current.parentElement) {
    ancestors.push(current);
    if (current === stopAt) break;
  }
  return ancestors.reverse().reduce((matrix, current) => multiply(matrix, readTransform(current.getAttribute('transform'))), IDENTITY);
}

function numberAttribute(element: Element, name: string): number {
  return Number(element.getAttribute(name) ?? 0);
}

function parseSvgPathPoints(path: string, includeControlPoints = true): Point[] {
  const tokens = path.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const points: Point[] = [];
  let command = '';
  let index = 0;
  let x = 0, y = 0, subpathX = 0, subpathY = 0;

  while (index < tokens.length) {
    if (/^[a-z]$/i.test(tokens[index])) command = tokens[index++];
    if (!command) break;
    const relative = command === command.toLowerCase();
    const upper = command.toUpperCase();
    const arity = upper === 'M' || upper === 'L' || upper === 'T' ? 2
      : upper === 'H' || upper === 'V' ? 1
        : upper === 'C' ? 6
          : upper === 'S' || upper === 'Q' ? 4
            : upper === 'A' ? 7 : 0;
    if (upper === 'Z') {
      x = subpathX;
      y = subpathY;
      command = '';
      continue;
    }
    if (!arity || index + arity > tokens.length || /^[a-z]$/i.test(tokens[index])) {
      command = '';
      continue;
    }
    const args = tokens.slice(index, index + arity).map(Number);
    index += arity;
    const point = (px: number, py: number) => ({ x: relative ? x + px : px, y: relative ? y + py : py });

    if (upper === 'H') {
      x = relative ? x + args[0] : args[0];
      points.push({ x, y });
    } else if (upper === 'V') {
      y = relative ? y + args[0] : args[0];
      points.push({ x, y });
    } else if (upper === 'A') {
      const endpoint = point(args[5], args[6]);
      x = endpoint.x;
      y = endpoint.y;
      points.push(endpoint);
    } else {
      const coordinatePairs = upper === 'C' ? [[args[0], args[1]], [args[2], args[3]], [args[4], args[5]]]
        : upper === 'S' || upper === 'Q' ? [[args[0], args[1]], [args[2], args[3]]]
          : [[args[0], args[1]]];
      const converted = coordinatePairs.map(([px, py]) => point(px, py));
      points.push(...(includeControlPoints ? converted : [converted[converted.length - 1]]));
      const endpoint = converted[converted.length - 1];
      x = endpoint.x;
      y = endpoint.y;
      if (upper === 'M') {
        subpathX = x;
        subpathY = y;
        command = relative ? 'l' : 'L';
      }
    }
  }
  return points;
}


type Geometry = { element: Element; points: Point[]; bounds: Bounds; closed: boolean };
type TextItem = { text: string; anchor: Point; center: Point };
type NodeDraft = { id: string; outline: Geometry; decorations: Geometry[]; texts: TextItem[]; label?: string };
type Line = { points: Point[]; markerStart: boolean; markerEnd: boolean; label?: string };

const BPMN_NS = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
const NON_RENDERED = 'defs,marker,clipPath,mask,pattern,symbol,metadata,title,desc';
const NODE_SNAP_DISTANCE = 40;

function styleValue(element: Element, name: string): string | null {
  const style = element.getAttribute('style') ?? '';
  const match = style.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i'));
  const value = match?.[1] ?? element.getAttribute(name);
  return value ? value.trim() : null;
}

function inheritedStyle(element: Element, name: string): string | null {
  for (let current: Element | null = element; current; current = current.parentElement) {
    const value = styleValue(current, name);
    if (value) return value;
  }
  return null;
}

function isRendered(element: Element): boolean {
  if (element.closest(NON_RENDERED)) return false;
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (/\bdjs-(hit|outline)\b/.test(current.getAttribute('class') ?? '')) return false;
    if (styleValue(current, 'display') === 'none' || styleValue(current, 'visibility') === 'hidden') return false;
  }
  return true;
}

function hasStroke(element: Element): boolean {
  const stroke = inheritedStyle(element, 'stroke');
  return stroke !== 'none' && stroke !== 'transparent' && Number(inheritedStyle(element, 'stroke-opacity') ?? 1) > 0;
}

function strokeWidth(element: Element): number {
  const value = Number.parseFloat(inheritedStyle(element, 'stroke-width') ?? '1');
  return Number.isFinite(value) ? value : 1;
}

function geometryPoints(element: Element): Point[] {
  const tag = element.localName;
  if (tag === 'rect') {
    const x = numberAttribute(element, 'x');
    const y = numberAttribute(element, 'y');
    const width = numberAttribute(element, 'width');
    const height = numberAttribute(element, 'height');
    return [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];
  }
  if (tag === 'circle' || tag === 'ellipse') {
    const cx = numberAttribute(element, 'cx');
    const cy = numberAttribute(element, 'cy');
    const rx = tag === 'circle' ? numberAttribute(element, 'r') : numberAttribute(element, 'rx');
    const ry = tag === 'circle' ? rx : numberAttribute(element, 'ry');
    return [{ x: cx - rx, y: cy - ry }, { x: cx + rx, y: cy - ry }, { x: cx + rx, y: cy + ry }, { x: cx - rx, y: cy + ry }];
  }
  if (tag === 'line') {
    return [
      { x: numberAttribute(element, 'x1'), y: numberAttribute(element, 'y1') },
      { x: numberAttribute(element, 'x2'), y: numberAttribute(element, 'y2') },
    ];
  }
  if (tag === 'polygon' || tag === 'polyline') {
    const values = (element.getAttribute('points') ?? '').match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
    const points: Point[] = [];
    for (let index = 0; index + 1 < values.length; index += 2) points.push({ x: values[index], y: values[index + 1] });
    return points;
  }
  if (tag === 'path') return parseSvgPathPoints(element.getAttribute('d') ?? '');
  return [];
}

function boundsOf(points: Point[]): Bounds {
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function readGeometry(element: Element, svgRoot: Element): Geometry | null {
  if (!isRendered(element)) return null;
  const matrix = getElementMatrix(element, svgRoot);
  const points = geometryPoints(element).map(point => transformPoint(matrix, point));
  if (points.length < 2 || points.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return null;
  const tag = element.localName;
  const closed = tag === 'rect' || tag === 'circle' || tag === 'ellipse' || tag === 'polygon' ||
    (tag === 'path' && /z/i.test(element.getAttribute('d') ?? ''));
  return { element, points, bounds: boundsOf(points), closed };
}

const GEOMETRY_SELECTOR = 'rect,circle,ellipse,polygon,polyline,path,line';
const area = (bounds: Bounds) => bounds.width * bounds.height;
const center = (bounds: Bounds): Point => ({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
const contains = (outer: Bounds, inner: Bounds, tolerance = 1) =>
  inner.x >= outer.x - tolerance && inner.y >= outer.y - tolerance &&
  inner.x + inner.width <= outer.x + outer.width + tolerance && inner.y + inner.height <= outer.y + outer.height + tolerance;
const containsPoint = (bounds: Bounds, point: Point, tolerance = 0) =>
  point.x >= bounds.x - tolerance && point.x <= bounds.x + bounds.width + tolerance &&
  point.y >= bounds.y - tolerance && point.y <= bounds.y + bounds.height + tolerance;
const distance = (left: Point, right: Point) => Math.hypot(left.x - right.x, left.y - right.y);

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function readTextItem(text: Element, svgRoot: Element): TextItem | null {
  if (text.closest(NON_RENDERED)) return null;
  const spans = Array.from(text.querySelectorAll('tspan'));
  const value = cleanText(spans.length ? spans.map(span => span.textContent ?? '').join(' ') : text.textContent ?? '');
  if (!value) return null;
  const matrix = getElementMatrix(text, svgRoot);
  const sources = spans.length ? spans : [text];
  const positioned = sources.map(item => ({
    x: Number(item.getAttribute('x') ?? text.getAttribute('x') ?? 0) || 0,
    y: Number(item.getAttribute('y') ?? text.getAttribute('y') ?? 0) || 0,
  }));
  const anchorMode = inheritedStyle(text, 'text-anchor');
  const estimatedWidth = Math.max(...sources.map(item => cleanText(item.textContent ?? '').length)) * 6;
  const xs = positioned.map(point => point.x), ys = positioned.map(point => point.y);
  const left = Math.min(...xs);
  const local = {
    x: anchorMode === 'middle' ? left : anchorMode === 'end' ? left - estimatedWidth / 2 : left + estimatedWidth / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2 - 4,
  };
  return { text: value, anchor: transformPoint(matrix, positioned[0]), center: transformPoint(matrix, local) };
}

function readTextItems(scope: Element, svgRoot: Element): TextItem[] {
  return Array.from(scope.querySelectorAll('text'))
    .map(text => readTextItem(text, svgRoot))
    .filter((item): item is TextItem => Boolean(item));
}

function joinTexts(items: TextItem[]): string {
  return cleanText([...items].sort((left, right) => left.anchor.y - right.anchor.y || left.anchor.x - right.anchor.x)
    .map(item => item.text).join(' '));
}

function isDiamond(geometry: Geometry): boolean {
  const { x, y, width, height } = geometry.bounds;
  if (!width || !height || width / height > 1.4 || height / width > 1.4) return false;
  const tolerance = Math.max(width, height) * 0.12;
  const near = (target: Point) => geometry.points.some(point => distance(point, target) <= tolerance);
  const tips = [{ x: x + width / 2, y }, { x: x + width, y: y + height / 2 }, { x: x + width / 2, y: y + height }, { x, y: y + height / 2 }];
  const corners = [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];
  return tips.every(near) && !corners.some(near);
}

function isCircleLike(geometry: Geometry): boolean {
  const tag = geometry.element.localName;
  if (tag === 'circle' || (tag === 'ellipse' && Math.abs(geometry.bounds.width - geometry.bounds.height) < 2)) return true;
  if (tag !== 'path') return false;
  const { width, height } = geometry.bounds;
  return width > 0 && Math.abs(width - height) <= Math.max(width, height) * 0.1 && /[aAcC]/.test(geometry.element.getAttribute('d') ?? '') && !isDiamond(geometry);
}

function classifyNode(draft: NodeDraft): Pick<BpmnNode, 'type' | 'gatewayType' | 'eventType'> {
  const id = draft.id.toLowerCase();
  const { outline, decorations } = draft;
  const { width, height } = outline.bounds;

  const taskKind = (): BpmnNode['type'] => {
    if (/(service|script|send|businessrule)task/.test(id)) return 'serviceTask';
    if (/(user|manual)task/.test(id)) return 'userTask';
    // A service-task gear has a real small <circle> hub; the user-task icon is built from curved paths only.
    const hasGear = decorations.some(item => (item.element.localName === 'circle' || item.element.localName === 'ellipse') &&
      item.bounds.width < Math.min(width, height) / 2);
    return hasGear ? 'serviceTask' : 'userTask';
  };
  const eventKind = (): Pick<BpmnNode, 'type' | 'eventType'> => {
    if (/startevent|start_event/.test(id)) return { type: 'start' };
    if (/endevent|end_event/.test(id)) return { type: 'end' };
    if (/intermediate|boundary/.test(id)) return { type: 'intermediateEvent', eventType: /throw/.test(id) ? 'throw' : 'catch' };
    const outlineCenter = center(outline.bounds);
    const innerRing = decorations.some(item => isCircleLike(item) && item.bounds.width >= width * 0.75 && distance(center(item.bounds), outlineCenter) < 3);
    if (innerRing) return { type: 'intermediateEvent', eventType: 'catch' };
    return { type: strokeWidth(outline.element) >= 3 ? 'end' : 'start' };
  };

  if (/gateway/.test(id)) return { type: 'gateway', ...(/parallel/.test(id) ? { gatewayType: 'parallel' as const } : {}) };
  if (/event/.test(id)) return eventKind();
  if (/task|activity|subprocess|callactivity/.test(id)) return { type: taskKind() };

  if (outline.element.localName === 'rect' || (width > 70 && height > 50) || width / Math.max(height, 1) > 1.3) return { type: taskKind() };
  if (isDiamond(outline)) return { type: 'gateway' };
  if (isCircleLike(outline)) return eventKind();
  return { type: width >= 60 ? taskKind() : 'gateway' };
}

function pickOutline(geometries: Geometry[]): Geometry | null {
  const closed = geometries.filter(item => item.closed && item.bounds.width > 0 && item.bounds.height > 0);
  return (closed.length ? closed : geometries).reduce<Geometry | null>((largest, item) =>
    !largest || area(item.bounds) > area(largest.bounds) ? item : largest, null);
}

function hasMarker(element: Element, side: 'start' | 'end'): boolean {
  const value = inheritedStyle(element, `marker-${side}`);
  return Boolean(value && value !== 'none');
}

function lineFromElement(element: Element, svgRoot: Element): Line | null {
  if (element.localName === 'path') {
    const matrix = getElementMatrix(element, svgRoot);
    const points = parseSvgPathPoints(element.getAttribute('d') ?? '', false).map(point => transformPoint(matrix, point));
    return points.length >= 2 ? { points, markerStart: hasMarker(element, 'start'), markerEnd: hasMarker(element, 'end') } : null;
  }
  const geometry = readGeometryIgnoringVisibility(element, svgRoot);
  return geometry && geometry.points.length >= 2
    ? { points: geometry.points, markerStart: hasMarker(element, 'start'), markerEnd: hasMarker(element, 'end') }
    : null;
}

function readGeometryIgnoringVisibility(element: Element, svgRoot: Element): Geometry | null {
  const matrix = getElementMatrix(element, svgRoot);
  const points = geometryPoints(element).map(point => transformPoint(matrix, point));
  return points.length >= 2 ? { element, points, bounds: boundsOf(points), closed: false } : null;
}

function simplifyWaypoints(points: Point[]): Point[] {
  const merged: Point[] = [];
  for (const point of points) {
    const previous = merged[merged.length - 1];
    if (!previous) { merged.push(point); continue; }
    if (distance(previous, point) < 0.5) continue;
    if (distance(previous, point) < 8 && merged.length >= 2) {
      // Rounded corners are drawn as two close points; collapse them to the orthogonal corner.
      const before = merged[merged.length - 2];
      const verticalBefore = Math.abs(before.x - previous.x) < Math.abs(before.y - previous.y);
      merged[merged.length - 1] = verticalBefore ? { x: previous.x, y: point.y } : { x: point.x, y: previous.y };
      continue;
    }
    merged.push(point);
  }
  return merged.filter((point, index, all) => {
    if (index === 0 || index === all.length - 1) return true;
    const before = all[index - 1], after = all[index + 1];
    const cross = (point.x - before.x) * (after.y - before.y) - (point.y - before.y) * (after.x - before.x);
    return Math.abs(cross) > 1 * distance(before, after);
  }).map(point => ({ x: Math.round(point.x * 100) / 100, y: Math.round(point.y * 100) / 100 }));
}

function distanceToShapeBoundary(point: Point, bounds: Bounds): number {
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const dx = Math.max(bounds.x - point.x, 0, point.x - right);
  const dy = Math.max(bounds.y - point.y, 0, point.y - bottom);
  if (dx || dy) return Math.hypot(dx, dy);
  return Math.min(point.x - bounds.x, right - point.x, point.y - bounds.y, bottom - point.y);
}

function nearestNode(nodes: SvgNode[], point: Point, maxDistance = Number.POSITIVE_INFINITY): SvgNode | undefined {
  let best: SvgNode | undefined, bestDistance = maxDistance;
  for (const node of nodes) {
    const value = distanceToShapeBoundary(point, node.bounds);
    if (value <= bestDistance) { best = node; bestDistance = value; }
  }
  return best;
}

function distanceToPolyline(point: Point, points: Point[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1], end = points[index];
    const lengthSquared = (end.x - start.x) ** 2 + (end.y - start.y) ** 2;
    const ratio = lengthSquared ? Math.max(0, Math.min(1, ((point.x - start.x) * (end.x - start.x) + (point.y - start.y) * (end.y - start.y)) / lengthSquared)) : 0;
    best = Math.min(best, distance(point, { x: start.x + ratio * (end.x - start.x), y: start.y + ratio * (end.y - start.y) }));
  }
  return best;
}

function polylineLength(points: Point[]): number {
  return points.slice(1).reduce((total, point, index) => total + distance(points[index], point), 0);
}

/** Joins separately drawn segments (e.g. several <line> elements) into continuous connectors. */
function chainLines(lines: Line[], nodes: SvgNode[]): Line[] {
  const pending = [...lines];
  const result: Line[] = [];
  const touchesNode = (point: Point) => Boolean(nearestNode(nodes, point, 12));
  while (pending.length) {
    let current = pending.shift()!;
    let extended = true;
    while (extended) {
      extended = false;
      const head = current.points[0], tail = current.points[current.points.length - 1];
      for (let index = 0; index < pending.length; index += 1) {
        const other = pending[index];
        const otherHead = other.points[0], otherTail = other.points[other.points.length - 1];
        let joined: Line | null = null;
        if (!touchesNode(tail) && distance(tail, otherHead) <= 3) joined = { ...current, points: [...current.points, ...other.points.slice(1)], markerEnd: other.markerEnd };
        else if (!touchesNode(tail) && distance(tail, otherTail) <= 3) joined = { ...current, points: [...current.points, ...[...other.points].reverse().slice(1)], markerEnd: other.markerStart };
        else if (!touchesNode(head) && distance(head, otherTail) <= 3) joined = { ...current, points: [...other.points, ...current.points.slice(1)], markerStart: other.markerStart };
        else if (!touchesNode(head) && distance(head, otherHead) <= 3) joined = { ...current, points: [...[...other.points].reverse(), ...current.points.slice(1)], markerStart: other.markerEnd };
        if (joined) {
          current = joined;
          pending.splice(index, 1);
          extended = true;
          break;
        }
      }
    }
    result.push(current);
  }
  return result;
}

function writeImportedLayout(xml: string, nodes: SvgNode[], edges: SvgEdge[]): string {
  const model = extractBpmnXmlModel(xml);
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const shapeByElement = new Map(Array.from(doc.getElementsByTagNameNS(BPMNDI_NS, 'BPMNShape'))
    .map(shape => [shape.getAttribute('bpmnElement') ?? '', shape] as const));
  const semanticById = new Map(Array.from(doc.getElementsByTagNameNS(BPMN_NS, '*'))
    .filter(element => element.hasAttribute('id'))
    .map(element => [element.getAttribute('id') ?? '', element] as const));

  nodes.forEach((item, index) => {
    const graphId = model.graph.nodes[index]?.id;
    const xmlId = graphId ? model.nodeXmlIds.get(graphId) : undefined;
    const shape = xmlId ? shapeByElement.get(xmlId) : undefined;
    const bounds = shape?.getElementsByTagNameNS(DC_NS, 'Bounds')[0];
    if (!xmlId || !bounds) throw new Error(`Missing generated BPMN shape for ${item.id}.`);
    bounds.setAttribute('x', String(item.bounds.x));
    bounds.setAttribute('y', String(item.bounds.y));
    bounds.setAttribute('width', String(item.bounds.width));
    bounds.setAttribute('height', String(item.bounds.height));
    // Keep the SVG's real text; never substitute generic placeholder names on import.
    const semantic = semanticById.get(xmlId);
    if (semantic) {
      if (item.node.name) semantic.setAttribute('name', item.node.name);
      else semantic.removeAttribute('name');
    }
  });

  const diEdges = new Map(Array.from(doc.getElementsByTagNameNS(BPMNDI_NS, 'BPMNEdge'))
    .map(edge => [edge.getAttribute('bpmnElement') ?? '', edge] as const));
  edges.forEach((item, index) => {
    const xmlId = model.edgeXmlIds[index];
    const edge = xmlId ? diEdges.get(xmlId) : undefined;
    if (!edge) throw new Error(`Missing generated BPMN edge for imported connection ${index + 1}.`);
    Array.from(edge.getElementsByTagNameNS(DI_NS, 'waypoint')).forEach(waypoint => waypoint.remove());
    Array.from(edge.getElementsByTagNameNS(BPMNDI_NS, 'BPMNLabel')).forEach(label => label.remove());
    item.waypoints.forEach(point => {
      const waypoint = doc.createElementNS(DI_NS, 'di:waypoint');
      waypoint.setAttribute('x', String(point.x));
      waypoint.setAttribute('y', String(point.y));
      edge.appendChild(waypoint);
    });
  });
  // Shape labels from the generator were positioned for its own layout; let bpmn-js place them next to the real bounds.
  Array.from(doc.getElementsByTagNameNS(BPMNDI_NS, 'BPMNShape')).forEach(shape =>
    Array.from(shape.getElementsByTagNameNS(BPMNDI_NS, 'BPMNLabel')).forEach(label => label.remove()));
  return new XMLSerializer().serializeToString(doc);
}

function collectDjsNodes(root: Element): { drafts: NodeDraft[]; labelById: Map<string, string> } {
  const labelById = new Map<string, string>();
  for (const group of Array.from(root.querySelectorAll('g[data-element-id]'))) {
    const rawId = group.getAttribute('data-element-id') ?? '';
    const isLabel = /_label$/i.test(rawId) || /\bdjs-label\b/.test(group.getAttribute('class') ?? '');
    if (!isLabel) continue;
    const text = joinTexts(readTextItems(group, root));
    if (text) labelById.set(rawId.replace(/_label$/i, ''), text);
  }

  const drafts: NodeDraft[] = [];
  for (const group of Array.from(root.querySelectorAll('g.djs-shape[data-element-id]'))) {
    const rawId = group.getAttribute('data-element-id') ?? '';
    if (/_label$/i.test(rawId)) continue;
    if (/^(lane|participant|process|dataobject|dataobjectreference|datastore|datastorereference|textannotation|group)_/i.test(rawId)) continue;
    const visual = Array.from(group.children).find(child => /\bdjs-visual\b/.test(child.getAttribute('class') ?? '')) ?? group;
    const geometries = Array.from(visual.querySelectorAll(GEOMETRY_SELECTOR))
      .filter(element => !element.closest('g.djs-shape[data-element-id]') || element.closest('g.djs-shape[data-element-id]') === group)
      .map(element => readGeometry(element, root))
      .filter((item): item is Geometry => Boolean(item));
    const outline = pickOutline(geometries);
    if (!outline || outline.bounds.width <= 0 || outline.bounds.height <= 0) continue;
    drafts.push({
      id: rawId,
      outline,
      decorations: geometries.filter(item => item !== outline),
      texts: readTextItems(visual, root),
      label: labelById.get(rawId),
    });
  }
  return { drafts, labelById };
}

function collectGenericNodes(root: Element): { drafts: NodeDraft[]; geometries: Geometry[] } {
  const geometries = Array.from(root.querySelectorAll(GEOMETRY_SELECTOR))
    .map(element => readGeometry(element, root))
    .filter((item): item is Geometry => Boolean(item));
  const viewBounds = (() => {
    const values = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
    if (values.length === 4 && values.every(Number.isFinite)) return { x: values[0], y: values[1], width: values[2], height: values[3] };
    return { x: 0, y: 0, width: numberAttribute(root, 'width'), height: numberAttribute(root, 'height') };
  })();
  const candidates = geometries
    .filter(item => item.closed && item.bounds.width >= 15 && item.bounds.height >= 15)
    .filter(item => !(item.element.localName === 'rect' && area(viewBounds) > 0 && area(item.bounds) >= area(viewBounds) * 0.5))
    .sort((left, right) => area(right.bounds) - area(left.bounds));
  // Pools, lanes and backgrounds contain several shapes; real BPMN nodes contain only their own icons.
  const containers = new Set(candidates.filter(outer =>
    candidates.filter(inner => inner !== outer && area(inner.bounds) >= 400 && contains(outer.bounds, inner.bounds) &&
      area(inner.bounds) < area(outer.bounds) * 0.8).length >= 2));
  const drafts: NodeDraft[] = [];
  for (const candidate of candidates) {
    if (containers.has(candidate)) continue;
    const owner = drafts.find(draft => contains(draft.outline.bounds, candidate.bounds, 2));
    if (owner) { owner.decorations.push(candidate); continue; }
    drafts.push({ id: '', outline: candidate, decorations: [], texts: [] });
  }
  for (const geometry of geometries) {
    if (geometry.closed && candidates.includes(geometry)) continue;
    const owner = drafts.find(draft => contains(draft.outline.bounds, geometry.bounds, 2));
    if (owner) owner.decorations.push(geometry);
  }
  return { drafts, geometries };
}

function buildEdges(lines: Line[], nodes: SvgNode[], arrowheads: Geometry[]): SvgEdge[] {
  const edges: SvgEdge[] = [];
  for (const line of lines) {
    let points = simplifyWaypoints(line.points);
    if (points.length < 2 || polylineLength(points) < 10) continue;
    const startArrow = line.markerStart || arrowheads.some(head => distance(center(head.bounds), points[0]) <= 12);
    const endArrow = line.markerEnd || arrowheads.some(head => distance(center(head.bounds), points[points.length - 1]) <= 12);
    if (startArrow && !endArrow) points = [...points].reverse();
    const from = nearestNode(nodes, points[0], NODE_SNAP_DISTANCE);
    const to = nearestNode(nodes, points[points.length - 1], NODE_SNAP_DISTANCE);
    if (!from || !to || from === to) continue;
    const duplicate = edges.some(edge => edge.from === from.node.id && edge.to === to.node.id &&
      edge.waypoints.length === points.length && edge.waypoints.every((point, index) => distance(point, points[index]) < 3));
    if (duplicate) continue;
    edges.push({ from: from.node.id, to: to.node.id, waypoints: points, ...(line.label ? { condition: line.label } : {}) });
  }
  return edges;
}

function genericLines(root: Element, nodes: SvgNode[], skip: (element: Element) => boolean): { lines: Line[]; arrowheads: Geometry[] } {
  const lines: Line[] = [];
  const arrowheads: Geometry[] = [];
  for (const element of Array.from(root.querySelectorAll(GEOMETRY_SELECTOR))) {
    if (skip(element) || !isRendered(element)) continue;
    const geometry = readGeometry(element, root);
    if (!geometry) continue;
    if (geometry.closed) {
      const small = geometry.bounds.width < 20 && geometry.bounds.height < 20;
      const insideNode = nodes.some(node => contains(node.bounds, geometry.bounds, 1));
      if (small && !insideNode) arrowheads.push(geometry);
      continue;
    }
    if (!hasStroke(element)) continue;
    if (nodes.some(node => contains(node.bounds, geometry.bounds, 1))) continue;
    const line = lineFromElement(element, root);
    if (line) lines.push(line);
  }
  return { lines: chainLines(lines, nodes), arrowheads };
}

function assignLooseTexts(texts: TextItem[], nodes: SvgNode[], edges: SvgEdge[]): void {
  const extraByNode = new Map<SvgNode, TextItem[]>();
  const extraByEdge = new Map<SvgEdge, TextItem[]>();
  for (const item of texts) {
    const inside = nodes.find(node => containsPoint(node.bounds, item.center, 2));
    if (inside) { extraByNode.set(inside, [...(extraByNode.get(inside) ?? []), item]); continue; }
    const nodeCandidate = nearestNode(nodes.filter(node => node.node.type !== 'userTask' && node.node.type !== 'serviceTask'), item.center, 45);
    const nodeDistance = nodeCandidate ? distanceToShapeBoundary(item.center, nodeCandidate.bounds) : Number.POSITIVE_INFINITY;
    const edgeCandidate = edges.reduce<{ edge?: SvgEdge; value: number }>((best, edge) => {
      const value = distanceToPolyline(item.center, edge.waypoints);
      return value < best.value ? { edge, value } : best;
    }, { value: 30 });
    if (edgeCandidate.edge && edgeCandidate.value < nodeDistance * 0.6) {
      extraByEdge.set(edgeCandidate.edge, [...(extraByEdge.get(edgeCandidate.edge) ?? []), item]);
    } else if (nodeCandidate) {
      extraByNode.set(nodeCandidate, [...(extraByNode.get(nodeCandidate) ?? []), item]);
    } else if (edgeCandidate.edge) {
      extraByEdge.set(edgeCandidate.edge, [...(extraByEdge.get(edgeCandidate.edge) ?? []), item]);
    }
  }
  for (const [node, items] of extraByNode) {
    if (!node.node.name) node.node.name = joinTexts(items);
  }
  for (const [edge, items] of extraByEdge) {
    if (!edge.condition) edge.condition = joinTexts(items);
  }
}

export function convertSvgToBpmnXml(svg: string, language: Language = 'en'): string {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || root.namespaceURI !== SVG_NS || doc.querySelector('parsererror')) {
    throw new Error('SVG document is invalid.');
  }

  const embeddedXml = root.querySelector(`metadata#${EMBEDDED_BPMN_ID}`)?.textContent?.trim();
  if (embeddedXml) {
    const embeddedModel = extractBpmnXmlModel(embeddedXml);
    if (embeddedModel.graph.nodes.length) return embeddedXml;
  }

  const djs = collectDjsNodes(root);
  const isDjs = djs.drafts.length > 0;
  const drafts = isDjs ? djs.drafts : collectGenericNodes(root).drafts;
  if (!drafts.length) {
    throw new Error('SVG не содержит распознаваемых фигур BPMN. Экспортируйте схему из Camunda, bpmn.io или Text-to-BPMN Studio.');
  }

  const nodes: SvgNode[] = drafts.map((draft, index) => {
    const classification = classifyNode(draft);
    const node: BpmnNode = { id: `svg-node-${index + 1}`, ...classification, name: draft.label || joinTexts(draft.texts) };
    const svgNode: SvgNode = { id: draft.id || node.id, bounds: draft.outline.bounds, node, center: center(draft.outline.bounds) };
    return svgNode;
  });

  let edges: SvgEdge[] = [];
  if (isDjs) {
    const lines = Array.from(root.querySelectorAll('g.djs-connection[data-element-id]')).flatMap(group => {
      const rawId = group.getAttribute('data-element-id') ?? '';
      // The hit path has the clean waypoints; visual paths may contain rounded corners and marker arrowheads.
      const hit = Array.from(group.children).find(child => child.localName === 'path' && /\bdjs-hit\b/.test(child.getAttribute('class') ?? ''))
        ?? Array.from(group.children).find(child => child.localName === 'polyline' && /\bdjs-hit\b/.test(child.getAttribute('class') ?? ''));
      const visual = Array.from(group.children).find(child => /\bdjs-visual\b/.test(child.getAttribute('class') ?? '')) ?? group;
      const visualLines = Array.from(visual.querySelectorAll('path,polyline,line')).filter(element => !element.closest(NON_RENDERED));
      const main = visualLines.reduce<Element | undefined>((best, element) => {
        const length = polylineLength(lineFromElement(element, root)?.points ?? []);
        return !best || length > polylineLength(lineFromElement(best, root)?.points ?? []) ? element : best;
      }, undefined);
      const source = hit ?? main;
      const line = source ? lineFromElement(source, root) : null;
      if (!line) return [];
      const markers = main ? { markerStart: hasMarker(main, 'start'), markerEnd: hasMarker(main, 'end') || !hasMarker(main, 'start') } : { markerStart: false, markerEnd: true };
      const label = djs.labelById.get(rawId) || joinTexts(readTextItems(visual, root));
      return [{ ...line, ...markers, ...(label ? { label } : {}) }];
    });
    edges = buildEdges(lines, nodes, []);
  }
  if (!edges.length) {
    const djsShapeGroups = new Set(Array.from(root.querySelectorAll('g.djs-shape[data-element-id]')));
    const skip = (element: Element) => {
      const group = element.closest('g.djs-shape[data-element-id]');
      return Boolean(group && djsShapeGroups.has(group));
    };
    const { lines, arrowheads } = genericLines(root, nodes, skip);
    edges = buildEdges(lines, nodes, arrowheads);
  }
  if (!edges.length) {
    throw new Error('В SVG не найдены соединительные линии BPMN. Экспортируйте схему из BPMN-редактора с сохранёнными связями.');
  }

  // Text outside BPMN element groups (generic SVGs, or editors that draw labels separately) is attached by position.
  const looseTexts = Array.from(root.querySelectorAll('text'))
    .filter(text => !isDjs || !text.closest('g[data-element-id]'))
    .map(text => readTextItem(text, root))
    .filter((item): item is TextItem => Boolean(item));
  if (looseTexts.length) assignLooseTexts(looseTexts, nodes, edges);

  // Events without explicit type hints: correct start/end from the flow direction.
  for (const item of nodes) {
    if (item.node.type !== 'start' && item.node.type !== 'end') continue;
    if (/startevent|endevent/i.test(item.id)) continue;
    const incoming = edges.some(edge => edge.to === item.node.id);
    const outgoing = edges.some(edge => edge.from === item.node.id);
    if (item.node.type === 'start' && incoming && !outgoing) item.node.type = 'end';
    if (item.node.type === 'end' && outgoing && !incoming) item.node.type = 'start';
  }

  const graph: BpmnGraph = {
    nodes: nodes.map(item => item.node),
    edges: edges.map(({ from, to, condition }) => ({ from, to, ...(condition ? { condition } : {}) })),
  };
  const generatedXml = generateBpmnXmlFromJson(graph, undefined, language);
  return writeImportedLayout(generatedXml, nodes, edges);
}
