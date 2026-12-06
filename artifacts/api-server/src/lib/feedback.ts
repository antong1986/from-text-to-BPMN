export type FeedbackMessage = {
  message: string;
  contact?: string;
  email?: string;
  pageUrl?: string;
};
export type TelegramFeedbackConfig = { token: string; chatId: string };

const HOUR = 60 * 60 * 1000;

/** One submission/minute, five/hour per client or account, 100/hour per instance. */
export class FeedbackLimiter {
  private entries = new Map<string, { startedAt: number; lastAt: number; count: number }>();

  reserve(keys: string[], now = Date.now()): number {
    for (const [key, entry] of this.entries) {
      if (now - entry.startedAt >= HOUR) this.entries.delete(key);
    }
    if (this.entries.size >= 10000) return 3600;
    const allKeys = [...new Set(['global', ...keys])];
    let retryAfter = 0;
    for (const key of allKeys) {
      const entry = this.entries.get(key);
      if (!entry) continue;
      const limit = key === 'global' ? 100 : 5;
      if (entry.count >= limit) {
        retryAfter = Math.max(retryAfter, Math.ceil((HOUR - (now - entry.startedAt)) / 1000));
      }
      if (key !== 'global' && now - entry.lastAt < 60000) {
        retryAfter = Math.max(retryAfter, Math.ceil((60000 - (now - entry.lastAt)) / 1000));
      }
    }
    if (retryAfter > 0) return retryAfter;
    // Reserve synchronously, before awaiting Telegram, to cover concurrent clicks.
    for (const key of allKeys) {
      const entry = this.entries.get(key);
      this.entries.set(key, {
        startedAt: entry?.startedAt ?? now,
        lastAt: now,
        count: (entry?.count ?? 0) + 1,
      });
    }
    return 0;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function feedbackPageUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol)) return null;
    // Never forward query tokens, fragments or URL credentials to Telegram.
    return `${url.origin}${url.pathname}`;
  } catch {
    return null;
  }
}

export function formatFeedback(data: FeedbackMessage, accountEmail?: string): string {
  const lines = [
    '<b>Text-to-BPMN · Feedback</b>',
    '',
    escapeHtml(data.message),
    '',
    accountEmail
      ? `<b>Account email:</b> ${escapeHtml(accountEmail)}`
      : '<b>Author:</b> Guest',
  ];
  if (data.contact) lines.push(`<b>Reply contact:</b> ${escapeHtml(data.contact)}`);
  if (data.email && data.email !== accountEmail) {
    lines.push(`<b>Provided email (unverified):</b> ${escapeHtml(data.email)}`);
  }
  if (data.pageUrl) lines.push(`<b>Page:</b> ${escapeHtml(data.pageUrl)}`);
  lines.push(`<b>Sent at:</b> ${new Date().toISOString()}`);
  return lines.join('\n');
}

export async function deliverFeedback(
  config: TelegramFeedbackConfig,
  text: string,
  request: typeof fetch = fetch,
): Promise<void> {
  const response = await request(`https://api.telegram.org/bot${config.token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: config.chatId,
      text,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    }),
    signal: AbortSignal.timeout(12000),
  });
  const result: unknown = await response.json();
  if (!response.ok || !result || typeof result !== 'object' ||
      !('ok' in result) || result.ok !== true) {
    // Do not expose Telegram's response or the request URL containing the token.
    throw new Error('Telegram did not confirm feedback delivery');
  }
}
