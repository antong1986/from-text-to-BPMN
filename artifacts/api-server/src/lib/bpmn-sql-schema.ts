import type { RefinementGraph } from "./bpmn-refinement";

export type BpmnSchemaLanguage = "en" | "ru";

export function generateBpmnSqlSchema(
  graph: RefinementGraph,
  language: BpmnSchemaLanguage = "en",
): string {
  const taskCount = graph.nodes.filter((node) =>
    node.type === "userTask" || node.type === "serviceTask",
  ).length;
  const flowCount = graph.edges.length;
  const labels = [
    ...graph.nodes.map((node) => node.name),
    ...graph.edges.map((edge) => edge.condition ?? ""),
  ];
  const notification = labels.some((label) => /уведомл|notification|notify/i.test(label));
  const errorBranch = graph.nodes.some((node) =>
    node.type === "end" && /ошибк|отклон|отказ|error|reject|declin|fail/i.test(node.name),
  );
  const header = language === "ru"
    ? `-- DDL сформирован по текущей BPMN-диаграмме\n-- Задач: ${taskCount} | Потоков: ${flowCount}`
    : `-- DDL generated from the current BPMN diagram\n-- Tasks: ${taskCount} | Flows: ${flowCount}`;
  const blocks = [`${header}

CREATE TABLE IF NOT EXISTS process_instance (
  id BIGSERIAL PRIMARY KEY,
  process_key VARCHAR(64) NOT NULL,
  business_key VARCHAR(128),
  status VARCHAR(16) NOT NULL DEFAULT 'RUNNING',
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  CONSTRAINT process_status_check CHECK (status IN ('RUNNING','COMPLETED','FAILED','REJECTED'))
);

CREATE TABLE IF NOT EXISTS task_instance (
  id BIGSERIAL PRIMARY KEY,
  process_id BIGINT NOT NULL REFERENCES process_instance(id) ON DELETE CASCADE,
  task_key VARCHAR(64) NOT NULL,
  task_name VARCHAR(255) NOT NULL,
  assignee VARCHAR(128),
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);`];

  if (notification) {
    blocks.push(`CREATE TABLE IF NOT EXISTS client_notification (
  id BIGSERIAL PRIMARY KEY,
  process_id BIGINT NOT NULL REFERENCES process_instance(id) ON DELETE CASCADE,
  channel VARCHAR(32) NOT NULL DEFAULT 'EMAIL',
  recipient VARCHAR(255) NOT NULL,
  subject VARCHAR(255), body TEXT,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);`);
  }
  if (errorBranch) {
    blocks.push(`CREATE TABLE IF NOT EXISTS process_error (
  id BIGSERIAL PRIMARY KEY,
  process_id BIGINT NOT NULL REFERENCES process_instance(id) ON DELETE CASCADE,
  reason VARCHAR(255), occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);`);
  }
  return `${blocks.join("\n\n")}\n`;
}
