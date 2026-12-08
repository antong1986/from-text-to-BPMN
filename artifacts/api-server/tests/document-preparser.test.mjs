import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extractDocumentText } from '../src/lib/document-preparser.ts';

const minimalDocx = await readFile(new URL('./fixtures/minimal-process.docx', import.meta.url));

test('reads TXT as UTF-8 and only normalizes line endings and a leading BOM', async () => {
  const input = '\uFEFFАвтор: Иван\r\n\nБизнес-процесс:\rКлиент создаёт заказ.\n\n\nСистема сохраняет его.';
  const result = await extractDocumentText(Buffer.from(input), '.TXT');
  assert.equal(result, 'Автор: Иван\n\nБизнес-процесс:\nКлиент создаёт заказ.\n\n\nСистема сохраняет его.');
});

test('preserves Markdown headings, lists, metadata, and blank lines without filtering', async () => {
  const input = '# Бизнес-процесс\n\n1. Создать заявку\n   - Проверить данные\n\nАвтор: Иван\n\n## Условия\n- Средств достаточно?';
  const result = await extractDocumentText(Buffer.from(input, 'utf8'), '.MD');
  assert.equal(result, input);
});

test('extracts paragraph and table text from DOCX', async () => {
  const result = await extractDocumentText(minimalDocx, 'docx');
  assert.match(result, /Клиент оформляет заказ\./);
  assert.match(result, /Шаг из таблицы/);
});

test('returns the full TXT content without truncating it', async () => {
  const input = `${'Шаг процесса. '.repeat(8_000)}Ключевое требование в конце документа.`;
  const result = await extractDocumentText(Buffer.from(input), 'txt');
  assert.equal(result, input);
  assert.match(result, /Ключевое требование в конце документа\.$/);
  assert.ok(result.length > 100_000);
});

test('rejects unsupported, unreadable, and malformed document input', async () => {
  await assert.rejects(extractDocumentText(Buffer.from('text'), 'pdf'), /Only .docx, .txt, and .md/);
  await assert.rejects(extractDocumentText(Buffer.from(' \n \n '), 'txt'), /does not contain readable text/);
  await assert.rejects(extractDocumentText(Buffer.from('not a zip'), 'docx'), /valid DOCX archive/);
});
