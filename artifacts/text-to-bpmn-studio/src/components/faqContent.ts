import { getUiText, type Language } from '../i18n';

const ruUi = getUiText('ru');

type FaqSection = {
  title: string;
  questions: { question: string; answer: string }[];
};

export const faqContent: Record<Language, {
  title: string;
  description: string;
  open: string;
  close: string;
  sections: FaqSection[];
}> = {
  en: {
    title: 'Frequently Asked Questions',
    description: 'A quick guide to diagrams, documentation and your account.',
    open: 'Open frequently asked questions',
    close: 'Close FAQ',
    sections: [
      {
        title: 'Creating & Editing Diagrams',
        questions: [
          {
            question: 'How do I generate a BPMN diagram?',
            answer: 'Describe your business process in plain text in the "Describe the business process" field on the left panel—or upload an existing file via "Import document" (DOCX, TXT, MD, up to 5 MB)—and click "Generate diagram".',
          },
          {
            question: 'Can I edit an existing BPMN diagram?',
            answer: 'Yes. Click "Import diagram" in the top bar to load an existing .bpmn file onto the canvas, or use the built-in BPMN.io toolbar on the left side of the canvas to manually add, move, or modify events, gateways, tasks, and pools.',
          },
          {
            question: 'What languages are supported?',
            answer: 'You can switch the interface between Eng / Рус at the top left, and write process descriptions in either language—the AI will generate diagram labels in the same language.',
          },
        ],
      },
      {
        title: 'AI Validator & Documentation',
        questions: [
          {
            question: 'How does the AI validator work?',
            answer: 'After generating a diagram, the AI validator automatically reviews your process logic, finds bottlenecks or missing branches, and asks clarifying questions in the chat panel. You can reply directly in the chat to refine the diagram, or click "Select on diagram" to inspect specific elements.',
          },
          {
            question: 'Where can I generate project documents?',
            answer: 'Open "Generate specification" in the top panel to download Markdown (.md) or Word (.docx), create a User Flow, or generate a Database Schema from your diagram.',
          },
          {
            question: 'How do I create a Customer Journey Map?',
            answer: 'Open "Generate specification" and choose "Generate CJM". The map summarizes a human persona’s goal and experience across process stages, including actions, touchpoints, emotions, pain points, and opportunities. You can export it as Markdown or CSV. A clearly identifiable human participant is required.',
          },
          {
            question: 'How do I use a User Flow in Figma?',
            answer: 'Choose "Generate User Flow" from "Generate specification". Your BPMN diagram needs at least one human-facing User Task. The flow runs top to bottom; gateways appear as diamonds, and every outgoing branch is labeled Yes/No or with its BPMN condition. Click "Copy Mermaid code" and paste it into the Mermaid to Figma plugin for editable blocks and connectors, or download a Figma-compatible SVG or Markdown file.',
          },
        ],
      },
      {
        title: 'Export & Compatibility',
        questions: [
          {
            question: 'Which export formats are available?',
            answer: 'At the bottom of the canvas, you can save your work via "Download BPMN (XML)"—fully compatible with Camunda, Bizagi, Draw.io, and other BPMN 2.0 tools—or "Download SVG" for crisp vector graphics in presentations and docs.',
          },
        ],
      },
      {
        title: 'Account & Premium Subscription',
        questions: [
          {
            question: 'What is included in the Free plan vs. Premium?',
            answer: 'New accounts start with free generations (shown next to your email in the top-right corner) so you can test diagram creation and AI validation. Upgrading via "Buy Premium" unlocks higher generation limits and full access to advanced features.',
          },
          {
            question: 'How does Premium billing work?',
            answer: 'Premium is a monthly recurring subscription processed securely via Lemon Squeezy. You can cancel anytime with one click through your receipt email or customer portal, keeping access until the end of your current billing period.',
          },
        ],
      },
    ],
  },
  ru: {
    title: 'Частые вопросы (FAQ)',
    description: 'Краткая справка о диаграммах, документации и вашем аккаунте.',
    open: 'Открыть частые вопросы',
    close: 'Закрыть справку',
    sections: [
      {
        title: 'Создание и редактирование диаграмм',
        questions: [
          {
            question: 'Как сгенерировать BPMN-диаграмму?',
            answer: `Опишите бизнес-процесс своими словами в поле «${ruUi.describeProcess}» на левой панели или загрузите готовый файл через «${ruUi.importDocument}» (DOCX, TXT, MD до 5 МБ), а затем нажмите «${ruUi.generateDiagram}».`,
          },
          {
            question: 'Можно ли доработать уже готовую схему?',
            answer: `Да. Вы можете загрузить существующий файл через «${ruUi.importDiagram}» в верхней панели или вручную отредактировать любую схему с помощью встроенного редактора BPMN.io (панель инструментов слева на холсте: события, шлюзы, задачи, пулы и дорожки).`,
          },
          {
            question: 'Какие языки поддерживаются?',
            answer: 'Вы можете переключить язык интерфейса (Eng / Рус) в левом верхнем углу и описывать процессы на русском или английском — ИИ создаст подписи на диаграмме на языке вашего запроса.',
          },
        ],
      },
      {
        title: 'ИИ-валидатор и проектная документация',
        questions: [
          {
            question: `Как работает ${ruUi.validatorTitle.toLowerCase()}?`,
            answer: `После построения схемы ${ruUi.validatorTitle.toLowerCase()} автоматически проверяет логику процесса, находит узкие места или пропущенные ветки и задаёт уточняющие вопросы в чате слева. Вы можете отвечать прямо в диалоге, чтобы улучшить схему, или нажать «${ruUi.selectOnDiagram}», чтобы подсветить нужные элементы на холсте.`,
          },
          {
            question: `Где сформировать документацию по проекту?`,
            answer: `Откройте меню «${ruUi.specGenerate}» в верхней панели: там можно скачать ТЗ в форматах Markdown (.md) или Word (.docx), сформировать User Flow или схему БД.`,
          },
          {
            question: 'Как сформировать карту пути клиента?',
            answer: `Откройте меню «${ruUi.specGenerate}» и выберите «${ruUi.cjmGenerate}». Карта показывает цель персоны и её опыт на этапах процесса: действия, точки контакта, эмоции, проблемы и возможности для улучшения. Результат можно скачать в Markdown или CSV. Для построения в процессе должен быть явно определяемый участник-человек.`,
          },
          {
            question: 'Как перенести User Flow в Figma?',
            answer: `Выберите «${ruUi.userFlowGenerate}» в меню «${ruUi.specGenerate}». В BPMN-схеме должна быть хотя бы одна пользовательская задача. User Flow строится сверху вниз: шлюзы отображаются ромбами, а каждая исходящая ветка подписывается «Да»/«Нет» или условием из BPMN. Нажмите «${ruUi.userFlowCopyCode}» и вставьте код в плагин Mermaid to Figma, чтобы получить редактируемые блоки и стрелки, или скачайте SVG для Figma либо Markdown.`,
          },
        ],
      },
      {
        title: 'Экспорт и совместимость',
        questions: [
          {
            question: 'В каких форматах можно скачать результат?',
            answer: `В нижней части холста доступны два формата: «${ruUi.exportBpmn}» — стандарт BPMN 2.0, который открывается в Camunda, Bizagi, Draw.io и других системах, а также «${ruUi.exportSvg}» — векторное изображение без потери качества для презентаций и документации.`,
          },
        ],
      },
      {
        title: 'Аккаунт и подписка Premium',
        questions: [
          {
            question: 'Чем отличается бесплатный доступ от Premium?',
            answer: `После регистрации вам доступны бесплатные генерации (остаток отображается рядом с вашим email в правом верхнем углу), чтобы протестировать создание схем и работу ИИ-валидатора. Подписка «${ruUi.buyPremium}» снимает ограничения и открывает полный доступ к генерациям и инструментам.`,
          },
          {
            question: 'Как устроена оплата и продление подписки?',
            answer: 'Подписка оформляется через Lemon Squeezy и продлевается автоматически раз в месяц. Вы можете отменить её в любой момент в один клик по ссылке из письма с чеком — доступ сохранится до конца оплаченного периода.',
          },
        ],
      },
    ],
  },
};
