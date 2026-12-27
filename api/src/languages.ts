export type Language = "python" | "c" | "cpp" | "java" | "go" | "rust";

export interface LanguageConfig {
  id: Language;
  label: string;
  filename: string;
  blobContentType: string;
  image: string;
  memory: string;
  cpus: string;
  pidsLimit: number;
  tmpfsSize: string;
  execTmpfs: boolean;
  hostTimeoutMs: number;
  extraEnv?: Record<string, string>;
}

export const LANGUAGES: Record<Language, LanguageConfig> = {
  python: {
    id: "python",
    label: "Python 3.12",
    filename: "source.py",
    blobContentType: "text/x-python; charset=utf-8",
    image: process.env.PYTHON_RUNNER_IMAGE ?? "thinker-runner-python:v1",
    memory: "256m",
    cpus: "0.5",
    pidsLimit: 64,
    tmpfsSize: "64m",
    execTmpfs: false,
    hostTimeoutMs: 20_000,
  },
  c: {
    id: "c",
    label: "C (GCC 16)",
    filename: "main.c",
    blobContentType: "text/x-c; charset=utf-8",
    image: process.env.GCC_RUNNER_IMAGE ?? "thinker-runner-gcc:v1",
    memory: "256m",
    cpus: "1.0",
    pidsLimit: 128,
    tmpfsSize: "128m",
    execTmpfs: true,
    hostTimeoutMs: 30_000,
    extraEnv: { LANG_MODE: "c" },
  },
  cpp: {
    id: "cpp",
    label: "C++ (GCC 16)",
    filename: "main.cpp",
    blobContentType: "text/x-c++src; charset=utf-8",
    image: process.env.GCC_RUNNER_IMAGE ?? "thinker-runner-gcc:v1",
    memory: "256m",
    cpus: "1.0",
    pidsLimit: 128,
    tmpfsSize: "128m",
    execTmpfs: true,
    hostTimeoutMs: 30_000,
    extraEnv: { LANG_MODE: "cpp" },
  },
  java: {
    id: "java",
    label: "Java (JDK 25)",
    filename: "Main.java",
    blobContentType: "text/x-java-source; charset=utf-8",
    image: process.env.JAVA_RUNNER_IMAGE ?? "thinker-runner-java:v1",
    memory: "512m",
    cpus: "1.0",
    pidsLimit: 256,
    tmpfsSize: "256m",
    execTmpfs: false,
    hostTimeoutMs: 45_000,
  },
  go: {
    id: "go",
    label: "Go (1.27)",
    filename: "main.go",
    blobContentType: "text/x-go; charset=utf-8",
    image: process.env.GO_RUNNER_IMAGE ?? "thinker-runner-go:v1",
    memory: "512m",
    cpus: "1.0",
    pidsLimit: 256,
    tmpfsSize: "512m",
    execTmpfs: true,
    hostTimeoutMs: 45_000,
  },
  rust: {
    id: "rust",
    label: "Rust (1.x)",
    filename: "main.rs",
    blobContentType: "text/x-rustsrc; charset=utf-8",
    image: process.env.RUST_RUNNER_IMAGE ?? "thinker-runner-rust:v1",
    memory: "512m",
    cpus: "1.0",
    pidsLimit: 256,
    tmpfsSize: "256m",
    execTmpfs: true,
    hostTimeoutMs: 45_000,
  },
};

export function isLanguage(value: unknown): value is Language {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(LANGUAGES, value);
}