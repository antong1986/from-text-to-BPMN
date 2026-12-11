import type { Express, RequestHandler } from "express";

const pingHandler: RequestHandler = (_req, res) => {
  res.status(200).json({ status: "ok" });
};

export function registerPingRoutes(app: Express): void {
  app.get("/ping", pingHandler);
  app.head("/ping", pingHandler);
  app.get("/health", pingHandler);
  app.head("/health", pingHandler);
}
