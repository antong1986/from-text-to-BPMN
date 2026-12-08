import test from "node:test";
import assert from "node:assert/strict";
import { detectSourceLanguage, getInitialLanguage, getUiText, localizeKnownError, translateBpmnUi } from "../src/i18n.ts";

test("English is the default locale and both interface dictionaries are available", () => {
  assert.equal(getInitialLanguage(), "en");
  assert.equal(getUiText("en").brandName, "Artefactor");
  assert.equal(getUiText("ru").brandName, "Артефактор");
  assert.equal(getUiText("en").pageTitle, "Artefactor — Process Studio");
  assert.equal(getUiText("en").brandCaption, "Process Studio");
  assert.equal(getUiText("ru").pageTitle, "Артефактор — Студия процессов");
  assert.equal(getUiText("ru").brandCaption, "Студия процессов");
  assert.equal(getUiText("en").generateDiagram, "Generate diagram");
  assert.equal(getUiText("ru").generateDiagram, "Сгенерировать диаграмму");
  assert.equal(
    getUiText("en").largeDocumentNotice,
    "Large document — analysis and diagram generation may take 30–60 seconds.",
  );
  assert.equal(
    getUiText("ru").largeDocumentNotice,
    "Большой документ — анализ и построение схемы может занять 30–60 секунд.",
  );
  assert.equal(getUiText("en").chatEmptyFirstLine, "Questions and suggestions about");
  assert.equal(getUiText("en").chatEmptySecondLine, "the generated diagram will appear here");
  assert.equal(getUiText("en").payInRublesSbp, "Pay with SBP · 1000 ₽");
  assert.equal(getUiText("ru").payInRublesSbp, "Оплатить через СБП · 1 000 ₽");
  assert.equal(
    getUiText("ru").authRequiredMessage,
    "Войдите через Google, чтобы сгенерировать ТЗ или схему БД (доступно 3 бесплатные генерации)",
  );
  assert.match(getUiText("ru").premiumRequiredMessage, /все 3 бесплатных ИИ-действия/);
  assert.equal(getUiText("ru").clearCanvasConfirmMessage, "Диаграмма будет удалена без возврата");
  assert.equal(getUiText("ru").clearCanvasConfirmCancel, "Отмена");
  assert.equal(getUiText("ru").clearCanvasConfirmDelete, "Удалить");
  assert.equal(getUiText("en").collapseSidebar, "Collapse sidebar");
  assert.equal(getUiText("en").expandSidebar, "Show sidebar");
  assert.equal(getUiText("ru").collapseSidebar, "Свернуть панель");
  assert.equal(getUiText("ru").expandSidebar, "Показать панель");
  assert.equal(getUiText("en").cjmDownloadPng, "Download PNG (2x)");
  assert.equal(getUiText("ru").cjmDownloadPng, "Скачать PNG");
  assert.equal(getUiText("en").cjmDownloadSvg, "Download SVG");
  assert.equal(getUiText("ru").cjmDownloadSvg, "Скачать SVG");
});

test("validator conversation language follows the process description, not the interface locale", () => {
  assert.equal(detectSourceLanguage("The customer submits an order."), "en");
  assert.equal(detectSourceLanguage("Покупатель оформляет заказ."), "ru");
  assert.equal(
    getUiText(detectSourceLanguage("Покупатель оформляет заказ.")).questions[1].startsWith("Схема готова"),
    true,
  );
});

test("BPMN editor tooltips switch languages in both directions", () => {
  assert.equal(translateBpmnUi("Create task", "ru"), "Создать задачу");
  assert.equal(translateBpmnUi("Создать задачу", "en"), "Create task");
});

test("known server errors are localized for the selected interface", () => {
  assert.equal(
    localizeKnownError("Для генерации войдите через Google.", "en"),
    "Sign in with Google to generate a diagram.",
  );
  assert.equal(
    localizeKnownError("Gemini returned an empty response.", "ru"),
    "Gemini вернул пустой ответ.",
  );
  assert.match(
    localizeKnownError(
      "Модель не вернула корректный BPMN XML даже после автоматического исправления. Причина: В BPMN найдены русские подписи, хотя исходное описание написано на английском.",
      "en",
    ),
    /Russian BPMN labels were found/,
  );
});

