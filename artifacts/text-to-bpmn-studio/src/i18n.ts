export type Language = 'en' | 'ru';

export function detectSourceLanguage(text: string): Language {
  const cyrillicCount = [...text.matchAll(/\p{Script=Cyrillic}/gu)].length;
  const latinCount = [...text.matchAll(/\p{Script=Latin}/gu)].length;
  return cyrillicCount > latinCount ? 'ru' : 'en';
}

export interface StudioCopy {
  brandName: string;
  pageTitle: string;
  pageDescription: string;
  brandCaption: string;
  languageSwitcher: string;
  switchToEnglish: string;
  switchToRussian: string;
  descriptionStep: string;
  describeProcess: string;
  clearText: string;
  clearTextTitle: string;
  nothingToClearTitle: string;
  processingDocument: string;
  importDocument: string;
  importNote: string;
  chooseDocument: string;
  descriptionPlaceholder: string;
  descriptionAria: string;
  designingAria: string;
  loginToGenerateAria: string;
  importingDocument: string;
  designingProcess: string;
  generateDiagram: string;
  loginWithGoogle: string;
  modelBuildingProgress: string;
  documentBuildingProgress: string;
  largeDocumentNotice: string;
  generationError: string;
  refinementErrorFallback: string;
  documentErrorFallback: string;
  validatorTitle: string;
  selectOnDiagram: string;
  selectOnDiagramTitle: string;
  selectionHint: string;
  selectionPromptTitle: (count:number) => string;
  selectionPromptPlaceholder: string;
  selectionApply: string;
  selectionCancel: string;
  selectionApplying: string;
  selectionEditFallback: string;
  selectionNoChange: string;
  chatEmptyFirstLine: string;
  chatEmptySecondLine: string;
  refiningDiagram: string;
  replyPlaceholder: string;
  replyAria: string;
  questions: readonly string[];
  fallbackTaskName: string;
  footerWorkflow: string;
  resizeTitle: string;
  resizeAria: string;
  collapseSidebar: string;
  expandSidebar: string;
  canvasTitle: string;
  canvasReady: string;
  canvasSummary: (nodes: number, flows: number) => string;
  importDiagram: string;
  importXml: string;
  importSvg: string;
  importingDiagram: string;
  diagramImportError: string;
  svgImportError: string;
  databaseButton: string;
  sqlGenerating: string;
  sqlGenerationError: string;
  validatorTooltip: string;
  adminUnlimited: string;
  unlimited: string;
  freeQuota: (count: number) => string;
  buyPremium: string;
  paymentCurrencyPrompt: string;
  paymentCurrencyAria: string;
  payInRublesSbp: string;
  payInUsd: string;
  paymentCreating: string;
  paymentError: string;
  paymentClose: string;
  logout: string;
  authPrompt: string;
  authChecking: string;
  authRequiredTitle: string;
  authRequiredMessage: string;
  premiumRequiredTitle: string;
  premiumRequiredMessage: string;
  closeAccessPrompt: string;
  clearCanvasConfirmMessage: string;
  clearCanvasConfirmCancel: string;
  clearCanvasConfirmDelete: string;
  clearCanvas: string;
  validated: string;
  waitingForValidator: string;
  bpmnDrawing: string;
  sqlTitle: string;
  sqlDescription: string;
  copied: string;
  copySql: string;
  userFlowGenerate: string;
  userFlowGenerating: string;
  userFlowTitle: string;
  userFlowDescription: string;
  userFlowDiagram: string;
  userFlowCopyCode: string;
  userFlowDownloadSvg: string;
  userFlowDownloadMarkdown: string;
  userFlowCopied: string;
  userFlowFigmaTip: string;
  userFlowGenerationError: string;
  userFlowRenderError: string;
  cjmGenerate: string;
  cjmGenerating: string;
  cjmTitle: string;
  cjmDescription: string;
  cjmGenerationError: string;
  cjmLoading: string;
  cjmNoPersona: string;
  cjmNoPersonaDetail: string;
  cjmPersona: string;
  cjmGoal: string;
  cjmStage: string;
  cjmActions: string;
  cjmTouchpoints: string;
  cjmEmotions: string;
  cjmPainPoints: string;
  cjmOpportunities: string;
  cjmEmptyCell: string;
  cjmScore: string;
  cjmDownloadMarkdown: string;
  cjmDownloadCsv: string;
  cjmDownloadPng: string;
  cjmDownloadingPng: string;
  cjmDownloadSvg: string;
  cjmDownloadingSvg: string;
  cjmExportMarkdownTitle: string;
  cjmExportCsvTitle: string;
  cjmExportPngTitle: string;
  cjmExportPngError: string;
  cjmExportSvgTitle: string;
  cjmExportSvgError: string;
  close: string;
  tasks: string;
  gateways: string;
  closeTaskChooser: string;
  closeGatewayChooser: string;
  rollback: string;
  task: string;
  taskDescription: string;
  userTask: string;
  userTaskDescription: string;
  serviceTask: string;
  serviceTaskDescription: string;
  exclusiveGateway: string;
  exclusiveGatewayDescription: string;
  parallelGateway: string;
  parallelGatewayDescription: string;
  eventBasedGateway: string;
  eventBasedGatewayDescription: string;
  renderError: string;
  exportXmlError: string;
  exportSvgError: string;
  exportBpmn: string;
  exportSvg: string;
  specGenerating: string;
  specGenerate: string;
  specDownloadMarkdown: string;
  specDownloadWord: string;
  specTooltip: string;
  specErrorTitle: string;
  specErrorMessage: string;
  closeError: string;
  errorBoundaryTitle: string;
  errorBoundaryDescription: string;
  tryAgain: string;
  notFoundTitle: string;
  notFoundDescription: string;
}

const english: StudioCopy = {
  brandName: 'Artefactor',
  pageTitle: 'Artefactor — Process Studio',
  pageDescription: 'Create BPMN diagrams, specifications, database schemas, User Flows, and customer journey maps from text.',
  brandCaption: 'Process Studio',
  languageSwitcher: 'Interface language',
  switchToEnglish: 'Switch interface language to English',
  switchToRussian: 'Switch interface language to Russian',
  descriptionStep: 'STEP 01 · DESCRIPTION',
  describeProcess: 'Describe the business process',
  clearText: 'Clear text',
  clearTextTitle: 'Clear the description, chat, and error message',
  nothingToClearTitle: 'Nothing to clear: all text fields are already empty',
  processingDocument: 'Processing document…',
  importDocument: 'Import document',
  importNote: 'DOCX, TXT, MD · max 5 MB',
  chooseDocument: 'Choose a DOCX or TXT file',
  descriptionPlaceholder: 'For example: A customer submits a request, a manager reviews it and, if everything is correct, sends it to fulfillment…',
  descriptionAria: 'Process description',
  designingAria: 'AI is designing the process',
  loginToGenerateAria: 'Sign in with Google to generate a diagram',
  importingDocument: 'Importing document…',
  designingProcess: 'AI is designing the process…',
  generateDiagram: 'Generate diagram',
  loginWithGoogle: 'Sign in with Google',
  modelBuildingProgress: 'The model is building the diagram. Please keep this page open.',
  documentBuildingProgress: 'Extracting text and building the diagram…',
  largeDocumentNotice: 'Large document — analysis and diagram generation may take 30–60 seconds.',
  generationError: 'Could not build the diagram. The model may be busy. Please try again later.',
  refinementErrorFallback: 'Could not update the diagram. The original diagram is preserved. Please clarify your response and try again.',
  documentErrorFallback: 'Could not import the document. Check the file format and try again.',
  validatorTitle: 'AI validator',
  selectOnDiagram: 'Select on diagram',
  selectOnDiagramTitle: 'Select diagram elements to change them with AI (Esc to cancel)',
  selectionHint: 'Select diagram elements to change',
  selectionPromptTitle: count => `Selected elements: ${count}`,
  selectionPromptPlaceholder: 'Describe what to change in the selected elements...',
  selectionApply: 'Apply',
  selectionCancel: 'Cancel',
  selectionApplying: 'Applying…',
  selectionEditFallback: 'Could not change the selected elements. The diagram was not modified.',
  selectionNoChange: 'The AI did not change the diagram. Please make the request more specific, e.g. which step to add after which.',
  chatEmptyFirstLine: 'Questions and suggestions about',
  chatEmptySecondLine: 'the generated diagram will appear here',
  refiningDiagram: 'Updating the diagram from your clarification…',
  replyPlaceholder: 'Your response…',
  replyAria: 'Reply to the validator',
  questions: [
    'I drafted the basic process. What should happen if “{{task}}” fails: should the process end, or should the customer be notified?',
    'The diagram is ready. Should “{{task}}” include an additional data check before moving to the next step?',
    'The process logic is clear. Should responsible staff be notified automatically after “{{task}}” is completed?',
  ],
  fallbackTaskName: 'this step',
  footerWorkflow: 'LOGIC · DIAGRAM · EXPORT',
  resizeTitle: 'Drag to resize the panel',
  resizeAria: 'Resize sidebar',
  collapseSidebar: 'Collapse sidebar',
  expandSidebar: 'Show sidebar',
  canvasTitle: 'Diagram canvas',
  canvasReady: 'Ready to build a process',
  canvasSummary: (nodes, flows) => `${nodes} elements · ${flows} flows`,
  importDiagram: 'Import diagram',
  importXml: 'Import XML',
  importSvg: 'Import SVG',
  importingDiagram: 'Importing…',
  diagramImportError: 'Could not import this BPMN file. Check that it contains a diagram with layout information.',
  svgImportError: 'This SVG does not contain recognizable BPMN shapes and connections. Export it from Camunda, bpmn.io, or Artefactor and try again.',
  databaseButton: 'Generate Database Schema',
  validatorTooltip: 'Answer the AI validator’s question to confirm the process logic, or finish the scenario manually',
  adminUnlimited: 'Admin / Unlimited',
  unlimited: 'Unlimited',
  freeQuota: (count) => `Free: ${count}`,
  buyPremium: 'Buy Premium',
  paymentCurrencyPrompt: 'Choose a currency',
  paymentCurrencyAria: 'Choose payment currency',
  payInRublesSbp: 'Pay with SBP · 1000 ₽',
  payInUsd: 'Pay in USD · $9.99',
  paymentCreating: 'Opening checkout…',
  paymentError: 'Could not open checkout. Please try again.',
  paymentClose: 'Return to studio',
  logout: 'Sign out',
  authPrompt: 'Sign in to generate',
  authChecking: 'Checking sign-in…',
  authRequiredTitle: 'Sign in to continue',
  authRequiredMessage: 'Sign in with Google to generate a specification or database schema (3 free generations available).',
  premiumRequiredTitle: 'Free generations used',
  premiumRequiredMessage: 'You have used all 3 free AI actions. Choose Premium to continue generating.',
  closeAccessPrompt: 'Close',
  clearCanvasConfirmMessage: 'The diagram will be deleted permanently.',
  clearCanvasConfirmCancel: 'Cancel',
  clearCanvasConfirmDelete: 'Delete',
  clearCanvas: 'Clear canvas',
  validated: 'LOGIC VALIDATED',
  waitingForValidator: 'WAITING FOR VALIDATOR REVIEW',
  bpmnDrawing: 'BPMN 2.0 DIAGRAM',
  sqlTitle: 'Database schema',
  sqlDescription: 'DDL generated from the current BPMN diagram',
  sqlGenerating: 'Generating schema…',
  sqlGenerationError: 'Could not generate the SQL schema. Check the diagram and try again.',
  copied: 'Copied',
  copySql: 'Copy SQL',
  userFlowGenerate: 'Generate User Flow',
  userFlowGenerating: 'Generating User Flow…',
  userFlowTitle: 'User Flow for UI/UX Design',
  userFlowDescription: 'User actions, states, and transitions derived from the current BPMN diagram.',
  userFlowDiagram: 'User flow diagram',
  userFlowCopyCode: 'Copy Mermaid code',
  userFlowDownloadSvg: 'Download SVG',
  userFlowDownloadMarkdown: 'Download Markdown (.md)',
  userFlowCopied: 'Mermaid code copied.',
  userFlowFigmaTip: 'Figma tip: Click "Copy Mermaid code" and paste it into the Mermaid to Figma plugin to get native editable blocks and connectors.',
  userFlowGenerationError: 'Could not generate the User Flow. Check the diagram and try again.',
  userFlowRenderError: 'The Mermaid diagram could not be rendered. Its cleaned code is shown below and can still be copied.',
  cjmGenerate: 'Generate CJM',
  cjmGenerating: 'Building journey map…',
  cjmTitle: 'Customer Journey Map',
  cjmDescription: 'A human-centered view of the experience across this process.',
  cjmGenerationError: 'Could not generate the journey map. Check the diagram and try again.',
  cjmLoading: 'Reading the process through the customer’s experience…',
  cjmNoPersona: 'No human persona found',
  cjmNoPersonaDetail: 'This process does not include a clearly identifiable human participant, so a customer journey could not be mapped.',
  cjmPersona: 'PERSONA',
  cjmGoal: 'Goal',
  cjmStage: 'Stage',
  cjmActions: 'Actions',
  cjmTouchpoints: 'Touchpoints',
  cjmEmotions: 'Emotions',
  cjmPainPoints: 'Pain points',
  cjmOpportunities: 'Opportunities',
  cjmEmptyCell: 'No details identified',
  cjmScore: 'Emotion score',
  cjmDownloadMarkdown: 'Download Markdown (.md)',
  cjmDownloadCsv: 'Download CSV (.csv)',
  cjmDownloadPng: 'Download PNG (2x)',
  cjmDownloadingPng: 'Preparing PNG…',
  cjmDownloadSvg: 'Download SVG',
  cjmDownloadingSvg: 'Preparing SVG…',
  cjmExportMarkdownTitle: 'Export journey as Markdown',
  cjmExportCsvTitle: 'Export journey as CSV',
  cjmExportPngTitle: 'Export the complete journey map as a high-resolution image',
  cjmExportPngError: 'Could not export the journey map as a PNG image.',
  cjmExportSvgTitle: 'Export the complete journey map as a vector image',
  cjmExportSvgError: 'Could not export the journey map as an SVG image.',
  close: 'Close',
  tasks: 'Tasks',
  gateways: 'Gateways',
  closeTaskChooser: 'Close task chooser',
  closeGatewayChooser: 'Close gateway chooser',
  rollback: 'Undo',
  task: 'Task',
  taskDescription: 'A general process task',
  userTask: 'User task',
  userTaskDescription: 'Work performed by a person',
  serviceTask: 'Service task',
  serviceTaskDescription: 'Automated work performed by a service or system',
  exclusiveGateway: 'Exclusive gateway',
  exclusiveGatewayDescription: 'Routes the flow down one path based on data',
  parallelGateway: 'Parallel gateway',
  parallelGatewayDescription: 'Splits the flow into parallel paths or joins them',
  eventBasedGateway: 'Event-based gateway',
  eventBasedGatewayDescription: 'Follows whichever event occurs first',
  renderError: 'Could not display the diagram. Check the diagram structure.',
  exportXmlError: 'Could not export BPMN. Make sure a diagram has been created.',
  exportSvgError: 'Could not export SVG. Make sure a diagram has been created.',
  exportBpmn: 'Download BPMN (XML)',
  exportSvg: 'Download SVG',
  specGenerating: 'Writing specification…',
  specGenerate: 'Generate specification',
  specDownloadMarkdown: 'Download as Markdown (.md)',
  specDownloadWord: 'Download as Word (.docx)',
  specTooltip: 'Answer the AI validator’s question to confirm the process logic, or finish the scenario manually',
  specErrorTitle: 'Specification generation failed',
  specErrorMessage: 'Could not generate the specification. Please try again.',
  closeError: 'Close error message',
  errorBoundaryTitle: 'Something went wrong',
  errorBoundaryDescription: 'This part of the app hit an error. The rest of the app is still running.',
  tryAgain: 'Try again',
  notFoundTitle: '404 Page Not Found',
  notFoundDescription: 'The page you requested could not be found.',
};

const russian: StudioCopy = {
  brandName: 'Артефактор',
  pageTitle: 'Артефактор — Студия процессов',
  pageDescription: 'Создавайте и редактируйте диаграммы процессов BPMN 2.0 по текстовому описанию.',
  brandCaption: 'Студия процессов',
  languageSwitcher: 'Язык интерфейса',
  switchToEnglish: 'Переключить интерфейс на английский',
  switchToRussian: 'Русский язык',
  descriptionStep: 'ШАГ 01 · ОПИСАНИЕ',
  describeProcess: 'Опишите бизнес-процесс',
  clearText: 'Очистить текст',
  clearTextTitle: 'Очистить описание, чат и сообщение об ошибке',
  nothingToClearTitle: 'Очищать пока нечего: все текстовые поля уже пусты',
  processingDocument: 'Обрабатываю документ…',
  importDocument: 'Импорт документа',
  importNote: 'DOCX, TXT, MD · макс. 5 МБ',
  chooseDocument: 'Выбрать файл DOCX или TXT',
  descriptionPlaceholder: 'Например: Клиент отправляет заявку, менеджер проверяет её и, если всё корректно, передаёт в отдел исполнения…',
  descriptionAria: 'Описание процесса',
  designingAria: 'ИИ проектирует процесс',
  loginToGenerateAria: 'Войдите через Google, чтобы сгенерировать диаграмму',
  importingDocument: 'Импортирую документ…',
  designingProcess: 'ИИ проектирует процесс…',
  generateDiagram: 'Сгенерировать диаграмму',
  loginWithGoogle: 'Войти через Google',
  modelBuildingProgress: 'Модель строит диаграмму. Пожалуйста, не закрывайте страницу.',
  documentBuildingProgress: 'Извлекаю текст и строю диаграмму…',
  largeDocumentNotice: 'Большой документ — анализ и построение схемы может занять 30–60 секунд.',
  generationError: 'Не удалось построить диаграмму. Возможно, модель перегружена. Попробуйте позже.',
  refinementErrorFallback: 'Не удалось обновить диаграмму. Исходная схема сохранена — попробуйте уточнить ответ ещё раз.',
  documentErrorFallback: 'Не удалось импортировать документ. Проверьте формат файла и попробуйте ещё раз.',
  validatorTitle: 'Чат-валидатор',
  selectOnDiagram: 'Выделить на диаграмме',
  selectOnDiagramTitle: 'Выделите элементы диаграммы, чтобы изменить их с помощью ИИ (Esc — отмена)',
  selectionHint: 'Выберите элементы на диаграмме для изменения',
  selectionPromptTitle: count => `Выделено элементов: ${count}`,
  selectionPromptPlaceholder: 'Опишите, что изменить в выбранных элементах...',
  selectionApply: 'Применить',
  selectionCancel: 'Отмена',
  selectionApplying: 'Применяю…',
  selectionEditFallback: 'Не удалось изменить выделенные элементы. Диаграмма не изменена.',
  selectionNoChange: 'ИИ не внёс изменений в диаграмму. Сформулируйте запрос конкретнее, например укажите, после какого шага что добавить.',
  chatEmptyFirstLine: 'Здесь появятся замечания и вопросы',
  chatEmptySecondLine: 'по сгенерированной схеме',
  refiningDiagram: 'Обновляю диаграмму по вашему уточнению…',
  replyPlaceholder: 'Ваш ответ…',
  replyAria: 'Ответ валидатору',
  questions: [
    'Я построил базовый процесс. Что должно произойти, если на этапе «{{task}}» возникнет ошибка или отказ: завершить процесс или отправить уведомление клиенту?',
    'Схема готова. Требуется ли на шаге «{{task}}» дополнительная проверка данных перед переходом к следующему этапу?',
    'Логика процесса понятна. Нужно ли автоматически уведомлять ответственных лиц после выполнения шага «{{task}}»?',
  ],
  fallbackTaskName: 'этого этапа',
  footerWorkflow: 'ЛОГИКА · СХЕМА · ЭКСПОРТ',
  resizeTitle: 'Зажмите, чтобы изменить размер',
  resizeAria: 'Изменить ширину панели',
  collapseSidebar: 'Свернуть панель',
  expandSidebar: 'Показать панель',
  canvasTitle: 'Холст диаграммы',
  canvasReady: 'Готов к построению процесса',
  canvasSummary: (nodes, flows) => `${nodes} элементов · ${flows} потоков`,
  importDiagram: 'Импорт диаграммы',
  importXml: 'Импортировать XML',
  importSvg: 'Импортировать SVG',
  importingDiagram: 'Импортирую…',
  diagramImportError: 'Не удалось импортировать BPMN-файл. Проверьте XML и наличие схемы с координатами элементов.',
  svgImportError: 'В SVG не найдены распознаваемые элементы и связи BPMN. Экспортируйте схему из Camunda, bpmn.io или Артефактора и попробуйте снова.',
  databaseButton: 'Сгенерировать схему БД',
  validatorTooltip: 'Ответьте на вопрос ИИ-валидатора, чтобы подтвердить логику процесса или завершите сценарий вручную',
  adminUnlimited: 'Разработчик / Безлимит',
  unlimited: 'Безлимит',
  freeQuota: (count) => `Бесплатно: ${count}`,
  buyPremium: 'Купить Premium',
  paymentCurrencyPrompt: 'Выберите валюту оплаты',
  paymentCurrencyAria: 'Выбор валюты оплаты',
  payInRublesSbp: 'Оплатить через СБП · 1 000 ₽',
  payInUsd: 'Оплатить в иностранной валюте · $9.99 USD',
  paymentCreating: 'Открываю оплату…',
  paymentError: 'Не удалось перейти к оплате. Попробуйте ещё раз.',
  paymentClose: 'Вернуться в студию',
  logout: 'Выйти',
  authPrompt: 'Войдите для генерации',
  authChecking: 'Проверка входа…',
  authRequiredTitle: 'Войдите, чтобы продолжить',
  authRequiredMessage: 'Войдите через Google, чтобы сгенерировать ТЗ или схему БД (доступно 3 бесплатные генерации)',
  premiumRequiredTitle: 'Бесплатные генерации закончились',
  premiumRequiredMessage: 'Вы использовали все 3 бесплатных ИИ-действия. Выберите Premium, чтобы продолжить генерацию.',
  closeAccessPrompt: 'Закрыть',
  clearCanvasConfirmMessage: 'Диаграмма будет удалена без возврата',
  clearCanvasConfirmCancel: 'Отмена',
  clearCanvasConfirmDelete: 'Удалить',
  clearCanvas: 'Очистить холст',
  validated: 'ЛОГИКА ПОДТВЕРЖДЕНА',
  waitingForValidator: 'ОЖИДАЕТ ПРОВЕРКИ ВАЛИДАТОРОМ',
  bpmnDrawing: 'ЧЕРТЁЖ BPMN 2.0',
  sqlTitle: 'Схема базы данных',
  sqlDescription: 'DDL сгенерирован по текущей BPMN-диаграмме',
  sqlGenerating: 'Формирую схему…',
  sqlGenerationError: 'Не удалось сформировать SQL-схему. Проверьте диаграмму и повторите попытку.',
  copied: 'Скопировано',
  copySql: 'Копировать SQL',
  userFlowGenerate: 'Сгенерировать User Flow',
  userFlowGenerating: 'Генерирую User Flow…',
  userFlowTitle: 'User Flow для UI/UX-дизайнера',
  userFlowDescription: 'Сценарий действий, состояний и переходов на основе текущей BPMN-диаграммы.',
  userFlowDiagram: 'Диаграмма User Flow',
  userFlowCopyCode: 'Копировать Mermaid-код',
  userFlowDownloadSvg: 'Скачать SVG',
  userFlowDownloadMarkdown: 'Скачать Markdown (.md)',
  userFlowCopied: 'Mermaid-код скопирован.',
  userFlowFigmaTip: 'Совет для Figma: нажмите «Копировать код» и вставьте его в плагин Mermaid to Figma — схема превратится в редактируемые блоки и стрелки.',
  userFlowGenerationError: 'Не удалось сгенерировать User Flow. Проверьте диаграмму и повторите попытку.',
  userFlowRenderError: 'Не удалось отобразить Mermaid-диаграмму. Очищенный код показан ниже, его можно скопировать.',
  cjmGenerate: 'Сгенерировать CJM',
  cjmGenerating: 'Формирую карту пути…',
  cjmTitle: 'Карта пути клиента',
  cjmDescription: 'Взгляд на опыт человека на каждом этапе процесса.',
  cjmGenerationError: 'Не удалось сформировать карту пути. Проверьте диаграмму и попробуйте ещё раз.',
  cjmLoading: 'Анализирую процесс с точки зрения клиента…',
  cjmNoPersona: 'Человеческая персона не найдена',
  cjmNoPersonaDetail: 'В процессе не найден однозначно определяемый участник-человек, поэтому построить карту клиентского пути не удалось.',
  cjmPersona: 'ПЕРСОНА',
  cjmGoal: 'Цель',
  cjmStage: 'Этап',
  cjmActions: 'Действия',
  cjmTouchpoints: 'Точки контакта',
  cjmEmotions: 'Эмоции',
  cjmPainPoints: 'Проблемы',
  cjmOpportunities: 'Возможности',
  cjmEmptyCell: 'Детали не определены',
  cjmScore: 'Оценка эмоции',
  cjmDownloadMarkdown: 'Скачать Markdown (.md)',
  cjmDownloadCsv: 'Скачать CSV (.csv)',
  cjmDownloadPng: 'Скачать PNG',
  cjmDownloadingPng: 'Подготовка PNG…',
  cjmDownloadSvg: 'Скачать SVG',
  cjmDownloadingSvg: 'Подготовка SVG…',
  cjmExportMarkdownTitle: 'Экспортировать карту в Markdown',
  cjmExportCsvTitle: 'Экспортировать карту в CSV',
  cjmExportPngTitle: 'Скачать всю карту пути в виде изображения высокого разрешения',
  cjmExportPngError: 'Не удалось экспортировать карту пути в PNG.',
  cjmExportSvgTitle: 'Скачать всю карту пути в векторном формате',
  cjmExportSvgError: 'Не удалось экспортировать карту пути в SVG.',
  close: 'Закрыть',
  tasks: 'Задачи',
  gateways: 'Шлюзы',
  closeTaskChooser: 'Закрыть выбор типа задачи',
  closeGatewayChooser: 'Закрыть выбор типа шлюза',
  rollback: 'Вернуться назад',
  task: 'Задача',
  taskDescription: 'Обычная задача процесса',
  userTask: 'Пользовательская задача',
  userTaskDescription: 'Работа, которую выполняет человек',
  serviceTask: 'Сервисная задача',
  serviceTaskDescription: 'Автоматическая работа сервиса или системы',
  exclusiveGateway: 'Исключающий шлюз',
  exclusiveGatewayDescription: 'Направляет поток по одному пути в зависимости от данных',
  parallelGateway: 'Параллельный шлюз',
  parallelGatewayDescription: 'Разделяет поток на параллельные пути или объединяет их',
  eventBasedGateway: 'Шлюз на основе событий',
  eventBasedGatewayDescription: 'Выбирает путь по событию, которое наступит первым',
  renderError: 'Не удалось отобразить диаграмму. Проверьте структуру схемы.',
  exportXmlError: 'Не удалось выгрузить BPMN. Проверьте, что диаграмма построена.',
  exportSvgError: 'Не удалось выгрузить SVG. Проверьте, что диаграмма построена.',
  exportBpmn: 'Скачать BPMN (XML)',
  exportSvg: 'Скачать SVG',
  specGenerating: 'Аналитик пишет ТЗ…',
  specGenerate: 'Сгенерировать ТЗ',
  specDownloadMarkdown: 'Скачать в формате Markdown (.md)',
  specDownloadWord: 'Скачать в формате Word (.docx)',
  specTooltip: 'Ответьте на вопрос ИИ-валидатора, чтобы подтвердить логику процесса или завершите сценарий вручную',
  specErrorTitle: 'Ошибка генерации ТЗ',
  specErrorMessage: 'Не удалось сгенерировать ТЗ. Попробуйте ещё раз.',
  closeError: 'Закрыть сообщение об ошибке',
  errorBoundaryTitle: 'Что-то пошло не так',
  errorBoundaryDescription: 'В этой части приложения произошла ошибка. Остальные функции продолжают работать.',
  tryAgain: 'Попробовать снова',
  notFoundTitle: 'Страница не найдена (404)',
  notFoundDescription: 'Не удалось найти запрошенную страницу.',
};

export function getUiText(language: Language): StudioCopy {
  return language === 'ru' ? russian : english;
}

export function getInitialLanguage(): Language {
  return 'en';
}

const bpmnRussianTranslations: Record<string, string> = {
  'Activate hand tool': 'Включить перемещение холста',
  'Activate lasso tool': 'Включить выделение рамкой',
  'Activate create/remove space tool': 'Включить добавление или удаление пространства',
  'Activate global connect tool': 'Включить инструмент соединения',
  'Create start event': 'Создать начальное событие',
  'Create intermediate/boundary event': 'Создать промежуточное или граничное событие',
  'Create end event': 'Создать конечное событие',
  'Create gateway': 'Создать шлюз',
  'Create task': 'Создать задачу',
  'Create data object reference': 'Создать ссылку на объект данных',
  'Create data store reference': 'Создать ссылку на хранилище данных',
  'Create expanded sub-process': 'Создать развернутый подпроцесс',
  'Create pool/participant': 'Создать пул или участника',
  'Create group': 'Создать группу',
  'Add lane above': 'Добавить дорожку выше',
  'Add lane below': 'Добавить дорожку ниже',
  'Add text annotation': 'Добавить текстовую аннотацию',
  'Align elements': 'Выровнять элементы',
  'Align elements ': 'Выровнять элементы ',
  'Append compensation activity': 'Добавить компенсирующую задачу',
  'Append conditional intermediate catch event': 'Добавить промежуточное условное событие',
  'Append end event': 'Добавить конечное событие',
  'Append gateway': 'Добавить шлюз',
  'Append intermediate/boundary event': 'Добавить промежуточное или граничное событие',
  'Append message intermediate catch event': 'Добавить промежуточное событие получения сообщения',
  'Append receive task': 'Добавить задачу получения сообщения',
  'Append signal intermediate catch event': 'Добавить промежуточное событие получения сигнала',
  'Append task': 'Добавить задачу',
  'Append timer intermediate catch event': 'Добавить промежуточное событие таймера',
  'Change element': 'Изменить элемент',
  'Collection': 'Коллекция',
  'Connect to other element': 'Соединить с другим элементом',
  'Connect using association': 'Соединить ассоциацией',
  'Connect using data input association': 'Соединить ассоциацией входных данных',
  'Delete': 'Удалить',
  'Distribute elements horizontally': 'Распределить элементы по горизонтали',
  'Distribute elements vertically': 'Распределить элементы по вертикали',
  'Divide into three lanes': 'Разделить на три дорожки',
  'Divide into two lanes': 'Разделить на две дорожки',
  'Loop': 'Цикл',
  'Open {element}': 'Открыть {element}',
  'Parallel multi-instance': 'Параллельный многократный запуск',
  'Participant multiplicity': 'Кратность участника',
  'Search in diagram': 'Искать на диаграмме',
  'Sequential multi-instance': 'Последовательный многократный запуск',
  'Toggle non-interrupting': 'Переключить режим без прерывания',
};
const bpmnEnglishTranslations=Object.fromEntries(
  Object.entries(bpmnRussianTranslations).map(([englishText,russianText])=>[russianText,englishText]),
);

export function translateBpmnUi(
  template: string,
  language: Language,
  replacements: Record<string, string> = {},
): string {
  const englishTemplate=bpmnEnglishTranslations[template]??template;
  const localized = language === 'ru'
    ? bpmnRussianTranslations[englishTemplate] ?? template
    : englishTemplate;
  return localized.replace(/{([^}]+)}/g, (_, key: string) => replacements[key] ?? `{${key}}`);
}

const errorPairs: Array<[string, string]> = [
  ['Не удалось построить диаграмму: модель перегружена. Попробуйте повторить запрос позже.', 'Could not build the diagram because the model is busy. Please try again later.'],
  ['Не удалось обновить диаграмму. Исходная схема сохранена — попробуйте уточнить ответ ещё раз.', 'Could not update the diagram. The original diagram is preserved. Please clarify your response and try again.'],
  ['Не удалось импортировать документ. Проверьте формат файла и попробуйте ещё раз.', 'Could not import the document. Check the file format and try again.'],
  ['Не удалось отобразить диаграмму. Проверьте структуру схемы.', 'Could not display the diagram. Check the diagram structure.'],
  ['Не удалось выгрузить BPMN. Проверьте, что диаграмма построена.', 'Could not export BPMN. Make sure a diagram has been created.'],
  ['Не удалось выгрузить SVG. Проверьте, что диаграмма построена.', 'Could not export SVG. Make sure a diagram has been created.'],
  ['Для генерации войдите через Google.', 'Sign in with Google to generate a diagram.'],
  ['Сессия пользователя больше не действительна. Войдите через Google.', 'Your session is no longer valid. Sign in with Google again.'],
  ['Бесплатные генерации закончились. Войдите в аккаунт с подпиской или обратитесь к администратору.', 'Your free generations are used up. Sign in with a subscription or contact the administrator.'],
  ['Генерации временно ограничены правилами использования подписки. Попробуйте позже.', 'Generations are temporarily limited under the subscription fair-use policy. Please try again later.'],
  ['Не удалось дождаться ответа Gemini после повторных попыток. Описание сохранено — попробуйте ещё раз немного позже.', 'Gemini did not respond after several attempts. Your description is saved; please try again shortly.'],
  ['Ответ Gemini превысил лимит длины и был обрезан. Разделите процесс на части. Исходное описание сохранено.', 'Gemini’s response exceeded the length limit and was truncated. Split the process into smaller parts. Your description is saved.'],
  ['Файл слишком большой. Максимальный размер — 5 МБ.', 'The file is too large. The maximum size is 5 MB.'],
  ['Не удалось принять файл. Загрузите документ .docx, .txt или .md.', 'Could not receive the file. Upload a .docx, .txt, or .md document.'],
  ['Выберите файл .docx, .txt или .md для импорта.', 'Choose a .docx, .txt, or .md file to import.'],
  ['Не удалось обработать документ.', 'Could not process the document.'],
  ['Уточнение не сохранило исходные элементы схемы. Повторите ответ или уточните, какую ветвь изменить.', 'The clarification did not preserve the existing diagram elements. Try again or specify which branch to change.'],
  ['Уточнение создало некорректные связи. Исходная диаграмма сохранена.', 'The clarification created invalid connections. The original diagram is preserved.'],
  ['Уточнение нарушило существующую ветвь процесса. Диаграмма сохранена без изменений.', 'The clarification would break an existing process branch. The diagram is unchanged.'],
  ['Модель не внесла изменение в диаграмму. Попробуйте описать, на каком шаге должна появиться новая ветвь или действие.', 'The model did not change the diagram. Specify where the new branch or action should appear.'],
  ['OPENROUTER_API_KEY не настроен в Secrets проекта.', 'OPENROUTER_API_KEY is not configured in the project Secrets.'],
  ['OpenRouter не смог построить диаграмму. Проверьте настройки модели и API-ключ.', 'OpenRouter could not build the diagram. Check the model settings and API key.'],
  ['В BPMN найдены русские подписи, хотя исходное описание написано на английском.', 'Russian BPMN labels were found even though the source description is English.'],
  ['В BPMN найдены английские подписи, хотя исходное описание написано на русском.', 'English BPMN labels were found even though the source description is Russian.'],
  ['Язык подписей BPMN не соответствует языку исходного описания.', 'The BPMN label language does not match the source description.'],
  ['OpenRouter продолжает ограничивать запросы после повторных попыток. Проверьте квоту модели и повторите запрос позже.', 'OpenRouter is still rate-limiting requests after retries. Check the model quota and try again later.'],
  ['OpenRouter не ответил после повторных попыток. Проверьте доступность модели и повторите запрос позже.', 'OpenRouter did not respond after several attempts. Check model availability and try again later.'],
  ['OpenRouter не ответил на автоматическую попытку исправления. Повторите запрос позже.', 'OpenRouter did not respond to the automatic correction attempt. Please try again later.'],
  ['OpenRouter продолжает ограничивать запросы после повторных попыток. Проверьте квоту модели и повторите запрос позже.', 'OpenRouter is still rate-limiting requests after retries. Check the model quota and try again later.'],
  ['OpenRouter не смог построить диаграмму. Проверьте настройки модели и API-ключ.', 'OpenRouter could not build the diagram. Check the model settings and API key.'],
  ['Ответ OpenRouter не удалось разобрать как JSON.', 'Could not parse the OpenRouter response as JSON.'],
  ['Не удалось завершить сессию.', 'Could not end the session.'],
  ['A non-empty description is required.', 'Введите описание процесса.'],
  ['A description, clarification, and BPMN graph are required.', 'Нужны описание процесса, уточнение и BPMN-граф.'],
  ['A valid BPMN graph is required.', 'Нужен корректный BPMN-граф.'],
  ['Gemini returned an invalid response.', 'Gemini вернул некорректный ответ.'],
  ['Gemini вернул некорректный ответ.', 'Gemini returned an invalid response.'],
  ['Достигнут лимит запросов Gemini. Описание сохранено — повторите запрос позже или проверьте квоту Google.', 'Gemini request limit reached. Your description is saved; try again later or check your Google quota.'],
  ['Gemini временно недоступен. Автоматические повторные попытки не помогли. Описание сохранено — попробуйте немного позже.', 'Gemini is temporarily unavailable. Automatic retries did not help. Your description is saved; try again shortly.'],
  ['Gemini временно недоступен. OpenRouter также не смог обработать запрос. Описание сохранено — попробуйте позже.', 'Gemini is temporarily unavailable. OpenRouter could not process the request either. Your description is saved; try again later.'],
  ['Gemini отклонил доступ. Администратору нужно проверить ключ API и разрешения Google.', 'Gemini denied access. An administrator should check the API key and Google permissions.'],
  ['Gemini отклонил запрос. Возможно, описание превышает ограничения модели; попробуйте разделить процесс на части.', 'Gemini rejected the request. The description may exceed model limits; try splitting the process into smaller parts.'],
  ['Gemini отклонил запрос. Администратору нужно проверить настройки модели.', 'Gemini rejected the request. An administrator should check the model settings.'],
  ['Gemini returned an empty response.', 'Gemini вернул пустой ответ.'],
  ['Gemini did not return a valid BPMN graph.', 'Gemini не вернул корректный BPMN-граф.'],
  ['Gemini returned a graph in an invalid format.', 'Gemini вернул граф в неверном формате.'],
  ['Gemini did not return a valid BPMN graph update.', 'Gemini не вернул корректное обновление BPMN-графа.'],
  ['Gemini returned a graph update in an invalid format.', 'Gemini вернул обновление графа в неверном формате.'],
  ['Gemini returned an empty specification.', 'Gemini вернул пустое техническое задание.'],
  ['Gemini returned a specification in an invalid format.', 'Gemini вернул техническое задание в неверном формате.'],
  ['AI_API_KEY is not configured in the app\'s Secrets.', 'AI_API_KEY не настроен в Secrets проекта.'],
  ['The uploaded file is not a valid DOCX archive.', 'Загруженный файл не является корректным DOCX-документом.'],
  ['Only .docx, .txt, and .md files are supported.', 'Поддерживаются только файлы .docx, .txt и .md.'],
  ['The document does not contain readable text.', 'В документе не найден читаемый текст.'],
  ['No JSON object in model response.', 'В ответе модели не найден JSON-объект.'],
  ['Model response must be a JSON object.', 'Ответ модели должен быть JSON-объектом.'],
  ['Missing nodes or edges.', 'В графе отсутствуют узлы или связи.'],
  ['A non-empty description is required.', 'Введите описание процесса.'],
  ['The description must contain between 1 and 100000 characters.', 'Описание должно содержать от 1 до 100 000 символов.'],
  ['Retry limit exceeded', 'Превышено число повторных попыток.'],
  ['Отсутствует тег definitions', 'The definitions tag is missing.'],
  ['Не найден блок BPMNDiagram', 'The BPMNDiagram block was not found.'],
  ['Ошибка парсинга синтаксиса', 'XML syntax parsing failed.'],
  ['Граф процесса пуст или имеет неверный формат.', 'The process graph is empty or has an invalid format.'],
  ['Идентификаторы узлов должны быть уникальны.', 'Node identifiers must be unique.'],
  ['Связь ссылается на отсутствующий узел.', 'A connection refers to a missing node.'],
  ['XML диаграммы повреждён.', 'The diagram XML is malformed.'],
  ['В XML не найден процесс BPMN.', 'No BPMN process was found in the XML.'],
  ['В XML не найдены элементы процесса или диаграммы BPMN.', 'The XML is missing the BPMN process or diagram elements.'],
  ['Не удалось подготовить XML для уточнения диаграммы.', 'Could not prepare the XML for diagram refinement.'],
  ['Связь уточнения ссылается на неизвестный узел.', 'A refinement connection refers to an unknown node.'],
  ['Не удалось восстановить входящие и исходящие связи.', 'Could not restore incoming and outgoing connections.'],
  ['Не удалось определить нижнюю границу существующей схемы.', 'Could not determine the bottom edge of the existing diagram.'],
  ['Не удалось определить расположение нового процесса.', 'Could not determine the position for the new process.'],
  ['Ответ не содержит JSON-граф.', 'The response does not contain a JSON graph.'],
  ['Не удалось создать SQL-схему: BPMN XML некорректен.', 'Could not build the SQL schema because the BPMN XML is invalid.'],
  ['Граф не содержит nodes и edges.', 'The graph is missing nodes or edges.'],
  ['Неверный узел.', 'Invalid node.'],
  ['Неверный id или тип узла.', 'Invalid node ID or type.'],
  ['Пустой граф или повторяющиеся id.', 'The graph is empty or contains duplicate IDs.'],
  ['Неверная связь.', 'Invalid connection.'],
  ['Уточнение нарушило баланс шлюзов BPMN или слияние альтернативных потоков. Исходная диаграмма сохранена.', 'The clarification broke BPMN gateway balance or alternative-flow merging. The original diagram has been preserved.'],
];

export function localizeKnownError(message: string, language: Language): string {
  const match = errorPairs.find(([russianText, englishText]) =>
    message === russianText || message === englishText,
  );
  if (match) {
    const firstIsRussian=/[А-Яа-яЁё]/.test(match[0]);
    const russianText=firstIsRussian?match[0]:match[1];
    const englishText=firstIsRussian?match[1]:match[0];
    return language === 'ru' ? russianText : englishText;
  }

  const promptLength = message.match(/^textPrompt must contain between 1 and ([\d,]+) characters\.$/);
  if (promptLength) {
    const max = promptLength[1];
    return language === 'ru'
      ? `Описание должно содержать от 1 до ${max} символов.`
      : `The description must contain between 1 and ${max} characters.`;
  }
  const httpGenerationError = message.match(/^Ошибка генерации: HTTP (\d{3})\.$/);
  if (httpGenerationError) {
    return language === 'ru'
      ? `Ошибка генерации: HTTP ${httpGenerationError[1]}.`
      : `Diagram generation failed: HTTP ${httpGenerationError[1]}.`;
  }
  const missingModelJson = message.match(/^Ответ OpenRouter не удалось разобрать как JSON: (.+)$/);
  if (missingModelJson) {
    return language === 'ru'
      ? `Ответ OpenRouter не удалось разобрать как JSON: ${missingModelJson[1]}`
      : `Could not parse the OpenRouter response as JSON: ${missingModelJson[1]}`;
  }
  const dynamicNodeError = message.match(/^Не удалось создать узел (.+)\.$/);
  if (dynamicNodeError) {
    return language === 'ru'
      ? message
      : `Could not create node ${dynamicNodeError[1]}.`;
  }
  const dynamicFlowError = message.match(/^Не удалось создать поток (.+)\.$/);
  if (dynamicFlowError) {
    return language === 'ru'
      ? message
      : `Could not create flow ${dynamicFlowError[1]}.`;
  }
  const dynamicPositionError = message.match(/^Не удалось определить расположение узла (.+)\.$/);
  if (dynamicPositionError) {
    return language === 'ru'
      ? message
      : `Could not determine the position of node ${dynamicPositionError[1]}.`;
  }

  const correctionPrefix = 'Модель не вернула корректный BPMN XML даже после автоматического исправления. Причина: ';
  if (message.startsWith(correctionPrefix) && language === 'en') {
    const reason=message.slice(correctionPrefix.length);
    return `The model returned invalid BPMN XML even after automatic correction. Reason: ${localizeKnownError(reason,'en')}`;
  }

  const invalidDiagramSql = '-- Не удалось разобрать BPMN-схему';
  if (message === invalidDiagramSql) {
    return language === 'ru' ? invalidDiagramSql : '-- Could not parse the BPMN diagram';
  }

  return message;
}
