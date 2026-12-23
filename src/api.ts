/**
 * Thin Pathly /v1 HTTP helper for GitHub Actions.
 * Auth: Bearer sp_… — never log the token.
 */

import { readFileSync } from "node:fs";

export const DEFAULT_API_URL = "https://api.pathlyhq.com";

/**
 * Version lue dans package.json à l'exécution : release-please ne touche que
 * package.json, et dist/ reste identique à src/ sur la PR de version.
 */
export function readVersion(packageJson: URL): string {
  try {
    const parsed = JSON.parse(readFileSync(packageJson, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" && parsed.version ? parsed.version : "unknown";
  } catch {
    return "unknown";
  }
}

// package.json est un cran au-dessus de src/ comme de dist/.
export const VERSION = readVersion(new URL("../package.json", import.meta.url));
export const DEFAULT_USER_AGENT = `pathly-github-action/${VERSION}`;

export type FetchLike = typeof globalThis.fetch;

export class PathlyError extends Error {
  readonly status: number;
  readonly path: string;
  readonly details: unknown;

  constructor(init: { status: number; path: string; message: string; details?: unknown }) {
    super(init.message);
    this.name = "PathlyError";
    this.status = init.status;
    this.path = init.path;
    this.details = init.details;
  }

  get unauthorized(): boolean {
    return this.status === 401;
  }

  get forbidden(): boolean {
    return this.status === 403;
  }

  get notFound(): boolean {
    return this.status === 404;
  }
}

export type PathlyClientOptions = {
  token: string;
  apiUrl?: string;
  fetch?: FetchLike;
  userAgent?: string;
  idempotencyKey?: () => string;
  /** Attente entre deux sondes. Remplaçable en test. */
  sleep?: (ms: number) => Promise<void>;
};

/** Statuts terminaux d'une exécution Pathly (`runs.status`). */
export const TERMINAL_RUN_STATUSES = ["ok", "fail", "error"] as const;
export type TerminalRunStatus = (typeof TERMINAL_RUN_STATUSES)[number];

export const DEFAULT_RUN_TIMEOUT_SEC = 120;
export const DEFAULT_POLL_INTERVAL_MS = 2_000;

export type JsonObject = Record<string, unknown>;

export type RunRecord = JsonObject & {
  id?: string;
  status?: string;
  message?: string;
};

export type RunWaitOptions = {
  timeoutSec?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

/**
 * Délai dépassé avant un statut terminal. `runId` porte l'identifiant du run
 * s'il a été vu avant la fin du délai.
 */
export class RunTimeoutError extends Error {
  readonly runId?: string;

  constructor(message: string, runId?: string) {
    super(message);
    this.name = "RunTimeoutError";
    this.runId = runId;
  }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function isTerminalRunStatus(status: string): status is TerminalRunStatus {
  return (TERMINAL_RUN_STATUSES as readonly string[]).includes(status);
}

export function parseTimeoutSec(raw: string | undefined, fallback = DEFAULT_RUN_TIMEOUT_SEC): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error("timeout_sec must be a positive number");
  }
  return Math.min(Math.floor(n), 3_600);
}

export type ScenarioCreateBody = {
  type?: "http";
  name: string;
  url: string;
  method?: string;
  expectedStatus?: number;
  intervalSec?: number;
  maxLatencyMs?: number;
  regions?: string[];
  tags?: string[];
  severity?: string;
  expectText?: string;
};

export type WebhookCreateBody = {
  url: string;
  events: string[];
};

export type SlaUpsertBody = {
  name?: string;
  monitorId?: string | null;
  objectivePct: number;
  windowDays: number;
  excludeMaintenance?: boolean;
  warnAtBudgetRatio?: number;
  enabled?: boolean;
};

/** Domaine de l'API Pathly : le jeton ne doit partir que vers ce domaine. */
export const PATHLY_API_DOMAIN = "pathlyhq.com";

/** Échappement des données d'une commande de workflow (même règle que @actions/core). */
export function escapeCommandData(value: string): string {
  return value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

/**
 * Commande `::add-mask::` (équivalent de `core.setSecret`) : le runner remplace
 * ensuite la valeur par `***` dans tous les journaux du job. `null` si vide.
 */
export function maskCommand(value: string | undefined): string | null {
  const v = (value ?? "").trim();
  if (!v) return null;
  return `::add-mask::${escapeCommandData(v)}\n`;
}

/** true si l'hôte est `pathlyhq.com` ou l'un de ses sous-domaines. */
export function isPathlyHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === PATHLY_API_DOMAIN || host.endsWith(`.${PATHLY_API_DOMAIN}`);
}

/**
 * Commande `::warning::` quand `api_url` envoie le jeton hors de `pathlyhq.com`.
 * `localhost` et `127.0.0.1` (serveur de test local) ne déclenchent rien.
 * Seul le nom d'hôte est écrit dans le journal, jamais l'URL complète.
 */
export function apiUrlWarning(apiUrl: string): string | null {
  let host: string;
  try {
    host = new URL(apiUrl.trim()).hostname.toLowerCase();
  } catch {
    return "::warning title=Pathly API URL::api_url is not a valid URL. The API token is only meant for https://api.pathlyhq.com.\n";
  }
  if (isPathlyHost(host) || host === "localhost" || host === "127.0.0.1") return null;
  return (
    `::warning title=Pathly API URL::api_url points to ${escapeCommandData(host)}, outside ${PATHLY_API_DOMAIN}. ` +
    "Your Pathly API token is sent to this host. Remove api_url to use https://api.pathlyhq.com.\n"
  );
}

function normalizeBaseUrl(apiUrl: string): string {
  const base = apiUrl.replace(/\/+$/, "");
  if (!/^https:\/\//.test(base) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(base)) {
    throw new Error("Pathly API URL must use https (localhost http allowed).");
  }
  return base;
}

function validateToken(token: string): string {
  const t = token.trim();
  if (!t) {
    throw new Error("Pathly API token is required (create one under Settings → API keys).");
  }
  if (!t.startsWith("sp_")) {
    throw new Error("A Pathly API token starts with sp_. Check it was not truncated.");
  }
  return t;
}

function defaultIdempotencyKey(): string {
  try {
    return `gha-${globalThis.crypto.randomUUID()}`;
  } catch {
    return `gha-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

function safeJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export class PathlyClient {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly doFetch: FetchLike;
  private readonly userAgent: string;
  private readonly makeKey: () => string;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: PathlyClientOptions) {
    this.token = validateToken(options.token);
    this.baseUrl = normalizeBaseUrl(options.apiUrl ?? DEFAULT_API_URL);
    this.doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    this.makeKey = options.idempotencyKey ?? defaultIdempotencyKey;
    this.sleep = options.sleep ?? defaultSleep;
  }

  private async request(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
    opts?: { idempotent?: boolean },
  ): Promise<unknown> {
    const url = this.baseUrl + path;
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.token}`,
      accept: "application/json",
      "user-agent": this.userAgent,
    };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET" && opts?.idempotent !== false) {
      headers["idempotency-key"] = this.makeKey();
    }

    const res = await this.doFetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const parsed = safeJson(text);
    if (!res.ok) {
      const errBody = (parsed ?? {}) as { error?: string; details?: unknown };
      throw new PathlyError({
        status: res.status,
        path,
        message: errBody.error || text.trim() || `HTTP ${res.status}`,
        details: errBody.details,
      });
    }
    return parsed === null ? {} : parsed;
  }

  /**
   * Verifies the token. GET /v1/usage — 403 means the token is valid but lacks org:read.
   */
  async ping(): Promise<{ ok: true; planId?: string }> {
    try {
      const data = (await this.request("GET", "/v1/usage")) as JsonObject;
      return { ok: true, planId: typeof data.planId === "string" ? data.planId : undefined };
    } catch (e) {
      if (e instanceof PathlyError && e.forbidden) {
        return { ok: true };
      }
      throw e;
    }
  }

  async listScenarios(query?: { limit?: number; cursor?: string }): Promise<{
    items: JsonObject[];
    nextCursor?: string | null;
  }> {
    const params = new URLSearchParams();
    if (query?.limit !== undefined) params.set("limit", String(query.limit));
    if (query?.cursor) params.set("cursor", query.cursor);
    const qs = params.toString();
    const data = (await this.request("GET", `/v1/scenarios${qs ? `?${qs}` : ""}`)) as {
      items?: JsonObject[];
      nextCursor?: string | null;
    };
    return { items: data.items ?? [], nextCursor: data.nextCursor ?? null };
  }

  async getScenario(scenarioId: string): Promise<JsonObject> {
    const id = scenarioId.trim();
    if (!id) throw new Error("scenario_id is required");
    return (await this.request("GET", `/v1/scenarios/${encodeURIComponent(id)}`)) as JsonObject;
  }

  async createScenario(body: ScenarioCreateBody): Promise<JsonObject> {
    const payload = {
      type: "http" as const,
      intervalSec: 300,
      ...body,
    };
    return (await this.request("POST", "/v1/scenarios", payload)) as JsonObject;
  }

  /**
   * Ensure an HTTP scenario exists by name (list then create).
   */
  async ensureScenario(body: ScenarioCreateBody): Promise<{ scenario: JsonObject; created: boolean }> {
    const { items } = await this.listScenarios({ limit: 200 });
    const existing = items.find((s) => s.name === body.name);
    if (existing) {
      return { scenario: existing, created: false };
    }
    const scenario = await this.createScenario(body);
    return { scenario, created: true };
  }

  async createWebhook(body: WebhookCreateBody): Promise<JsonObject> {
    return (await this.request("POST", "/v1/webhooks", body)) as JsonObject;
  }

  async upsertSla(body: SlaUpsertBody): Promise<JsonObject> {
    return (await this.request("PUT", "/v1/sla-targets", body)) as JsonObject;
  }

  /**
   * Déclenche une exécution. Non idempotent : deux appels = deux runs.
   * Réponse : `{ ok, queued, jobId }`. Le `jobId` n'est pas l'id du run.
   */
  async runScenario(scenarioId: string): Promise<JsonObject> {
    const id = scenarioId.trim();
    if (!id) throw new Error("scenario_id is required");
    return (await this.request(
      "POST",
      `/v1/scenarios/${encodeURIComponent(id)}/run`,
      undefined,
      { idempotent: false },
    )) as JsonObject;
  }

  /**
   * Signale une mise en ligne : Pathly rejoue les scénarios actifs du site et
   * classe chacun (identique, changement voulu, régression). `site` : domaine,
   * identifiant d'Espace ou `*`. Un signal déjà en attente est réutilisé.
   */
  async signalDeployed(site: string, source: "ci" | "api" = "ci"): Promise<JsonObject> {
    const s = site.trim();
    if (!s) throw new Error("site is required");
    return (await this.request(
      "POST",
      `/v1/sites/${encodeURIComponent(s)}/deployed`,
      { source },
      { idempotent: false },
    )) as JsonObject;
  }

  async getRun(runId: string): Promise<RunRecord> {
    const id = runId.trim();
    if (!id) throw new Error("run id is required");
    return (await this.request("GET", `/v1/runs/${encodeURIComponent(id)}`)) as RunRecord;
  }

  async listRuns(query?: { scenarioId?: string; limit?: number; cursor?: string }): Promise<{
    items: RunRecord[];
    nextCursor?: string | null;
  }> {
    const params = new URLSearchParams();
    if (query?.scenarioId) params.set("scenarioId", query.scenarioId);
    if (query?.limit !== undefined) params.set("limit", String(query.limit));
    if (query?.cursor) params.set("cursor", query.cursor);
    const qs = params.toString();
    const data = (await this.request("GET", `/v1/runs${qs ? `?${qs}` : ""}`)) as {
      items?: RunRecord[];
      nextCursor?: string | null;
    };
    return { items: data.items ?? [], nextCursor: data.nextCursor ?? null };
  }

  /**
   * POST /run puis poll GET /v1/runs jusqu'à un statut terminal (`ok` / `fail` / `error`).
   * Rend le run quel que soit son statut final : l'appelant décide de l'échec.
   * Lève `RunTimeoutError` si le délai expire.
   */
  async runAndWait(scenarioId: string, options: RunWaitOptions = {}): Promise<RunRecord> {
    const timeoutSec = options.timeoutSec ?? DEFAULT_RUN_TIMEOUT_SEC;
    if (!Number.isFinite(timeoutSec) || timeoutSec <= 0) {
      throw new Error("timeout_sec must be a positive number");
    }
    const pollMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const sleep = options.sleep ?? this.sleep;
    const now = options.now ?? Date.now;
    const deadline = now() + timeoutSec * 1000;

    const prior = await this.listRuns({ scenarioId, limit: 20 });
    const seen = new Set(
      prior.items.map((r) => (typeof r.id === "string" ? r.id : "")).filter(Boolean),
    );

    await this.runScenario(scenarioId);

    let lastError: unknown;
    let runId: string | undefined;
    while (now() < deadline) {
      try {
        const page = await this.listRuns({ scenarioId, limit: 20 });
        const fresh = page.items.find((r) => typeof r.id === "string" && r.id && !seen.has(r.id));
        if (fresh?.id) {
          runId = String(fresh.id);
          const run = await this.getRun(String(fresh.id));
          const status = typeof run.status === "string" ? run.status : "";
          if (isTerminalRunStatus(status)) return run;
        }
      } catch (e) {
        if (e instanceof PathlyError && e.notFound) {
          lastError = e;
        } else {
          throw e;
        }
      }
      if (now() >= deadline) break;
      await sleep(pollMs);
    }
    const hint = lastError instanceof Error ? ` (${lastError.message})` : "";
    throw new RunTimeoutError(
      `Pathly run for scenario ${scenarioId} did not finish within ${timeoutSec}s${hint}`,
      runId,
    );
  }
}

export type Operation =
  | "ping"
  | "create-scenario"
  | "ensure-scenario"
  | "list-scenarios"
  | "create-webhook"
  | "upsert-sla"
  | "assert-scenario"
  | "run-scenario"
  | "run-and-wait"
  | "deployed";

export function parseOperation(raw: string): Operation {
  const op = raw.trim().toLowerCase() as Operation;
  const allowed: Operation[] = [
    "ping",
    "create-scenario",
    "ensure-scenario",
    "list-scenarios",
    "create-webhook",
    "upsert-sla",
    "assert-scenario",
    "run-scenario",
    "run-and-wait",
    "deployed",
  ];
  if (!allowed.includes(op)) {
    throw new Error(`Unknown operation "${raw}". Allowed: ${allowed.join(", ")}`);
  }
  return op;
}

export function parseJsonInput(raw: string | undefined, label: string): JsonObject | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const parsed = safeJson(raw);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object`);
  }
  return parsed as JsonObject;
}
