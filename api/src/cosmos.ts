import path from "path";
import dotenv from "dotenv";
import { CosmosClient, Container } from "@azure/cosmos";
import type { Language } from "./languages";
import type { RunStatus } from "./storage";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const endpoint = process.env.COSMOS_ENDPOINT;
const key = process.env.COSMOS_KEY;

if (!endpoint || !key) {
  throw new Error("Variabili COSMOS_ENDPOINT o COSMOS_KEY mancanti nel file .env");
}

export const COSMOS_DATABASE = process.env.COSMOS_DATABASE ?? "thinker";
export const COSMOS_CONTAINER = process.env.COSMOS_CONTAINER ?? "runs";
export const LOCAL_USER_ID = "local-dev"; // Fase 4: arrivera' dal login reale

export interface RunRecord {
  id: string; // uguale a jobId
  userId: string; // partition key (/userId)
  title?: string;
  language: Language;
  status: RunStatus;
  exitCode: number | null;
  durationMs: number | null;
  createdAt: string;
  finishedAt?: string;
  sourceBlobPath: string;
  resultBlobPath: string;
  stdinBlobPath?: string;
  stdoutPreview: string;
  stderrPreview: string;
}

const client = new CosmosClient({ endpoint, key });
let runsContainer: Container | null = null;

function getContainer(): Container {
  if (!runsContainer) {
    throw new Error("Cosmos DB non inizializzato: chiama ensureCosmosReady() all'avvio.");
  }
  return runsContainer;
}

function isNotFoundError(err: unknown): boolean {
  const cosmosErr = err as { code?: number; statusCode?: number };
  return cosmosErr.code === 404 || cosmosErr.statusCode === 404;
}

export function truncatePreview(text: string, maxLen = 240): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen)}…`;
}

export async function ensureCosmosReady(): Promise<void> {
  const { database } = await client.databases.createIfNotExists({
    id: COSMOS_DATABASE,
  });
  const { container } = await database.containers.createIfNotExists({
    id: COSMOS_CONTAINER,
    partitionKey: { paths: ["/userId"] },
  });
  runsContainer = container;
}

export async function upsertRun(record: RunRecord): Promise<void> {
  await getContainer().items.upsert(record);
}

export async function getRunRecord(
  jobId: string,
  userId = LOCAL_USER_ID
): Promise<RunRecord | null> {
  try {
    const { resource } = await getContainer().item(jobId, userId).read<RunRecord>();
    return resource ?? null;
  } catch (err) {
    if (isNotFoundError(err)) {
      return null;
    }
    throw err;
  }
}

export async function deleteRunRecord(
  jobId: string,
  userId = LOCAL_USER_ID
): Promise<void> {
  try {
    await getContainer().item(jobId, userId).delete();
  } catch (err) {
    if (isNotFoundError(err)) {
      return;
    }
    throw err;
  }
}

export async function listRunsByUser(
  userId = LOCAL_USER_ID,
  limit = 20
): Promise<RunRecord[]> {
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 50);
  const { resources } = await getContainer()
    .items.query<RunRecord>({
      query:
        "SELECT * FROM c WHERE c.userId = @userId ORDER BY c.createdAt DESC OFFSET 0 LIMIT @limit",
      parameters: [
        { name: "@userId", value: userId },
        { name: "@limit", value: safeLimit },
      ],
    })
    .fetchAll();
  return resources;
}