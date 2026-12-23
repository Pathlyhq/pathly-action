/**
 * Thin Pathly /v1 HTTP helper for GitHub Actions.
 * Auth: Bearer sp_… — never log the token.
 */
declare const DEFAULT_API_URL = "https://api.pathlyhq.com";
/**
 * Version lue dans package.json à l'exécution : release-please ne touche que
 * package.json, et dist/ reste identique à src/ sur la PR de version.
 */
declare function readVersion(packageJson: URL): string;
declare const VERSION: string;
declare const DEFAULT_USER_AGENT: string;
type FetchLike = typeof globalThis.fetch;
declare class PathlyError extends Error {
    readonly status: number;
    readonly path: string;
    readonly details: unknown;
    constructor(init: {
        status: number;
        path: string;
        message: string;
        details?: unknown;
    });
    get unauthorized(): boolean;
    get forbidden(): boolean;
    get notFound(): boolean;
}
type PathlyClientOptions = {
    token: string;
    apiUrl?: string;
    fetch?: FetchLike;
    userAgent?: string;
    idempotencyKey?: () => string;
    /** Attente entre deux sondes. Remplaçable en test. */
    sleep?: (ms: number) => Promise<void>;
};
/** Statuts terminaux d'une exécution Pathly (`runs.status`). */
declare const TERMINAL_RUN_STATUSES: readonly ["ok", "fail", "error"];
type TerminalRunStatus = (typeof TERMINAL_RUN_STATUSES)[number];
declare const DEFAULT_RUN_TIMEOUT_SEC = 120;
declare const DEFAULT_POLL_INTERVAL_MS = 2000;
type JsonObject = Record<string, unknown>;
type RunRecord = JsonObject & {
    id?: string;
    status?: string;
    message?: string;
};
type RunWaitOptions = {
    timeoutSec?: number;
    pollIntervalMs?: number;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
};
/**
 * Délai dépassé avant un statut terminal. `runId` porte l'identifiant du run
 * s'il a été vu avant la fin du délai.
 */
declare class RunTimeoutError extends Error {
    readonly runId?: string;
    constructor(message: string, runId?: string);
}
declare function isTerminalRunStatus(status: string): status is TerminalRunStatus;
declare function parseTimeoutSec(raw: string | undefined, fallback?: number): number;
type ScenarioCreateBody = {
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
type WebhookCreateBody = {
    url: string;
    events: string[];
};
type SlaUpsertBody = {
    name?: string;
    monitorId?: string | null;
    objectivePct: number;
    windowDays: number;
    excludeMaintenance?: boolean;
    warnAtBudgetRatio?: number;
    enabled?: boolean;
};
/** Domaine de l'API Pathly : le jeton ne doit partir que vers ce domaine. */
declare const PATHLY_API_DOMAIN = "pathlyhq.com";
/** Échappement des données d'une commande de workflow (même règle que @actions/core). */
declare function escapeCommandData(value: string): string;
/**
 * Commande `::add-mask::` (équivalent de `core.setSecret`) : le runner remplace
 * ensuite la valeur par `***` dans tous les journaux du job. `null` si vide.
 */
declare function maskCommand(value: string | undefined): string | null;
/** true si l'hôte est `pathlyhq.com` ou l'un de ses sous-domaines. */
declare function isPathlyHost(hostname: string): boolean;
/**
 * Commande `::warning::` quand `api_url` envoie le jeton hors de `pathlyhq.com`.
 * `localhost` et `127.0.0.1` (serveur de test local) ne déclenchent rien.
 * Seul le nom d'hôte est écrit dans le journal, jamais l'URL complète.
 */
declare function apiUrlWarning(apiUrl: string): string | null;
declare class PathlyClient {
    private readonly token;
    private readonly baseUrl;
    private readonly doFetch;
    private readonly userAgent;
    private readonly makeKey;
    private readonly sleep;
    constructor(options: PathlyClientOptions);
    private request;
    /**
     * Verifies the token. GET /v1/usage — 403 means the token is valid but lacks org:read.
     */
    ping(): Promise<{
        ok: true;
        planId?: string;
    }>;
    listScenarios(query?: {
        limit?: number;
        cursor?: string;
    }): Promise<{
        items: JsonObject[];
        nextCursor?: string | null;
    }>;
    getScenario(scenarioId: string): Promise<JsonObject>;
    createScenario(body: ScenarioCreateBody): Promise<JsonObject>;
    /**
     * Ensure an HTTP scenario exists by name (list then create).
     */
    ensureScenario(body: ScenarioCreateBody): Promise<{
        scenario: JsonObject;
        created: boolean;
    }>;
    createWebhook(body: WebhookCreateBody): Promise<JsonObject>;
    upsertSla(body: SlaUpsertBody): Promise<JsonObject>;
    /**
     * Déclenche une exécution. Non idempotent : deux appels = deux runs.
     * Réponse : `{ ok, queued, jobId }`. Le `jobId` n'est pas l'id du run.
     */
    runScenario(scenarioId: string): Promise<JsonObject>;
    /**
     * Signale une mise en ligne : Pathly rejoue les scénarios actifs du site et
     * classe chacun (identique, changement voulu, régression). `site` : domaine,
     * identifiant d'Espace ou `*`. Un signal déjà en attente est réutilisé.
     */
    signalDeployed(site: string, source?: "ci" | "api"): Promise<JsonObject>;
    getRun(runId: string): Promise<RunRecord>;
    listRuns(query?: {
        scenarioId?: string;
        limit?: number;
        cursor?: string;
    }): Promise<{
        items: RunRecord[];
        nextCursor?: string | null;
    }>;
    /**
     * POST /run puis poll GET /v1/runs jusqu'à un statut terminal (`ok` / `fail` / `error`).
     * Rend le run quel que soit son statut final : l'appelant décide de l'échec.
     * Lève `RunTimeoutError` si le délai expire.
     */
    runAndWait(scenarioId: string, options?: RunWaitOptions): Promise<RunRecord>;
}
type Operation = "ping" | "create-scenario" | "ensure-scenario" | "list-scenarios" | "create-webhook" | "upsert-sla" | "assert-scenario" | "run-scenario" | "run-and-wait" | "deployed";
declare function parseOperation(raw: string): Operation;
declare function parseJsonInput(raw: string | undefined, label: string): JsonObject | undefined;

export { DEFAULT_API_URL, DEFAULT_POLL_INTERVAL_MS, DEFAULT_RUN_TIMEOUT_SEC, DEFAULT_USER_AGENT, type FetchLike, type JsonObject, type Operation, PATHLY_API_DOMAIN, PathlyClient, type PathlyClientOptions, PathlyError, type RunRecord, RunTimeoutError, type RunWaitOptions, type ScenarioCreateBody, type SlaUpsertBody, TERMINAL_RUN_STATUSES, type TerminalRunStatus, VERSION, type WebhookCreateBody, apiUrlWarning, escapeCommandData, isPathlyHost, isTerminalRunStatus, maskCommand, parseJsonInput, parseOperation, parseTimeoutSec, readVersion };
