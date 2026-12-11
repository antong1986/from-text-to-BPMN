const nodeShapes = [
  { open: '([', close: '])' },
  { open: '[(', close: ')]' },
  { open: '((', close: '))' },
  { open: '[[', close: ']]' },
  { open: '{{', close: '}}' },
  { open: '[', close: ']' },
  { open: '(', close: ')' },
  { open: '{', close: '}' },
] as const;

function cleanLabel(value: string): string {
  let label = value.trim();
  if (label.startsWith('"') && label.endsWith('"')) {
    label = label.slice(1, -1);
  }
  return label.replace(/"/g, "'").replace(/\s+/g, ' ').trim() || 'Step';
}

function cleanSubgraph(line: string, roleIndex: number): string {
  const header = /^(\s*subgraph\s+)(.*)$/i.exec(line);
  if (!header) return line;

  const value = header[2].trim();
  const labeled = /^([^\s[\]]+)\s*\[\s*([\s\S]*?)\s*\]$/.exec(value);
  const rawId = labeled?.[1] ?? '';
  const rawLabel = labeled?.[2] ?? value.replace(/^["']|["']$/g, '');
  const id = /^[A-Za-z_][A-Za-z0-9_-]*$/.test(rawId) ? rawId : `role_${roleIndex}`;
  return `${header[1]}${id}["${cleanLabel(rawLabel)}"]`;
}

function findLabelEnd(
  line: string,
  labelStart: number,
  closing: string,
): { label: string; closeStart: number } | null {
  if (line[labelStart] === '"') {
    let quote = line.indexOf('"', labelStart + 1);
    while (quote >= 0) {
      if (line.startsWith(closing, quote + 1)) {
        return { label: line.slice(labelStart + 1, quote), closeStart: quote + 1 };
      }
      quote = line.indexOf('"', quote + 1);
    }
  }

  let closeStart = line.indexOf(closing, labelStart);
  while (closeStart >= 0) {
    let after = closeStart + closing.length;
    while (after < line.length && /[ \t]/.test(line[after])) after += 1;
    const rest = line.slice(after);
    if (
      !rest ||
      /^(?:--|==|-\.-|&|o--|x--|--o|--x|;)/.test(rest)
    ) {
      return { label: line.slice(labelStart, closeStart), closeStart };
    }
    closeStart = line.indexOf(closing, closeStart + closing.length);
  }
  return null;
}

function cleanNodeLabels(line: string): string {
  let output = '';
  let cursor = 0;
  let searchFrom = 0;
  const identifier = /[A-Za-z_][A-Za-z0-9_-]*/g;

  while (searchFrom < line.length) {
    identifier.lastIndex = searchFrom;
    const match = identifier.exec(line);
    if (!match) break;

    const id = match[0];
    let openStart = match.index + id.length;
    while (openStart < line.length && /[ \t]/.test(line[openStart])) openStart += 1;
    const shape = nodeShapes.find(({ open }) => line.startsWith(open, openStart));
    if (!shape || id.toLowerCase() === 'subgraph') {
      searchFrom = match.index + id.length;
      continue;
    }

    const labelStart = openStart + shape.open.length;
    const found = findLabelEnd(line, labelStart, shape.close);
    if (!found) {
      searchFrom = match.index + id.length;
      continue;
    }

    output += line.slice(cursor, openStart)
      + shape.open
      + `"${cleanLabel(found.label)}"`
      + shape.close;
    cursor = found.closeStart + shape.close.length;
    searchFrom = cursor;
  }

  return output + line.slice(cursor);
}

function removeStatementSemicolons(value: string): string {
  let inDoubleQuotes = false;
  let inEdgeLabel = false;
  let result = '';
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character === '"') inDoubleQuotes = !inDoubleQuotes;
    if (!inDoubleQuotes && value.startsWith('-->|', index)) {
      result += '-->|';
      index += 3;
      inEdgeLabel = true;
      continue;
    }
    if (!inDoubleQuotes && inEdgeLabel && character === '|') inEdgeLabel = false;
    if (character === ';' && !inDoubleQuotes) result += inEdgeLabel ? ' — ' : '\n';
    else result += character;
  }
  return result;
}

function sanitizeEdgeLabels(line: string): string {
  return line.replace(/-->\s*\|([^|\r\n]*)\|/g, (_match, rawLabel: string) => {
    const label = rawLabel
      .replace(/"/g, "'")
      .replace(/[()[\]{}]/g, (character) => (character === '(' || character === '[' || character === '{' ? '«' : '»'))
      .replace(/₽/g, ' руб.')
      .replace(/[:;]/g, ' —')
      .replace(/\//g, ' или ')
      .replace(/\|/g, '/')
      .replace(/\s+/g, ' ')
      .trim();
    return `-->|${label}|`;
  });
}

export function sanitizeUserFlowMermaid(value: string): string {
  let flowchart = value.trim().replace(/^\uFEFF/, '');
  const fenced = /^```(?:mermaid)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(flowchart);
  if (fenced) flowchart = fenced[1].trim();
  flowchart = removeStatementSemicolons(flowchart).replace(/\n[ \t]*\n+/g, '\n');

  flowchart = flowchart.replace(
    /^(?:graph\s+TD|(?:flowchart|graph)\s+LR)\b[^\r\n]*/i,
    'flowchart TD',
  );

  let roleIndex = 0;
  flowchart = flowchart.split(/\r?\n/).map((line) => {
    if (/^\s*subgraph\b/i.test(line)) {
      roleIndex += 1;
      return cleanSubgraph(line, roleIndex);
    }
    return cleanNodeLabels(line);
  }).join('\n');

  flowchart = flowchart
    .replace(/<-->/g, '-->')
    .replace(/<--/g, '-->')
    .replace(/--[ \t]*>/g, '-->')
    .replace(/-->[ \t]*\|[ \t]*([^|\r\n]*?)[ \t]*\|/g, (_match, label: string) => `-->|${label.trim()}|`)
    .replace(/-->\|([^|\r\n]*)\|[ \t]{2,}/g, '-->|$1| ');

  return flowchart
    .split('\n')
    .map((line) => sanitizeEdgeLabels(line).trimEnd())
    .join('\n')
    .trim();
}
