import crypto from "crypto";
import express, { Request, Response } from "express";
import cors from "cors";
import { isLanguage, LANGUAGES } from "./languages";
import { apiLimiter, executeLimiter, snippetCreateLimiter } from "./rateLimit";
import {
  deleteBlob,
  downloadText,
  ensureStorageReady,
  getQueueClient,
  JobMessage,
  RunResult,
  uploadText,
} from "./storage";
import {
  deleteRunRecord,
  ensureCosmosReady,
  getRunRecord,
  listRunsByUser,
  LOCAL_USER_ID,
  upsertRun,
} from "./cosmos";
import {
  deleteSnippetRecord,
  ensureSnippetsReady,
  getSnippet,
  saveSnippet,
} from "./snippets";

const app = express();
const port = Number(process.env.PORT ?? 3000);
const MAX_CODE_BYTES = 64 * 1024;
const MAX_STDIN_BYTES = 16 * 1024;
const MAX_TITLE_LENGTH = 80;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUPPORTED_LIST = Object.keys(LANGUAGES).join(", ");

app.use(cors());
app.use(express.json({ limit: "256kb" }));
app.use("/api", apiLimiter);

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", languages: Object.keys(LANGUAGES) });
});

app.get("/api/runs", async (req: Request, res: Response) => {
  try {
    const rawLimit = Number(req.query.limit ?? 20);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 20;
    const runs = await listRunsByUser(LOCAL_USER_ID, limit);
    res.json({ runs });
  } catch (err) {
    console.error("Errore in GET /api/runs:", err);
    res.status(500).json({ error: "Errore interno nel recupero della cronologia." });
  }
});

app.post("/api/runs", executeLimiter, async (req: Request, res: Response) => {
  try {
    const { language, code, stdin: rawStdin } = req.body ?? {};

    if (!isLanguage(language)) {
      res.status(400).json({ error: `Linguaggio non supportato. Valori validi: ${SUPPORTED_LIST}.` });
      return;
    }
    if (typeof code !== "string" || code.trim().length === 0) {
      res.status(400).json({ error: "Il campo code deve essere una stringa non vuota." });
      return;
    }
    if (Buffer.byteLength(code, "utf-8") > MAX_CODE_BYTES) {
      res.status(413).json({ error: "Codice troppo grande (massimo 64 KB)." });
      return;
    }
    if (rawStdin !== undefined && typeof rawStdin !== "string") {
      res.status(400).json({ error: "Il campo stdin deve essere una stringa." });
      return;
    }
    const stdin = typeof rawStdin === "string" ? rawStdin : "";
    if (Buffer.byteLength(stdin, "utf-8") > MAX_STDIN_BYTES) {
      res.status(413).json({ error: "Input stdin troppo grande (massimo 16 KB)." });
      return;
    }

    const langConfig = LANGUAGES[language];
    const jobId = crypto.randomUUID();
    const blobPath = `${jobId}/${langConfig.filename}`;
    const resultBlobPath = `${jobId}/result.json`;
    const stdinBlobPath = `${jobId}/stdin.txt`;
    const createdAt = new Date().toISOString();

    const initialResult: RunResult = {
      jobId,
      language,
      status: "queued",
      stdout: "",
      stderr: "",
      exitCode: null,
      durationMs: null,
      createdAt,
    };

    await Promise.all([
      uploadText(blobPath, code, langConfig.blobContentType),
      uploadText(stdinBlobPath, stdin, "text/plain; charset=utf-8"),
      uploadText(
        resultBlobPath,
        JSON.stringify(initialResult),
        "application/json; charset=utf-8"
      ),
    ]);

    await upsertRun({
      id: jobId,
      userId: LOCAL_USER_ID,
      language,
      status: "queued",
      exitCode: null,
      durationMs: null,
      createdAt,
      sourceBlobPath: blobPath,
      resultBlobPath,
      stdinBlobPath,
      stdoutPreview: "",
      stderrPreview: "",
    });

    const payload: JobMessage = { jobId, language, blobPath, stdinBlobPath };
    const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64");
    await getQueueClient().sendMessage(encoded);

    res.status(202).json(initialResult);
  } catch (err) {
    console.error("Errore in POST /api/runs:", err);
    res.status(500).json({ error: "Errore interno nella creazione dell'esecuzione." });
  }
});

app.put("/api/runs/:jobId", executeLimiter, async (req: Request, res: Response) => {
  try {
    const jobId = String(req.params.jobId);
    if (!UUID_REGEX.test(jobId)) {
      res.status(400).json({ error: "jobId non valido." });
      return;
    }

    const { language, code, stdin: rawStdin } = req.body ?? {};
    if (!isLanguage(language)) {
      res.status(400).json({ error: `Linguaggio non supportato. Valori validi: ${SUPPORTED_LIST}.` });
      return;
    }
    if (typeof code !== "string" || code.trim().length === 0) {
      res.status(400).json({ error: "Il campo code deve essere una stringa non vuota." });
      return;
    }
    if (Buffer.byteLength(code, "utf-8") > MAX_CODE_BYTES) {
      res.status(413).json({ error: "Codice troppo grande (massimo 64 KB)." });
      return;
    }
    if (rawStdin !== undefined && typeof rawStdin !== "string") {
      res.status(400).json({ error: "Il campo stdin deve essere una stringa." });
      return;
    }
    const stdin = typeof rawStdin === "string" ? rawStdin : "";
    if (Buffer.byteLength(stdin, "utf-8") > MAX_STDIN_BYTES) {
      res.status(413).json({ error: "Input stdin troppo grande (massimo 16 KB)." });
      return;
    }

    const existing = await getRunRecord(jobId, LOCAL_USER_ID);
    if (!existing) {
      res.status(404).json({ error: "Esecuzione non trovata." });
      return;
    }
    if (existing.status === "queued" || existing.status === "running") {
      res.status(409).json({ error: "Esecuzione già in corso, attendi il completamento." });
      return;
    }
    if (language !== existing.language) {
      res.status(400).json({ error: "Per cambiare linguaggio crea una nuova voce." });
      return;
    }

    const langConfig = LANGUAGES[existing.language];
    const blobPath = existing.sourceBlobPath;
    const resultBlobPath = existing.resultBlobPath;
    const stdinBlobPath = existing.stdinBlobPath ?? `${jobId}/stdin.txt`;
    const createdAt = existing.createdAt;

    const updatedResult: RunResult = {
      jobId,
      language: existing.language,
      status: "queued",
      stdout: "",
      stderr: "",
      exitCode: null,
      durationMs: null,
      createdAt,
    };

    await Promise.all([
      uploadText(blobPath, code, langConfig.blobContentType),
      uploadText(stdinBlobPath, stdin, "text/plain; charset=utf-8"),
      uploadText(
        resultBlobPath,
        JSON.stringify(updatedResult),
        "application/json; charset=utf-8"
      ),
    ]);

    await upsertRun({
      id: jobId,
      userId: LOCAL_USER_ID,
      ...(existing.title ? { title: existing.title } : {}),
      language: existing.language,
      status: "queued",
      exitCode: null,
      durationMs: null,
      createdAt,
      sourceBlobPath: blobPath,
      resultBlobPath,
      stdinBlobPath,
      stdoutPreview: "",
      stderrPreview: "",
    });

    const payload: JobMessage = {
      jobId,
      language: existing.language,
      blobPath,
      stdinBlobPath,
    };
    const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64");
    await getQueueClient().sendMessage(encoded);

    res.status(202).json(updatedResult);
  } catch (err) {
    console.error("Errore in PUT /api/runs/:jobId:", err);
    res.status(500).json({ error: "Errore interno nell'aggiornamento dell'esecuzione." });
  }
});

app.patch("/api/runs/:jobId", async (req: Request, res: Response) => {
  try {
    const jobId = String(req.params.jobId);
    if (!UUID_REGEX.test(jobId)) {
      res.status(400).json({ error: "jobId non valido." });
      return;
    }

    const body =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};
    if (typeof body.title !== "string") {
      res.status(400).json({ error: "Il campo title deve essere una stringa." });
      return;
    }
    const title = body.title.trim();
    if (title.length === 0) {
      res.status(400).json({ error: "Il nome non può essere vuoto." });
      return;
    }
    if (title.length > MAX_TITLE_LENGTH) {
      res.status(400).json({
        error: `Il nome può avere al massimo ${MAX_TITLE_LENGTH} caratteri.`,
      });
      return;
    }

    const existing = await getRunRecord(jobId, LOCAL_USER_ID);
    if (!existing) {
      res.status(404).json({ error: "Esecuzione non trovata." });
      return;
    }

    const updated = { ...existing, title };
    await upsertRun(updated);
    res.json(updated);
  } catch (err) {
    console.error("Errore in PATCH /api/runs/:jobId:", err);
    res.status(500).json({ error: "Errore interno nell'aggiornamento dell'esecuzione." });
  }
});

app.delete("/api/runs/:jobId", async (req: Request, res: Response) => {
  try {
    const jobId = String(req.params.jobId);
    if (!UUID_REGEX.test(jobId)) {
      res.status(400).json({ error: "jobId non valido." });
      return;
    }

    const existing = await getRunRecord(jobId, LOCAL_USER_ID);
    if (!existing) {
      res.status(404).json({ error: "Esecuzione non trovata." });
      return;
    }
    if (existing.status === "queued" || existing.status === "running") {
      res.status(409).json({
        error: "Esecuzione in corso, attendi il completamento prima di eliminarla.",
      });
      return;
    }

    await deleteRunRecord(jobId, LOCAL_USER_ID);
    await Promise.all([
      deleteBlob(existing.sourceBlobPath),
      deleteBlob(existing.resultBlobPath),
      deleteBlob(existing.stdinBlobPath ?? `${jobId}/stdin.txt`),
    ]);

    res.json({ deleted: true, id: jobId });
  } catch (err) {
    console.error("Errore in DELETE /api/runs/:jobId:", err);
    res.status(500).json({ error: "Errore interno nell'eliminazione dell'esecuzione." });
  }
});

app.get("/api/runs/:jobId", async (req: Request, res: Response) => {
  try {
    const jobId = String(req.params.jobId);
    if (!UUID_REGEX.test(jobId)) {
      res.status(400).json({ error: "jobId non valido." });
      return;
    }

    const raw = await downloadText(`${jobId}/result.json`);
    if (raw === null) {
      res.status(404).json({ error: "Esecuzione non trovata." });
      return;
    }

    res.json(JSON.parse(raw) as RunResult);
  } catch (err) {
    console.error("Errore in GET /api/runs/:jobId:", err);
    res.status(500).json({ error: "Errore interno nel recupero del risultato." });
  }
});

app.get("/api/runs/:jobId/source", async (req: Request, res: Response) => {
  try {
    const jobId = String(req.params.jobId);
    if (!UUID_REGEX.test(jobId)) {
      res.status(400).json({ error: "jobId non valido." });
      return;
    }

    const record = await getRunRecord(jobId, LOCAL_USER_ID);
    if (!record) {
      res.status(404).json({ error: "Esecuzione non trovata." });
      return;
    }

    const [code, stdin] = await Promise.all([
      downloadText(record.sourceBlobPath),
      record.stdinBlobPath ? downloadText(record.stdinBlobPath) : Promise.resolve(""),
    ]);

    if (code === null) {
      res.status(404).json({ error: "File sorgente non trovato." });
      return;
    }

    res.json({
      jobId,
      language: record.language,
      code,
      stdin: stdin ?? "",
    });
  } catch (err) {
    console.error("Errore in GET /api/runs/:jobId/source:", err);
    res.status(500).json({ error: "Errore interno nel recupero del sorgente." });
  }
});

app.post("/api/snippets", snippetCreateLimiter, async (req: Request, res: Response) => {
  try {
    const { language, code, stdin: rawStdin, title, sourceJobId } = req.body ?? {};

    if (!isLanguage(language)) {
      res.status(400).json({ error: `Linguaggio non supportato. Valori validi: ${SUPPORTED_LIST}.` });
      return;
    }
    if (typeof code !== "string" || code.trim().length === 0) {
      res.status(400).json({ error: "Il campo code deve essere una stringa non vuota." });
      return;
    }
    if (Buffer.byteLength(code, "utf-8") > MAX_CODE_BYTES) {
      res.status(413).json({ error: "Codice troppo grande (massimo 64 KB)." });
      return;
    }
    if (rawStdin !== undefined && typeof rawStdin !== "string") {
      res.status(400).json({ error: "Il campo stdin deve essere una stringa." });
      return;
    }
    const safeStdin = typeof rawStdin === "string" ? rawStdin : "";
    if (Buffer.byteLength(safeStdin, "utf-8") > MAX_STDIN_BYTES) {
      res.status(413).json({ error: "Input stdin troppo grande (massimo 16 KB)." });
      return;
    }

    let safeTitle: string | undefined;
    if (typeof title === "string" && title.trim().length > 0) {
      safeTitle = title.trim().slice(0, MAX_TITLE_LENGTH);
    }

    const id = crypto.randomUUID();
    const langConfig = LANGUAGES[language];
    const sourceBlobPath = `snippets/${id}/${langConfig.filename}`;
    const createdAt = new Date().toISOString();

    const uploads: Promise<void>[] = [
      uploadText(sourceBlobPath, code, langConfig.blobContentType),
    ];

    let stdinBlobPath: string | undefined;
    if (safeStdin.length > 0) {
      stdinBlobPath = `snippets/${id}/stdin.txt`;
      uploads.push(uploadText(stdinBlobPath, safeStdin, "text/plain; charset=utf-8"));
    }

    let resultBlobPath: string | undefined;
    if (typeof sourceJobId === "string" && UUID_REGEX.test(sourceJobId)) {
      const sourceRun = await getRunRecord(sourceJobId, LOCAL_USER_ID);
      if (sourceRun) {
        const rawResult = await downloadText(sourceRun.resultBlobPath);
        if (rawResult !== null) {
          resultBlobPath = `snippets/${id}/result.json`;
          uploads.push(
            uploadText(resultBlobPath, rawResult, "application/json; charset=utf-8")
          );
        }
      }
    }

    await Promise.all(uploads);

    await saveSnippet({
      id,
      ownerUserId: LOCAL_USER_ID,
      ...(safeTitle ? { title: safeTitle } : {}),
      language,
      createdAt,
      sourceBlobPath,
      ...(stdinBlobPath ? { stdinBlobPath } : {}),
      ...(resultBlobPath ? { resultBlobPath } : {}),
    });

    res.status(201).json({
      id,
      url: `/s/${id}`,
      language,
      ...(safeTitle ? { title: safeTitle } : {}),
      createdAt,
    });
  } catch (err) {
    console.error("Errore in POST /api/snippets:", err);
    res.status(500).json({ error: "Errore interno nella creazione dello snippet." });
  }
});

app.get("/api/snippets/:id", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ error: "ID snippet non valido." });
      return;
    }

    const record = await getSnippet(id);
    if (!record) {
      res.status(404).json({ error: "Snippet non trovato." });
      return;
    }

    const [code, stdin, rawResult] = await Promise.all([
      downloadText(record.sourceBlobPath),
      record.stdinBlobPath ? downloadText(record.stdinBlobPath) : Promise.resolve(""),
      record.resultBlobPath ? downloadText(record.resultBlobPath) : Promise.resolve(null),
    ]);

    if (code === null) {
      res.status(404).json({ error: "Contenuto dello snippet non trovato." });
      return;
    }

    let result: RunResult | null = null;
    if (rawResult !== null) {
      try {
        result = JSON.parse(rawResult) as RunResult;
      } catch {
        result = null;
      }
    }

    res.json({
      id: record.id,
      ...(record.title ? { title: record.title } : {}),
      language: record.language,
      createdAt: record.createdAt,
      code,
      stdin: stdin ?? "",
      result,
    });
  } catch (err) {
    console.error("Errore in GET /api/snippets/:id:", err);
    res.status(500).json({ error: "Errore interno nel recupero dello snippet." });
  }
});

app.delete("/api/snippets/:id", async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ error: "ID snippet non valido." });
      return;
    }

    const record = await getSnippet(id);
    if (!record) {
      res.status(404).json({ error: "Snippet non trovato." });
      return;
    }
    if (record.ownerUserId !== LOCAL_USER_ID) {
      res.status(403).json({ error: "Non autorizzato a eliminare questo snippet." });
      return;
    }

    await deleteSnippetRecord(id);
    res.json({ deleted: true, id });
  } catch (err) {
    console.error("Errore in DELETE /api/snippets/:id:", err);
    res.status(500).json({ error: "Errore interno nell'eliminazione dello snippet." });
  }
});

async function main(): Promise<void> {
  await Promise.all([
    ensureStorageReady(),
    ensureCosmosReady(),
    ensureSnippetsReady(),
  ]);
  app.listen(port, () => {
    console.log(
      `Thinker API attiva su http://localhost:${port} (linguaggi: ${SUPPORTED_LIST})`
    );
  });
}

main().catch((err) => {
  console.error("Avvio API fallito:", err);
  process.exit(1);
});