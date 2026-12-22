export interface SourceConnectorConfig {
  baseUrl: string;
  token?: string;
  timeoutMs?: number;
}

export interface WorkerConfig {
  port: number;
  kafkaBrokers: string[];
  consumerGroup: string;
  kafkaFromBeginning: boolean;
  contentInternalUrl: string;
  contentServiceToken: string;
  contentTimeoutMs: number;
  contentImportTimeoutMs: number;
  sourceConnectors: Record<string, SourceConnectorConfig>;
  sourceTimeoutMs: number;
  processorVersion: string;
  audioEnabled: boolean;
  retryDelaysMs: number[];
}

export interface ProcessorConfig {
  processorVersion: string;
  audioEnabled: boolean;
  retryDelaysMs: number[];
}

function parsePositiveInteger(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  return !["false", "0", "no", "off"].includes(value.trim().toLowerCase());
}

export function parseRetryDelays(value: string | undefined): number[] {
  const raw = value === undefined || value.trim() === "" ? "2000,4000,8000" : value;
  const delays = raw.split(",").map((entry) => Number(entry.trim()));
  if (
    delays.length === 0
    || delays.some((delay) => !Number.isSafeInteger(delay) || delay < 0)
  ) {
    throw new Error("RETRY_DELAYS_MS must be a comma-separated list of non-negative integers");
  }
  return delays;
}

function parseSourceConnectors(value: string | undefined): Record<string, SourceConnectorConfig> {
  if (value === undefined || value.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error("SOURCE_CONNECTORS must be valid JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("SOURCE_CONNECTORS must be a JSON object keyed by sourceId");
  }
  const result: Record<string, SourceConnectorConfig> = {};
  for (const [sourceId, rawConfig] of Object.entries(parsed as Record<string, unknown>)) {
    if (
      !/^[a-zA-Z0-9._-]{1,100}$/.test(sourceId)
      || rawConfig === null
      || typeof rawConfig !== "object"
      || Array.isArray(rawConfig)
    ) {
      throw new Error(`Invalid source connector configuration for ${sourceId}`);
    }
    const config = rawConfig as Record<string, unknown>;
    if (typeof config.baseUrl !== "string") {
      throw new Error(`Source connector ${sourceId} requires baseUrl`);
    }
    let url: URL;
    try {
      url = new URL(config.baseUrl);
    } catch {
      throw new Error(`Source connector ${sourceId} has an invalid baseUrl`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error(`Source connector ${sourceId} must use http or https`);
    }
    if (config.token !== undefined && typeof config.token !== "string") {
      throw new Error(`Source connector ${sourceId} has an invalid token`);
    }
    if (
      config.timeoutMs !== undefined
      && (!Number.isSafeInteger(config.timeoutMs) || (config.timeoutMs as number) <= 0)
    ) {
      throw new Error(`Source connector ${sourceId} has an invalid timeoutMs`);
    }
    result[sourceId] = {
      baseUrl: url.toString().replace(/\/$/, ""),
      ...(typeof config.token === "string" && config.token.length > 0
        ? { token: config.token }
        : {}),
      ...(config.timeoutMs !== undefined
        ? { timeoutMs: config.timeoutMs as number }
        : {}),
    };
  }
  return result;
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const contentServiceToken = (
    env.CONTENT_SERVICE_TOKEN ?? env.WORKER_SERVICE_TOKEN ?? ""
  ).trim();
  if (!contentServiceToken) {
    throw new Error("CONTENT_SERVICE_TOKEN or WORKER_SERVICE_TOKEN must be configured");
  }
  const brokers = (env.KAFKA_BROKERS ?? "kafka:9092")
    .split(",")
    .map((broker) => broker.trim())
    .filter(Boolean);
  if (brokers.length === 0) {
    throw new Error("At least one KAFKA_BROKERS entry is required");
  }
  return {
    port: parsePositiveInteger(env.PORT, 3000, "PORT"),
    kafkaBrokers: brokers,
    consumerGroup: env.KAFKA_CONSUMER_GROUP?.trim() || "traitement",
    kafkaFromBeginning: parseBoolean(env.KAFKA_FROM_BEGINNING, true),
    contentInternalUrl: (env.CONTENT_INTERNAL_URL ?? "http://contenu:3000").replace(/\/$/, ""),
    contentServiceToken,
    contentTimeoutMs: parsePositiveInteger(env.CONTENT_TIMEOUT_MS, 3000, "CONTENT_TIMEOUT_MS"),
    contentImportTimeoutMs: parsePositiveInteger(
      env.CONTENT_IMPORT_TIMEOUT_MS,
      10000,
      "CONTENT_IMPORT_TIMEOUT_MS",
    ),
    sourceConnectors: parseSourceConnectors(env.SOURCE_CONNECTORS?.trim() ||
      (env.ATELIER_SOURCE_URL ? JSON.stringify({ atelier: { baseUrl: env.ATELIER_SOURCE_URL } }) : undefined)),
    sourceTimeoutMs: parsePositiveInteger(
      env.SOURCE_CONNECTOR_TIMEOUT_MS,
      10000,
      "SOURCE_CONNECTOR_TIMEOUT_MS",
    ),
    processorVersion: env.PROCESSOR_VERSION?.trim() || "1.1.0",
    // Le conteneur embarque eSpeak NG. Hors Docker, activer après installation.
    audioEnabled: /^(true|1|yes|on)$/i.test(env.AUDIO_ENABLED?.trim() ?? ""),
    retryDelaysMs: parseRetryDelays(env.RETRY_DELAYS_MS),
  };
}

export function processorConfig(config: WorkerConfig): ProcessorConfig {
  return {
    processorVersion: config.processorVersion,
    audioEnabled: config.audioEnabled,
    retryDelaysMs: config.retryDelaysMs,
  };
}
