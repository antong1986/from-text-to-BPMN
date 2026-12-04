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
  if (tag === 'polygon' || tag === 'polyline') {
    const values = (element.getAttribute('points') ?? '').match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
    const points: Point[] = [];
    for (let index = 0; index + 1 < values.length; index += 2) points.push({ x: values[index], y: values[index + 1] });
    return points;
  }
  if (tag === 'path') return parseSvgPathPoints(element.getAttribute('d') ?? '');
  return [];
}

function getShapeBounds(group: Element, svgRoot: Element): Bounds | null {
  const visual = group.querySelector('g.djs-visual') ?? group;
  const allGeometry = Array.from(visual.querySelectorAll('rect,circle,ellipse,polygon,polyline,path'));
  const geometries = allGeometry.some(element => element.localName === 'rect')
    ? allGeometry.filter(element => element.localName === 'rect')
    : allGeometry.some(element => element.localName === 'circle' || element.localName === 'ellipse')
      ? allGeometry.filter(element => element.localName === 'circle' || element.localName === 'ellipse')
      : allGeometry.some(element => element.localName === 'polygon' || element.localName === 'polyline')
        ? allGeometry.filter(element => element.localName === 'polygon' || element.localName === 'polyline')
        : allGeometry.filter(element => element.localName === 'path');
  const points = geometries.flatMap(geometry => {
    const matrix = getElementMatrix(geometry, svgRoot);
    return geometryPoints(geometry).map(point => transformPoint(matrix, point));
  });
  if (!points.length) return null;
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  const width = Math.max(...xs) - x, height = Math.max(...ys) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

function inferNodeType(group: Element, graphics: Element[]): BpmnNode['type'] {
  const id = (group.getAttribute('data-element-id') ?? '').toLowerCase();
  const tags = graphics.map(graphic => graphic.localName);
  if (tags.includes('polygon') || id.includes('gateway') ||
    (!tags.includes('rect') && !tags.includes('circle') && !tags.includes('ellipse') && tags.includes('path'))) return 'gateway';
  if (tags.includes('circle') || id.includes('event')) {
    if (id.includes('intermediate')) return 'intermediateEvent';
    if (id.includes('endevent') || id.includes('end_event') || graphics.filter(item => item.localName === 'circle').length > 1) return 'end';
    return 'start';
  }
  if (id.includes('servicetask') || id.includes('scripttask') || id.includes('sendtask') || id.includes('businessruletask')) return 'serviceTask';
  return 'userTask';
}

function readPathWaypoints(group: Element, svgRoot: Element): Point[] | null {
  const path = group.querySelector('g.djs-visual path[d]') ?? group.querySelector('path[d]');
  const polyline = group.querySelector('g.djs-visual polyline[points]') ?? group.querySelector('polyline[points]');
  const pathValue = path?.getAttribute('d');
  const polylineValues = polyline?.getAttribute('points');
  const points = pathValue
    ? parseSvgPathPoints(pathValue, false)
    : polylineValues
      ? (() => {
          const values = polylineValues.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
          return Array.from({ length: Math.floor(values.length / 2) }, (_, index) => ({ x: values[index * 2], y: values[index * 2 + 1] }));
        })()
      : [];
  if (points.length < 2) return null;
  const matrix = getElementMatrix(path ?? polyline!, svgRoot);
  return points
    .map(point => transformPoint(matrix, point))
    .filter((point, index, all) => index === 0 || point.x !== all[index - 1].x || point.y !== all[index - 1].y);
}

function distanceToShapeBoundary(point: Point, bounds: Bounds): number {
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const dx = Math.max(bounds.x - point.x, 0, point.x - right);
  const dy = Math.max(bounds.y - point.y, 0, point.y - bottom);
  if (dx || dy) return Math.hypot(dx, dy);
  return Math.min(point.x - bounds.x, right - point.x, point.y - bounds.y, bottom - point.y);
}

function nearestNode(nodes: SvgNode[], point: Point): SvgNode | undefined {
  return nodes.reduce<SvgNode | undefined>((closest, node) =>
    !closest || distanceToShapeBoundary(point, node.bounds) < distanceToShapeBoundary(point, closest.bounds)
      ? node
      : closest, undefined);
}

function writeImportedLayout(xml: string, nodes: SvgNode[], edges: SvgEdge[]): string {
  const model = extractBpmnXmlModel(xml);
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const shapeByElement = new Map(Array.from(doc.getElementsByTagNameNS(BPMNDI_NS, 'BPMNShape'))
    .map(shape => [shape.getAttribute('bpmnElement') ?? '', shape] as const));

  nodes.forEach((item, index) => {
    const graphId = model.graph.nodes[index]?.id;
    const xmlId = graphId ? model.nodeXmlIds.get(graphId) : undefined;
    const shape = xmlId ? shapeByElement.get(xmlId) : undefined;
    const bounds = shape?.getElementsByTagNameNS(DC_NS, 'Bounds')[0];
    if (!bounds) throw new Error(`Missing generated BPMN shape for ${item.id}.`);
    bounds.setAttribute('x', String(item.bounds.x));
    bounds.setAttribute('y', String(item.bounds.y));
    bounds.setAttribute('width', String(item.bounds.width));
    bounds.setAttribute('height', String(item.bounds.height));
  });

  const diEdges = new Map(Array.from(doc.getElementsByTagNameNS(BPMNDI_NS, 'BPMNEdge'))
    .map(edge => [edge.getAttribute('bpmnElement') ?? '', edge] as const));
  edges.forEach((item, index) => {
    const xmlId = model.edgeXmlIds[index];
    const edge = xmlId ? diEdges.get(xmlId) : undefined;
    if (!edge) throw new Error(`Missing generated BPMN edge for imported connection ${index + 1}.`);
    Array.from(edge.getElementsByTagNameNS(DI_NS, 'waypoint')).forEach(waypoint => waypoint.remove());
    item.waypoints.forEach(point => {
      const waypoint = doc.createElementNS(DI_NS, 'di:waypoint');
      waypoint.setAttribute('x', String(point.x));
      waypoint.setAttribute('y', String(point.y));
      edge.appendChild(waypoint);
    });
  });
  return new XMLSerializer().serializeToString(doc);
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

  const labelByElementId = new Map<string, string>(Array.from(root.querySelectorAll('g.djs-label[data-element-id]'))
    .map(group => {
      const id = (group.getAttribute('data-element-id') ?? '').replace(/_label$/i, '');
      const label = Array.from(group.querySelectorAll('text')).map(text => text.textContent?.replace(/\s+/g, ' ').trim() ?? '').filter(Boolean).join(' ');
      return [id, label] as const;
    })
    .filter(([id, label]) => Boolean(id && label)));
  const groups = Array.from(root.querySelectorAll('g.djs-shape[data-element-id]'));
  if (!groups.length) {
    throw new Error('SVG не содержит метаданных BPMN. Экспортируйте схему из Camunda, bpmn.io или Text-to-BPMN Studio.');
  }
  const nodes: SvgNode[] = [];
  for (const group of groups) {
    const rawId = group.getAttribute('data-element-id') ?? '';
    if (/^(lane|participant|process|dataobject|datastore|textannotation|group)_/i.test(rawId)) continue;
    const graphics = Array.from((group.querySelector('g.djs-visual') ?? group).querySelectorAll('rect,circle,ellipse,polygon,polyline,path'));
    const bounds = getShapeBounds(group, root);
    if (!bounds || !graphics.length) continue;
    const type = inferNodeType(group, graphics);
    const name = labelByElementId.get(rawId) || Array.from(group.querySelectorAll('text'))
      .map(text => text.textContent?.replace(/\s+/g, ' ').trim() ?? '')
      .filter(Boolean)
      .join(' ');
    const node: BpmnNode = {
      id: `svg-node-${nodes.length + 1}`,
      type,
      name,
      ...(type === 'gateway' && /parallel/i.test(rawId) ? { gatewayType: 'parallel' as const } : {}),
      ...(type === 'intermediateEvent' ? { eventType: /throw/i.test(rawId) ? 'throw' as const : 'catch' as const } : {}),
    };
    nodes.push({ id: rawId, bounds, node, center: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 } });
  }
  if (!nodes.length) {
    throw new Error('SVG не содержит распознаваемых фигур BPMN. Экспортируйте схему из BPMN-редактора.');
  }

  const edges: SvgEdge[] = [];
  const edgeGroups = Array.from(root.querySelectorAll('g.djs-connection[data-element-id]'));
  for (const group of edgeGroups) {
    const waypoints = readPathWaypoints(group, root);
    if (!waypoints || waypoints.length < 2) continue;
    const from = nearestNode(nodes, waypoints[0]);
    const to = nearestNode(nodes, waypoints[waypoints.length - 1]);
    if (!from || !to) continue;
    const condition = labelByElementId.get(group.getAttribute('data-element-id') ?? '') || Array.from(group.querySelectorAll('text'))
      .map(text => text.textContent?.replace(/\s+/g, ' ').trim() ?? '')
      .filter(Boolean)
      .join(' ');
    edges.push({
      from: from.node.id,
      to: to.node.id,
      waypoints,
      ...(condition ? { condition } : {}),
    });
  }
  if (!edges.length) {
    throw new Error('В SVG не найдены соединительные линии BPMN. Экспортируйте схему из BPMN-редактора с сохранёнными связями.');
  }

  const graph: BpmnGraph = {
    nodes: nodes.map(item => item.node),
    edges: edges.map(({ from, to, condition }) => ({ from, to, ...(condition ? { condition } : {}) })),
  };
  const generatedXml = generateBpmnXmlFromJson(graph, undefined, language);
  return writeImportedLayout(generatedXml, nodes, edges);
}
