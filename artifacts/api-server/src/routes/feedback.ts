import { Router, type IRouter } from 'express';
import { SendFeedbackBody, SendFeedbackResponse } from '@workspace/api-zod';
import type { AppUser } from '../types/app-user';
import {
  deliverFeedback,
  feedbackPageUrl,
  FeedbackLimiter,
  formatFeedback,
  type TelegramFeedbackConfig,
} from '../lib/feedback';

type FeedbackDependencies = {
  config?: () => TelegramFeedbackConfig | null;
  deliver?: typeof deliverFeedback;
  limiter?: FeedbackLimiter;
};

export function createFeedbackRouter(deps: FeedbackDependencies = {}): IRouter {
  const router = Router();
  const limiter = deps.limiter ?? new FeedbackLimiter();
  const deliver = deps.deliver ?? deliverFeedback;
  const getConfig = deps.config ?? (() => {
    const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
    const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
    return token && chatId ? { token, chatId } : null;
  });

  router.post('/feedback', async (req, res): Promise<void> => {
    const parsed = SendFeedbackBody.safeParse(req.body);
    if (!parsed.success || !parsed.data.message.trim()) {
      res.status(400).json({ error: 'invalid_feedback' });
      return;
    }
    const data = {
      ...parsed.data,
      message: parsed.data.message.trim(),
      contact: parsed.data.contact?.trim() || undefined,
    };
    if (data.pageUrl) {
      const cleanUrl = feedbackPageUrl(data.pageUrl);
      if (!cleanUrl) {
        res.status(400).json({ error: 'invalid_page_url' });
        return;
      }
      data.pageUrl = cleanUrl;
    }
    const config = getConfig();
    if (!config) {
      res.status(503).json({ error: 'feedback_unavailable' });
      return;
    }
    const user = req.isAuthenticated?.() ? req.user as AppUser | undefined : undefined;
    // app trusts its proxies globally; use the nearest forwarded hop rather
    // than a spoofable left-most X-Forwarded-For value for this public endpoint.
    const clientIp = req.ips.at(-1) ?? req.socket.remoteAddress ?? 'unknown';
    const retryAfter = limiter.reserve([
      `ip:${clientIp}`,
      ...(user ? [`user:${user.id}`] : []),
    ]);
    if (retryAfter > 0) {
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: 'feedback_rate_limited' });
      return;
    }
    try {
      await deliver(config, formatFeedback(data, user?.email));
      req.log.info({ authenticated: Boolean(user) }, 'Feedback delivered to Telegram');
      res.json(SendFeedbackResponse.parse({ success: true }));
    } catch {
      // Errors from fetch can contain the bot token URL. Log no raw errors,
      // contact information, email addresses or message contents.
      req.log.warn('Telegram feedback delivery failed');
      res.status(502).json({ error: 'feedback_delivery_failed' });
    }
  });
  return router;
}

export default createFeedbackRouter();
