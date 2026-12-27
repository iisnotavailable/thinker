import { execFile, spawn } from "child_process";
import { isLanguage, Language, LANGUAGES } from "./languages";
import {
  downloadText,
  ensureStorageReady,
  getQueueClient,
  JobMessage,
  QUEUE_NAME,
  RunResult,
  uploadText,
} from "./storage";
import {
  ensureCosmosReady,
  getRunRecord,
  LOCAL_USER_ID,
  truncatePreview,
  upsertRun,
} from "./cosmos";

const MAX_OUTPUT_BYTES = 1024 * 1024;

interface ExecOutcome {
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeJobMessage(raw: string): JobMessage {
  try {
    const decoded = Buffer.from(raw, "base64").toString("utf-8");
    return JSON.parse(decoded) as JobMessage;
  } catch {
    return JSON.parse(raw) as JobMessage;
  }
}

function runInDocker(
  jobId: string,
  language: Language,
  code: string,
  stdin: string
): Promise<ExecOutcome> {
  const cfg = LANGUAGES[language];
  const containerName = `thinker-run-${jobId}`;
  const codeB64 = Buffer.from(code, "utf-8").toString("base64");
  const tmpfsOpts = cfg.execTmpfs
    ? `/tmp:rw,exec,nosuid,nodev,size=${cfg.tmpfsSize}`
    : `/tmp:rw,nosuid,nodev,size=${cfg.tmpfsSize}`;

  const args = [
    "run",
    "--rm",
    "--name",
    containerName,
    "--network",
    "none",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--memory",
    cfg.memory,
    "--cpus",
    cfg.cpus,
    "--pids-limit",
    String(cfg.pidsLimit),
    "--read-only",
    "--tmpfs",
    tmpfsOpts,
    "-e",
    `CODE_B64=${codeB64}`,
  ];

  if (stdin) {
    const stdinB64 = Buffer.from(stdin, "utf-8").toString("base64");
    args.push("-e", `STDIN_B64=${stdinB64}`);
  }

  if (cfg.extraEnv) {
    for (const [k, v] of Object.entries(cfg.extraEnv)) {
      args.push("-e", `${k}=${v}`);
    }
  }

  args.push(cfg.image);

  return new Promise((resolve) => {
    const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"] });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let stdoutTruncated = false;
    let stderrTruncated = false;
    let timedOut = false;
    let settled = false;

    const finish = (outcome: ExecOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      execFile("docker", ["rm", "-f", containerName], () => {});
      child.kill("SIGKILL");
    }, cfg.hostTimeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      if (stdoutBytes >= MAX_OUTPUT_BYTES) {
        stdoutTruncated = true;
        return;
      }
      const remaining = MAX_OUTPUT_BYTES - stdoutBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stdoutChunks.push(slice);
      stdoutBytes += slice.length;
      if (chunk.length > remaining) {
        stdoutTruncated = true;
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      if (stderrBytes >= MAX_OUTPUT_BYTES) {
        stderrTruncated = true;
        return;
      }
      const remaining = MAX_OUTPUT_BYTES - stderrBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stderrChunks.push(slice);
      stderrBytes += slice.length;
      if (chunk.length > remaining) {
        stderrTruncated = true;
      }
    });

    child.on("error", (err) => {
      finish({
        stdout: Buffer.concat(stdoutChunks).toString("utf-8"),
        stderr: err.message,
        exitCode: -1,
        timedOut: false,
      });
    });

    child.on("close", (exitCodeRaw) => {
      const stdout =
        Buffer.concat(stdoutChunks).toString("utf-8") +
        (stdoutTruncated ? "\n[output troncato: limite 1 MB raggiunto]" : "");
      const stderr =
        Buffer.concat(stderrChunks).toString("utf-8") +
        (stderrTruncated ? "\n[stderr troncato: limite 1 MB raggiunto]" : "");

      if (timedOut) {
        finish({
          stdout,
          stderr: stderr || "Errore: esecuzione interrotta per timeout.",
          exitCode: 124,
          timedOut: true,
        });
        return;
      }

      const exitCode = typeof exitCodeRaw === "number" ? exitCodeRaw : -1;
      finish({
        stdout,
        stderr,
        exitCode,
        timedOut: exitCode === 124,
      });
    });
  });
}

async function persistState(job: JobMessage, result: RunResult): Promise<void> {
  const resultBlobPath = `${job.jobId}/result.json`;
  await uploadText(resultBlobPath, JSON.stringify(result), "application/json; charset=utf-8");

  const existing = await getRunRecord(job.jobId, LOCAL_USER_ID);
  const stdinBlobPath = existing?.stdinBlobPath ?? job.stdinBlobPath;

  await upsertRun({
    id: job.jobId,
    userId: LOCAL_USER_ID,
    ...(existing?.title ? { title: existing.title } : {}),
    language: job.language,
    status: result.status,
    exitCode: result.exitCode,
    durationMs: result.durationMs,
    createdAt: result.createdAt,
    finishedAt: result.finishedAt,
    sourceBlobPath: job.blobPath,
    resultBlobPath,
    ...(stdinBlobPath ? { stdinBlobPath } : {}),
    stdoutPreview: truncatePreview(result.stdout),
    stderrPreview: truncatePreview(result.stderr),
  });
}

async function processMessage(rawMessage: string): Promise<void> {
  const job = decodeJobMessage(rawMessage);
  if (!isLanguage(job.language)) {
    console.error(`[${job.jobId}] linguaggio non supportato: ${String(job.language)}`);
    return;
  }

  const resultPath = `${job.jobId}/result.json`;
  const prevRaw = await downloadText(resultPath);
  const createdAt = prevRaw
    ? ((JSON.parse(prevRaw) as RunResult).createdAt ?? new Date().toISOString())
    : new Date().toISOString();

  const [code, stdin] = await Promise.all([
    downloadText(job.blobPath),
    job.stdinBlobPath ? downloadText(job.stdinBlobPath) : Promise.resolve(""),
  ]);

  if (code === null) {
    await persistState(job, {
      jobId: job.jobId,
      language: job.language,
      status: "failed",
      stdout: "",
      stderr: "File sorgente non trovato nello storage.",
      exitCode: -1,
      durationMs: 0,
      createdAt,
      finishedAt: new Date().toISOString(),
    });
    return;
  }

  await persistState(job, {
    jobId: job.jobId,
    language: job.language,
    status: "running",
    stdout: "",
    stderr: "",
    exitCode: null,
    durationMs: null,
    createdAt,
  });

  const start = Date.now();
  const outcome = await runInDocker(job.jobId, job.language, code, stdin ?? "");
  const durationMs = Date.now() - start;

  const status: RunResult["status"] = outcome.timedOut
    ? "timeout"
    : outcome.exitCode === 0
      ? "succeeded"
      : "failed";

  await persistState(job, {
    jobId: job.jobId,
    language: job.language,
    status,
    stdout: outcome.stdout,
    stderr: outcome.stderr,
    exitCode: outcome.exitCode,
    durationMs,
    createdAt,
    finishedAt: new Date().toISOString(),
  });

  console.log(
    `[${job.jobId}] (${job.language}) ${status} (exit=${outcome.exitCode}, ${durationMs}ms)`
  );
}

async function main(): Promise<void> {
  await Promise.all([ensureStorageReady(), ensureCosmosReady()]);
  const queue = getQueueClient();
  console.log(
    `Thinker Worker locale in ascolto su coda "${QUEUE_NAME}" (linguaggi: ${Object.keys(LANGUAGES).join(", ")})`
  );

  while (true) {
    try {
      const response = await queue.receiveMessages({
        numberOfMessages: 1,
        visibilityTimeout: 60,
      });

      if (response.receivedMessageItems.length === 0) {
        await sleep(1000);
        continue;
      }

      for (const msg of response.receivedMessageItems) {
        await processMessage(msg.messageText);
        await queue.deleteMessage(msg.messageId, msg.popReceipt);
      }
    } catch (err) {
      console.error("Errore nel ciclo worker:", err);
      await sleep(2000);
    }
  }
}

main().catch((err) => {
  console.error("Avvio Worker fallito:", err);
  process.exit(1);
});