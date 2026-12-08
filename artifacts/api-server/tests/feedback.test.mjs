import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import express from 'express';
import {
  FeedbackLimiter, deliverFeedback, feedbackPageUrl, formatFeedback,
} from '../src/lib/feedback.ts';

const compiled = await build({
  entryPoints: [new URL('../src/routes/feedback.ts', import.meta.url).pathname],
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
  plugins: [{
    name: 'bundle-workspace-validation',
    setup(builder) {
      builder.onResolve({ filter: /^zod$/ }, () => ({
        path: createRequire(new URL('../../../lib/api-zod/package.json', import.meta.url)).resolve('zod'),
      }));
      builder.onResolve({ filter: /^@workspace\/api-zod$/ }, () => ({
        path: new URL('../../../lib/api-zod/src/index.ts', import.meta.url).pathname,
      }));
    },
  }],
});
const routerModule = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(
  createRequire(import.meta.url), routerModule, routerModule.exports,
);
const { createFeedbackRouter } = routerModule.exports;
const config = { token: 'synthetic-bot-token', chatId: 'synthetic-chat' };

async function withFeedback(options, run) {
  const delivered = [];
  const logs = [];
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use((req, _res, next) => {
    req.isAuthenticated = () => Boolean(options.user);
    req.user = options.user;
    req.log = {
      info: (...args) => logs.push(args),
      warn: (...args) => logs.push(args),
    };
    next();
  });
  app.use('/api', createFeedbackRouter({
    config: () => options.unconfigured ? null : config,
    deliver: options.deliver ?? (async (_config, text) => { delivered.push(text); }),
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/feedback`;
  const post = (data, headers = {}) => fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(data),
  });
  try {
    await run({ post, delivered, logs });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('feedback rejects empty, whitespace, oversized and malformed input', async () => {
  await withFeedback({}, async ({ post, delivered }) => {
    for (const input of [
      {}, { message: '' }, { message: ' \n ' }, { message: 'x'.repeat(2001) },
      { message: 42 }, { message: 'ok', contact: 'x'.repeat(251) },
      { message: 'ok', email: 'not-an-email' }, { message: 'ok', pageUrl: 'javascript:alert(1)' },
    ]) {
      assert.equal((await post(input)).status, 400);
    }
    assert.equal(delivered.length, 0);
    assert.equal((await post({ message: 'x'.repeat(2000) })).status, 200);
    assert.equal(delivered.length, 1);
  });
});

test('guest feedback delivers contact, sanitizes page URL and confirms success', async () => {
  await withFeedback({}, async ({ post, delivered }) => {
    const response = await post({
      message: '  An idea <b>from a guest</b>  ',
      contact: '@reply_handle', email: 'guest@example.test',
      pageUrl: 'https://example.test/studio?token=private#fragment',
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true });
    assert.equal(delivered.length, 1);
    assert.match(delivered[0], /An idea <b>from a guest<\/b>/);
    assert.match(delivered[0], /@reply_handle/);
    assert.match(delivered[0], /guest@example.test/);
    assert.match(delivered[0], /https:\/\/example.test\/studio/);
    assert.doesNotMatch(delivered[0], /token=private|#fragment/);
  });
});

test('authenticated identity comes from the server session, not submitted email', async () => {
  await withFeedback({ user: { id: 7, email: 'account@example.test' } }, async ({ post, delivered }) => {
    assert.equal((await post({ message: 'Question', email: 'other@example.test' })).status, 200);
    assert.match(delivered[0], /Account email: account@example.test/);
    assert.match(delivered[0], /Provided email \(unverified\): other@example.test/);
  });
});

test('feedback rate limit blocks concurrent clicks and spoofed left-most forwarded IPs', async () => {
  await withFeedback({}, async ({ post, delivered }) => {
    const responses = await Promise.all([
      post({ message: 'First' }, { 'X-Forwarded-For': '192.0.2.1, 198.51.100.2' }),
      post({ message: 'Second' }, { 'X-Forwarded-For': '192.0.2.3, 198.51.100.2' }),
    ]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 429]);
    assert.equal(delivered.length, 1);
    assert.ok(Number(responses.find(response => response.status === 429).headers.get('Retry-After')) > 0);
  });
});

test('feedback limiter enforces account, hourly and instance limits and expires entries', () => {
  const limiter = new FeedbackLimiter();
  for (let index = 0; index < 5; index++) {
    assert.equal(limiter.reserve(['ip:a', 'user:1'], index * 60001), 0);
  }
  assert.ok(limiter.reserve(['ip:b', 'user:1'], 6 * 60001) > 0);
  assert.ok(limiter.reserve(['ip:a', 'user:2'], 6 * 60001) > 0);
  assert.equal(limiter.reserve(['ip:a', 'user:1'], 3600001), 0);
  const globalLimiter = new FeedbackLimiter();
  for (let index = 0; index < 100; index++) {
    assert.equal(globalLimiter.reserve([`ip:${index}`], 0), 0);
  }
  assert.equal(globalLimiter.reserve(['ip:101'], 0), 3600);
});

test('missing Telegram configuration fails explicitly without sending', async () => {
  await withFeedback({ unconfigured: true }, async ({ post, delivered }) => {
    assert.equal((await post({ message: 'Hello' })).status, 503);
    assert.equal(delivered.length, 0);
  });
});

test('Telegram failure returns 502 without leaking credentials or falsely reporting success', async () => {
  await withFeedback({ deliver: async () => { throw new Error(config.token); } }, async ({ post, logs }) => {
    const response = await post({ message: 'Hello' });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'feedback_delivery_failed' });
    assert.doesNotMatch(JSON.stringify(logs), /synthetic-bot-token/);
  });
});

test('Telegram delivery uses Bot API JSON and rejects unconfirmed responses', async () => {
  const text = formatFeedback({ message: '<script>&', contact: '@contact' });
  assert.match(text, /^\[Артефактор\] Feedback/);
  await deliverFeedback(config, text, async (url, init) => {
    assert.equal(url, 'https://api.telegram.org/botsynthetic-bot-token/sendMessage');
    assert.equal(init.method, 'POST');
    const body = JSON.parse(init.body);
    assert.equal(body.chat_id, config.chatId);
    assert.equal(body.parse_mode, undefined);
    assert.match(body.text, /<script>&/);
    return Response.json({ ok: true });
  });
  await assert.rejects(deliverFeedback(config, text, async () => Response.json({ ok: false })));
  await assert.rejects(deliverFeedback(config, text, async () => Response.json({ ok: true }, { status: 500 })));
  assert.equal(feedbackPageUrl('https://name:password@example.test/path?q=secret'), 'https://example.test/path');
});
