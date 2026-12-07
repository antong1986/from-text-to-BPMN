import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeUserFlowMermaid } from "../src/utils/userFlowMermaid.ts";

const paymentFlow = `flowchart TD
  subgraph client["Клиент"]
    start(["Открыть форму оплаты"]) --> input["Ввести сумму и реквизиты"]
    input --> check_balance{"Средств достаточно?"}
    check_balance -->|Да| check_time{"Время операционное?"}
    check_balance -->|Нет| err_funds(["Показать ошибку: недостаточно средств"])
    check_time -->|Да| success(["Подтвердить и провести платеж"])
    check_time -->|Нет| draft(["Сохранить черновик платежа"])
  end`;

test("preserves the supported top-down payment flow with labeled decision branches", () => {
  assert.equal(sanitizeUserFlowMermaid(paymentFlow), paymentFlow);
});

test("normalizes quoted labels, Cyrillic subgraphs, Markdown fences and extra semicolons", () => {
  const messy = `\`\`\`mermaid
graph LR;
subgraph Клиент;
  start(["Открыть форму "оплаты""]) --> input[[Ввести сумму и реквизиты]];
  input --> check_balance{{Средств достаточно?}};
  check_balance --> |Да| success(Подтвердить платеж);
  check_balance --> |Нет| failed[Показать ошибку: недостаточно средств];
end;
\`\`\``;
  assert.equal(sanitizeUserFlowMermaid(messy), `flowchart TD
subgraph role_1["Клиент"]
  start(["Открыть форму 'оплаты'"]) --> input[["Ввести сумму и реквизиты"]]
  input --> check_balance{{"Средств достаточно?"}}
  check_balance -->|Да| success("Подтвердить платеж")
  check_balance -->|Нет| failed["Показать ошибку: недостаточно средств"]
end`);
});
