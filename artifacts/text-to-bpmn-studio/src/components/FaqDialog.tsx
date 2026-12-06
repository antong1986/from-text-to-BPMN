import * as Dialog from '@radix-ui/react-dialog';
import { ChevronDown, X } from 'lucide-react';
import type { Language } from '../i18n';
import { faqContent } from './faqContent';
import './FaqDialog.css';

export default function FaqDialog({ language }: { language: Language }) {
  const copy = faqContent[language];

  return <Dialog.Root>
    <Dialog.Trigger asChild>
      <button type="button" className="faq-trigger" aria-label={copy.open} data-testid="button-faq">
        <span className="faq-trigger-icon" aria-hidden="true">?</span> FAQ
      </button>
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="faq-overlay" />
      <Dialog.Content className="faq-dialog" lang={language} data-testid="modal-faq">
        <div className="faq-header">
          <div>
            <Dialog.Title className="faq-title">{copy.title}</Dialog.Title>
            <Dialog.Description className="faq-description">{copy.description}</Dialog.Description>
          </div>
          <Dialog.Close asChild>
            <button type="button" className="faq-close" aria-label={copy.close} data-testid="button-close-faq">
              <X size={18} aria-hidden="true" />
            </button>
          </Dialog.Close>
        </div>
        <div className="faq-body">
          {copy.sections.map((section, sectionIndex) => <section
            className="faq-section" key={sectionIndex} aria-labelledby={`faq-section-${sectionIndex}`}
          >
            <h3 className="faq-section-title" id={`faq-section-${sectionIndex}`}>
              <span aria-hidden="true">{String(sectionIndex + 1).padStart(2, '0')}</span>
              {section.title}
            </h3>
            <div className="faq-questions">
              {section.questions.map((item, questionIndex) => <details
                className="faq-question" key={questionIndex} open={sectionIndex === 0 && questionIndex === 0}
              >
                <summary>{item.question}<ChevronDown size={16} aria-hidden="true" /></summary>
                <p>{item.answer}</p>
              </details>)}
            </div>
          </section>)}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
