import { Router, type IRouter } from "express";
import { checkBPMNLimits, consumeBPMNGeneration, sendPaymentRequired } from "../middlewares/bpmn-limits";
import {
  buildBpmnCorrectionPrompt,
  buildBpmnSourceLanguageInstruction,
  cleanAssistantXml,
  correctStraightMainAxisWaypoints,
  detectBpmnSourceLanguage,
  ensureBpmnElementLabels,
  buildBpmnDiagramFromStructure,
  normalizeBpmnLaneAndPoolBounds,
  positionBpmnEdgeLabels,
  stripBpmnDiagramSection,
  validateBpmnXml,
} from "../lib/bpmn-xml";
import { fetchWithRetry, isTimeoutError } from "../lib/fetch-with-retry";

const router: IRouter = Router();
const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
const OPENROUTER_MODEL = "google/gemini-3.8-flash";
const MAX_PROMPT_LENGTH = 100_000;
const OPENROUTER_ATTEMPT_TIMEOUT_MS = 120_000;
const OPENROUTER_TOTAL_TIMEOUT_MS = 120_000;

const BPMN_XML_SYSTEM_PROMPT = `Ты — эксперт по BPMN 2.0 и компилятор описаний процессов в BPMN XML для bpmn-js.
Верни только сырой, полный, корректный XML логической структуры: первый непустой символ должен начинать тег <bpmn:definitions, а документ должен завершаться </bpmn:definitions>. Не добавляй XML-декларацию, markdown, тройные кавычки, пояснения или текст до/после XML.
Выводи только BPMN Model XML: один bpmn:process, collaboration/participant при необходимости, laneSet/lanes, события, задачи, шлюзы и sequenceFlow. Не создавай BPMNDiagram, BPMNPlane, BPMNShape, BPMNEdge, dc:Bounds или di:waypoint — сервер автоматически построит всю графическую раскладку из логической структуры.
Используй BPMN namespace http://www.omg.org/spec/BPMN/20100524/MODEL. Создай начальное и конечные события, задачи и шлюзы по смыслу описания, уникальные id и все необходимые sequenceFlow. Каждая ссылка sourceRef/targetRef должна вести на существующий элемент процесса.
ПУЛЫ И ДОРОЖКИ — ОБЯЗАТЕЛЬНО: проанализируй весь документ, включая заголовки, шаги, скобки, пояснения и примеры. Если в нём явно упомянуты два или более разных действующих лица, команд, систем или компонентов, создай collaboration с participant и отдельной lane для каждого уникального фактического участника. Не пропускай роль только потому, что она указана в скобках или не оформлена отдельным разделом. Синонимы одной роли своди к одной lane; не создавай дорожки для простых упоминаний, не являющихся участниками процесса. Размещай каждый flowNode в дорожке фактического исполнителя ровно один раз через flowNodeRef. Не своди разные роли в один плоский процесс, даже если документ длинный. Используй точные названия ролей для lane. Имя participant должно быть коротким (не более 30 символов): например, «Процесс в ДБО» или «Наш банк». Не дублируй подробное название процесса в заголовке participant — оно не должно разрастаться на несколько дорожек.
ОГРАНИЧЕНИЕ РАЗМЕРА — ОБЯЗАТЕЛЬНО: независимо от длины документа итоговая схема должна содержать строго 8–15 ключевых бизнес-задач (bpmn:userTask или bpmn:serviceTask) и не более 5 шлюзов. Объединяй смежные мелкие действия одной роли в один бизнес-шаг, например «Провести диагностику и оформить дефектную ведомость» вместо пяти отдельных блоков. Не превращай технические детали, поля, примеры кода и граничные условия в отдельные задачи; отражай их в подписи укрупнённого шага или в условии главной развилки. Сохраняй существенные роли, решения и последовательность.
ПОДПИСИ — ОБЯЗАТЕЛЬНО: у каждого события, задачи и подпроцесса должен быть непустой осмысленный атрибут name. Называй действия глаголом. У расходящегося шлюза (split) указывай короткий вопрос на языке исходного описания. У сходящегося шлюза (merge/join: два или более входящих потока и не более одного исходящего) не задавай name и не добавляй авто-подписи «Условие N»/«Decision N» — оставь name пустым, без BPMNLabel. Не полагайся на BPMNLabel для остальных подписей и не оставляй текст только в id: видимые имена должны присутствовать в bpmn-js и экспортированном SVG.
ЯЗЫКОВАЯ ЛОКАЛИЗАЦИЯ — ОБЯЗАТЕЛЬНО: определи язык исходного описания процесса и на нём пиши все текстовые подписи модели: имена задач и шлюзов, названия событий, дорожек и подписи условий sequenceFlow. Для русского описания используй русский, для английского — английский. Не переводи и не меняй BPMN-теги, атрибуты, namespace, id или структуру XML.

КЛАССИФИКАЦИЯ ЗАДАЧ — ОБЯЗАТЕЛЬНО для каждой задачи выбери конкретный тип по исполнителю и действию:
- bpmn:userTask — работу выполняет человек: физическая обработка товара, ручная проверка, принятие решения, согласование, подготовка документов сотрудником.
- bpmn:serviceTask — работу выполняет система автоматически: API/интеграция, вычисление, изменение данных, автоматическая отправка уведомления, генерация документа или запуск фоновой службы.
- Если описание допускает оба толкования, определи исполнителя по контексту процесса и формулировке действия; не используй тип по умолчанию.
- Запрещены generic bpmn:Task и любые другие типы задач, кроме bpmn:UserTask и bpmn:ServiceTask. Не пропускай классификацию ни для одной задачи.

BPMN СТРУКТУРНАЯ ВАЛИДАЦИЯ — ОБЯЗАТЕЛЬНО проверь граф до вывода XML:
1. СЛИЯНИЕ АЛЬТЕРНАТИВ: если два или более альтернативных пути сходятся перед одной задачей, направляй все входящие sequenceFlow прямо в задачу. Не добавляй gateway только ради слияния. Используй gateway лишь там, где он нужен для реальной развилки или BPMN-синхронизации.
2. AND BALANCE параллельных потоков. Для каждого расходящегося Parallel Gateway создай один соответствующий сходящийся Parallel Gateway. Каждая ветка, запущенная этим split-шлюзом, обязана прийти в этот join-шлюз; запрещено обходить его, завершать ветку раньше него, направлять ветку в XOR Merge или смешивать с альтернативными потоками. После синхронизации продолжай процесс одной исходящей веткой. Проверь соответствие входящих веток и шлюза-соединения.
3. Защита от тупиков и циклов. У каждой Task и каждого Gateway должен быть минимум один входящий и один исходящий sequenceFlow. Исключения относятся только к Start Event (нет входящих потоков) и End Event (нет исходящих потоков). Каждый узел должен быть достижим от Start Event и иметь путь к End Event. Не создавай изолированные бесконечные циклы: у каждого цикла должен быть явный выход, ведущий к конечному событию.
4. Проверка токенов. Проследи путь от Start Event до End Event по правилам BPMN: XOR выбирает ровно одну ветку, Parallel split активирует все ветки, Parallel join ждёт их все. Не допускай веток, которые зависают, повторно синхронизируют один токен или приводят к тупику.

Проверь все ссылки sourceRef/targetRef, уникальность id, распределение flowNodeRef по дорожкам и достижимость узлов. Сохраняй смысл исходного описания и не добавляй бизнес-действия, которых в нём нет.`;

function extractAssistantXml(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const choices = (payload as {
    choices?: Array<{ message?: { content?: unknown } }>;
  }).choices;
  const content = choices?.[0]?.message?.content;
  if (typeof content !== "string") return null;
  return cleanAssistantXml(content);
}

router.post("/bpmn/generate", checkBPMNLimits, async (req, res): Promise<void> => {
  const textPrompt =
    req.body && typeof req.body.textPrompt === "string"
      ? req.body.textPrompt.trim()
      : "";
  if (!textPrompt || textPrompt.length > MAX_PROMPT_LENGTH) {
    res.status(400).json({
      error: `textPrompt must contain between 1 and ${MAX_PROMPT_LENGTH} characters.`,
    });
    return;
  }
  const sourceLanguage = detectBpmnSourceLanguage(textPrompt);
  const localizedSystemPrompt = `${BPMN_XML_SYSTEM_PROMPT}\n\n${buildBpmnSourceLanguageInstruction(sourceLanguage)}`;

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    res.status(503).json({ error: "OPENROUTER_API_KEY не настроен в Secrets проекта." });
    return;
  }

  if (!(await consumeBPMNGeneration(req))) {
    sendPaymentRequired(res, req.bpmnLimitMode);
    return;
  }

  const model = OPENROUTER_MODEL;
  const requestModel = (
    messages: Array<{ role: "system" | "user"; content: string }>,
    phase: "initial" | "self-correction",
  ) => fetchWithRetry(`${OPENROUTER_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(process.env.APP_URL ? { "HTTP-Referer": process.env.APP_URL } : {}),
      "X-Title": "Artefactor",
    },
    body: JSON.stringify({
      model,
      max_tokens: 6_000,
      temperature: 0.1,
      messages,
    }),
  }, {
    totalTimeoutMs: OPENROUTER_TOTAL_TIMEOUT_MS,
    attemptTimeoutMs: OPENROUTER_ATTEMPT_TIMEOUT_MS,
    initialRetryDelayMs: 5_000,
    maxRetryDelayMs: 30_000,
    onRetry: (attempt, status) => req.log.warn(
      { model, phase, attempt, status },
      "Retrying a transient OpenRouter failure",
    ),
  });

  const getValidatedXml = async (
    response: Response,
    phase: "initial" | "self-correction",
  ) => {
    try {
      const payload: unknown = await response.json();
      const extractedXml = extractAssistantXml(payload) ?? "";
      const logicalXml = stripBpmnDiagramSection(extractedXml);
      if (logicalXml.truncated) {
        req.log.warn(
          { model, phase },
          "OpenRouter response was truncated inside BPMNDiagram; rebuilding diagram from process structure",
        );
      }
      const labeledXml = await ensureBpmnElementLabels(logicalXml.xml, sourceLanguage);
      const laidOutXml = await buildBpmnDiagramFromStructure(labeledXml);
      const laneSizedXml = await normalizeBpmnLaneAndPoolBounds(laidOutXml);
      const relabeledLaneXml = await ensureBpmnElementLabels(laneSizedXml, sourceLanguage);
      const correctedXml = await correctStraightMainAxisWaypoints(relabeledLaneXml);
      const xml = await positionBpmnEdgeLabels(correctedXml);
      const validation = await validateBpmnXml(xml, sourceLanguage);
      for (const warning of validation.warnings ?? []) {
        req.log.warn({ model, phase, geometryWarning: warning }, "BPMN XML validation warning");
      }
      return {
        xml,
        validation,
        timedOut: false,
        timeoutError: "",
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (isTimeoutError(error)) {
        return {
          xml: "",
          validation: { valid: false, reason: null },
          timedOut: true,
          timeoutError: detail,
        };
      }
      return {
        xml: "",
        validation: {
          valid: false,
          reason: `Ответ OpenRouter не удалось разобрать как JSON: ${detail.slice(0, 300)}`,
        },
        timedOut: false,
        timeoutError: "",
      };
    }
  };

  const sendTimeoutError = (
    phase: "initial" | "self-correction",
    detail: string,
  ): void => {
    req.log.warn(
      { model, phase, timeoutMs: OPENROUTER_ATTEMPT_TIMEOUT_MS, error: detail },
      "OpenRouter request timed out",
    );
    res.status(504).json({
      error: "Модель не успела вернуть полный ответ. Повторите запрос или сократите описание процесса.",
    });
  };

  const logValidationFailure = (attempt: 1 | 2, reason: string) => {
    req.log.warn({
      event: "bpmn_xml_validation_failed",
      model,
      attempt,
      reason,
    }, "BPMN XML validation failed");
  };

  const sendProviderError = (response: Response): void => {
    req.log.warn({ model, status: response.status }, "OpenRouter returned an error after retry attempts");
    res.status(response.status === 429 ? 503 : 502).json({
      error: response.status === 429
        ? "OpenRouter продолжает ограничивать запросы после повторных попыток. Проверьте квоту модели и повторите запрос позже."
        : "OpenRouter не смог построить диаграмму. Проверьте настройки модели и API-ключ.",
    });
  };

  let response: Response;
  try {
    response = await requestModel([
      { role: "system", content: localizedSystemPrompt },
      { role: "user", content: textPrompt },
    ], "initial");
  } catch (error) {
    if (isTimeoutError(error)) {
      sendTimeoutError(
        "initial",
        error instanceof Error ? error.message : String(error),
      );
      return;
    }
    req.log.warn(
      {
        model,
        error: error instanceof Error ? error.message : "network request failed",
      },
      "OpenRouter request failed after retry attempts",
    );
    res.status(503).json({
      error: "OpenRouter не ответил после повторных попыток. Проверьте доступность модели и повторите запрос позже.",
    });
    return;
  }

  if (!response.ok) {
    sendProviderError(response);
    return;
  }

  let result = await getValidatedXml(response, "initial");
  if (result.timedOut) {
    sendTimeoutError("initial", result.timeoutError);
    return;
  }
  if (!result.validation.valid) {
    const firstError = result.validation.reason ?? "Неизвестная ошибка BPMN XML.";
    logValidationFailure(1, firstError);

    const correctionPrompt = buildBpmnCorrectionPrompt(textPrompt, result.xml, firstError);
    try {
      response = await requestModel([
        { role: "system", content: localizedSystemPrompt },
        { role: "user", content: correctionPrompt },
      ], "self-correction");
    } catch (error) {
      if (isTimeoutError(error)) {
        sendTimeoutError(
          "self-correction",
          error instanceof Error ? error.message : String(error),
        );
        return;
      }
      req.log.warn(
        {
          model,
          error: error instanceof Error ? error.message : "network request failed",
        },
        "OpenRouter self-correction request failed after retry attempts",
      );
      res.status(503).json({
        error: "OpenRouter не ответил на автоматическую попытку исправления. Повторите запрос позже.",
      });
      return;
    }

    if (!response.ok) {
      sendProviderError(response);
      return;
    }

    result = await getValidatedXml(response, "self-correction");
    if (result.timedOut) {
      sendTimeoutError("self-correction", result.timeoutError);
      return;
    }
    if (!result.validation.valid) {
      const secondError = result.validation.reason ?? "Неизвестная ошибка BPMN XML.";
      logValidationFailure(2, secondError);
      res.status(502).json({
        error: `Модель не вернула корректный BPMN XML даже после автоматического исправления. Причина: ${secondError}`,
      });
      return;
    }
  }

  res.type("application/xml").send(result.xml);
});

export default router;
