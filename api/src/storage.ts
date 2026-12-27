import path from "path";
import dotenv from "dotenv";
import { BlobServiceClient, ContainerClient } from "@azure/storage-blob";
import { QueueServiceClient, QueueClient } from "@azure/storage-queue";
import type { Language } from "./languages";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING;
if (!connectionString) {
  throw new Error("Variabile AZURE_STORAGE_CONNECTION_STRING mancante nel file .env");
}

export const CONTAINER_NAME = process.env.AZURE_STORAGE_CONTAINER ?? "executions";
export const QUEUE_NAME = process.env.AZURE_STORAGE_QUEUE ?? "thinker-jobs";

export type RunStatus = "queued" | "running" | "succeeded" | "failed" | "timeout";

export interface RunResult {
  jobId: string;
  language: Language;
  status: RunStatus;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number | null;
  createdAt: string;
  finishedAt?: string;
}

export interface JobMessage {
  jobId: string;
  language: Language;
  blobPath: string;
  stdinBlobPath?: string;
}

const blobService = BlobServiceClient.fromConnectionString(connectionString);
const queueService = QueueServiceClient.fromConnectionString(connectionString);

export function getContainerClient(): ContainerClient {
  return blobService.getContainerClient(CONTAINER_NAME);
}

export function getQueueClient(): QueueClient {
  return queueService.getQueueClient(QUEUE_NAME);
}

export async function ensureStorageReady(): Promise<void> {
  await getContainerClient().createIfNotExists();
  await getQueueClient().createIfNotExists();
}

export async function uploadText(
  blobPath: string,
  content: string,
  contentType = "text/plain; charset=utf-8"
): Promise<void> {
  const blockBlob = getContainerClient().getBlockBlobClient(blobPath);
  await blockBlob.upload(content, Buffer.byteLength(content, "utf-8"), {
    blobHTTPHeaders: { blobContentType: contentType },
  });
}

export async function downloadText(blobPath: string): Promise<string | null> {
  const blockBlob = getContainerClient().getBlockBlobClient(blobPath);
  try {
    const buffer = await blockBlob.downloadToBuffer();
    return buffer.toString("utf-8");
  } catch (err: unknown) {
    const statusCode = (err as { statusCode?: number }).statusCode;
    if (statusCode === 404) {
      return null;
    }
    throw err;
  }
}

export async function deleteBlob(blobPath: string): Promise<void> {
  const blockBlob = getContainerClient().getBlockBlobClient(blobPath);
  await blockBlob.deleteIfExists();
}