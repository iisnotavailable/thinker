import path from "path";
import dotenv from "dotenv";
import { CosmosClient, Container } from "@azure/cosmos";
import type { Language } from "./languages";
import { deleteBlob } from "./storage";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const endpoint = process.env.COSMOS_ENDPOINT;
const key = process.env.COSMOS_KEY;

if (!endpoint || !key) {
  throw new Error("Variabili COSMOS_ENDPOINT o COSMOS_KEY mancanti nel file .env");
}

export const COSMOS_DATABASE = process.env.COSMOS_DATABASE ?? "thinker";
export const COSMOS_SNIPPETS_CONTAINER =
  process.env.COSMOS_SNIPPETS_CONTAINER ?? "snippets";

export interface SnippetRecord {
  id: string; // partition key (/id) — consente lettura pubblica O(1)
  ownerUserId: string; // pronto per Entra ID su Azure
  title?: string;
  language: Language;
  createdAt: string;
  sourceBlobPath: string;
  stdinBlobPath?: string;
  resultBlobPath?: string;
}

const client = new CosmosClient({ endpoint, key });
let snippetsContainer: Container | null = null;

function getContainer(): Container {
  if (!snippetsContainer) {
    throw new Error(
      "Container snippets non inizializzato: chiama ensureSnippetsReady() all'avvio."
    );
  }
  return snippetsContainer;
}

function isNotFoundError(err: unknown): boolean {
  const e = err as { code?: number; statusCode?: number };
  return e.code === 404 || e.statusCode === 404;
}

export async function ensureSnippetsReady(): Promise<void> {
  const { database } = await client.databases.createIfNotExists({
    id: COSMOS_DATABASE,
  });
  const { container } = await database.containers.createIfNotExists({
    id: COSMOS_SNIPPETS_CONTAINER,
    partitionKey: { paths: ["/id"] },
  });
  snippetsContainer = container;
}

export async function saveSnippet(record: SnippetRecord): Promise<void> {
  await getContainer().items.upsert(record);
}

export async function getSnippet(id: string): Promise<SnippetRecord | null> {
  try {
    const { resource } = await getContainer()
      .item(id, id)
      .read<SnippetRecord>();
    return resource ?? null;
  } catch (err: unknown) {
    if (isNotFoundError(err)) {
      return null;
    }
    throw err;
  }
}

export async function deleteSnippetRecord(id: string): Promise<void> {
  const existing = await getSnippet(id);
  if (!existing) return;

  try {
    await getContainer().item(id, id).delete();
  } catch (err: unknown) {
    if (!isNotFoundError(err)) {
      throw err;
    }
  }

  await Promise.all([
    deleteBlob(existing.sourceBlobPath),
    existing.stdinBlobPath ? deleteBlob(existing.stdinBlobPath) : Promise.resolve(),
    existing.resultBlobPath ? deleteBlob(existing.resultBlobPath) : Promise.resolve(),
  ]);
}