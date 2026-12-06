import { useId, useRef, useState, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { CheckCircle2, MessageSquare, Send, X } from 'lucide-react';
import { useSendFeedback } from '@workspace/api-client-react';
import type { Language } from '../i18n';
import './FaqDialog.css';
import './FeedbackDialog.css';

const feedbackCopy = {
  en: {
    button: 'Feedback',
    title: 'Send feedback',
    description: 'Found a bug or have an idea? Send a message to the studio team.',
    message: 'Your message',
    placeholder: 'Describe a bug, share an idea, or ask a question...',
    contact: 'Your email or Telegram (optional)',
    contactPlaceholder: 'you@example.com or @username',
    privacy: 'Your message and contact details will be sent to our team via Telegram.',
    send: 'Send message',
    sending: 'Sending…',
    success: 'Thank you! Message sent.',
    close: 'Close',
    failed: 'Could not send your message. Your text is saved here — please try again later.',
    unavailable: 'Feedback is temporarily unavailable. Your text is saved here — please try again later.',
    limited: 'Too many messages. Please wait a few minutes before trying again.',
    invalid: 'Enter a message between 1 and 2000 characters and check your contact details.',
  },
  ru: {
    button: 'Обратная связь',
    title: 'Обратная связь',
    description: 'Нашли ошибку или есть идея? Напишите команде студии.',
    message: 'Ваше сообщение',
    placeholder: 'Опишите проблему, идею или задайте вопрос...',
    contact: 'Ваш email или Telegram для ответа (необязательно)',
    contactPlaceholder: 'you@example.com или @username',
    privacy: 'Сообщение и контактные данные будут отправлены нашей команде через Telegram.',
    send: 'Отправить',
    sending: 'Отправляем…',
    success: 'Спасибо! Сообщение отправлено.',
    close: 'Закрыть',
    failed: 'Не удалось отправить сообщение. Текст сохранён в форме — попробуйте позже.',
    unavailable: 'Обратная связь временно недоступна. Текст сохранён в форме — попробуйте позже.',
    limited: 'Слишком много сообщений. Подождите несколько минут перед повторной отправкой.',
    invalid: 'Введите сообщение от 1 до 2000 символов и проверьте контактные данные.',
  },
};

export default function FeedbackDialog({ language, email }: { language: Language; email?: string }) {
  const copy = feedbackCopy[language];
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [contact, setContact] = useState(email ?? '');
  const sending = useRef(false);
  const formId = useId();
  const mutation = useSendFeedback({ mutation: { retry: false } });
  const status = mutation.error?.status;
  const error = status === 429 ? copy.limited : status === 503 ? copy.unavailable
    : status === 400 ? copy.invalid : copy.failed;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current || !message.trim() || message.length > 2000) return;
    sending.current = true;
    const pageUrl = `${window.location.origin}${window.location.pathname}`;
    try {
      const receipt = await mutation.mutateAsync({
        data: {
          message: message.trim(),
          ...(contact.trim() && contact.trim() !== email?.trim()
            ? { contact: contact.trim() }
            : {}),
          ...(pageUrl.length <= 500 ? { pageUrl } : {}),
        },
      });
      if (receipt.success) setMessage('');
    } catch {
      // The localized inline error below keeps the draft intact for a retry.
    } finally {
      sending.current = false;
    }
  }

  return <Dialog.Root open={open} onOpenChange={next => {
    if (next && !mutation.isPending) mutation.reset();
    setOpen(next);
  }}>
    <Dialog.Trigger asChild>
      <button type="button" className="faq-trigger feedback-trigger" data-testid="button-feedback">
        <MessageSquare size={13} aria-hidden="true" />{copy.button}
      </button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="faq-overlay" />
      <Dialog.Content className="faq-dialog feedback-dialog" lang={language} data-testid="modal-feedback">
        <div className="faq-header">
          <div>
            <Dialog.Title className="faq-title">{copy.title}</Dialog.Title>
            <Dialog.Description className="faq-description">{copy.description}</Dialog.Description>
          </div>
          <Dialog.Close asChild>
            <button type="button" className="faq-close" aria-label={copy.close}><X size={18} aria-hidden="true" /></button>
          </Dialog.Close>
        </div>
        {mutation.isSuccess && mutation.data.success ? <div className="feedback-success">
          <CheckCircle2 size={32} aria-hidden="true" />
          <p role="status" data-testid="feedback-success">{copy.success}</p>
          <Dialog.Close asChild><button type="button" className="feedback-submit">{copy.close}</button></Dialog.Close>
        </div> : <form className="feedback-form" onSubmit={event => void submit(event)}>
          <label htmlFor={`${formId}-message`}>{copy.message}</label>
          <textarea
            id={`${formId}-message`} value={message} onChange={event => setMessage(event.target.value)}
            placeholder={copy.placeholder} required maxLength={2000} disabled={mutation.isPending}
            aria-describedby={`${formId}-count`} data-testid="input-feedback-message"
          />
          <span className="feedback-count" id={`${formId}-count`}>{message.length} / 2000</span>
          <label htmlFor={`${formId}-contact`}>{copy.contact}</label>
          <input
            id={`${formId}-contact`} value={contact} onChange={event => setContact(event.target.value)}
            placeholder={copy.contactPlaceholder} maxLength={250} autoComplete="email"
            disabled={mutation.isPending} data-testid="input-feedback-contact"
          />
          {mutation.isError && <p className="feedback-error" role="alert">{error}</p>}
          <p className="feedback-privacy">{copy.privacy}</p>
          <button type="submit" className="feedback-submit" disabled={mutation.isPending || !message.trim()} data-testid="button-send-feedback">
            {mutation.isPending ? <span className="spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
            {mutation.isPending ? copy.sending : copy.send}
          </button>
        </form>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
