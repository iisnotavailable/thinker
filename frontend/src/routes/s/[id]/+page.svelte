<script lang="ts">
	import { page } from '$app/state';
	import CodeEditor from '../../../lib/CodeEditor.svelte';

	type Language = 'python' | 'c' | 'cpp' | 'java' | 'go' | 'rust';
	type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'timeout';

	interface RunResult {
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

	interface SnippetData {
		id: string;
		title?: string;
		language: Language;
		createdAt: string;
		code: string;
		stdin: string;
		result: RunResult | null;
	}

	const LANG_LABELS: Record<Language, { label: string; filename: string }> = {
		python: { label: 'Python 3.12', filename: 'main.py' },
		c: { label: 'C (GCC 16)', filename: 'main.c' },
		cpp: { label: 'C++ (GCC 16)', filename: 'main.cpp' },
		java: { label: 'Java (JDK 25)', filename: 'Main.java' },
		go: { label: 'Go (1.27)', filename: 'main.go' },
		rust: { label: 'Rust (1.x)', filename: 'main.rs' }
	};

	const snippetId = $derived(page.params.id ?? '');
	let snippet = $state<SnippetData | null>(null);
	let loading = $state(true);
	let errorMsg = $state('');
	let copiedCode = $state(false);
	let copiedLink = $state(false);

	function formatTime(iso: string): string {
		return new Date(iso).toLocaleString('it-IT', {
			dateStyle: 'short',
			timeStyle: 'medium'
		});
	}

	async function loadSnippet(id: string) {
		if (!id) {
			errorMsg = 'ID snippet mancante.';
			loading = false;
			return;
		}
		loading = true;
		errorMsg = '';
		snippet = null;
		try {
			const res = await fetch(`/api/snippets/${id}`);
			const data = await res.json().catch(() => ({}));
			if (!res.ok) {
				throw new Error(data.error ?? `HTTP ${res.status}`);
			}
			snippet = data as SnippetData;
		} catch (e) {
			errorMsg = e instanceof Error ? e.message : 'Errore nel caricamento dello snippet.';
		} finally {
			loading = false;
		}
	}

	$effect(() => {
		const id = snippetId;
		void loadSnippet(id);
	});

	async function copyCode() {
		if (!snippet) return;
		await navigator.clipboard.writeText(snippet.code);
		copiedCode = true;
		setTimeout(() => (copiedCode = false), 1500);
	}

	async function copyLink() {
		await navigator.clipboard.writeText(window.location.href);
		copiedLink = true;
		setTimeout(() => (copiedLink = false), 1500);
	}
</script>

<main class="shell">
	<header>
		<div class="brand">
			<a href="/" class="logo">Thinker</a>
			<span class="meta">· snippet condiviso</span>
		</div>
		{#if snippet}
			<div class="controls">
				<span class="badge">{LANG_LABELS[snippet.language]?.label ?? snippet.language}</span>
				<button type="button" class="ghost-btn" onclick={copyLink}>
					{copiedLink ? 'Link copiato' : 'Copia link'}
				</button>
				<button type="button" class="ghost-btn" onclick={copyCode}>
					{copiedCode ? 'Codice copiato' : 'Copia codice'}
				</button>
				<a class="open-btn" href={`/?snippet=${snippet.id}`}>Apri nell'editor</a>
			</div>
		{/if}
	</header>

	{#if loading}
		<p class="muted">Caricamento snippet...</p>
	{:else if errorMsg}
		<section class="pane pad-box">
			<p class="err">{errorMsg}</p>
			<a href="/" class="ghost-btn inline-link">Torna all'editor</a>
		</section>
	{:else if snippet}
		<div class="snippet-meta">
			<h1>{snippet.title || LANG_LABELS[snippet.language]?.filename || 'Snippet'}</h1>
			<span class="meta">{formatTime(snippet.createdAt)}</span>
		</div>

		<section class={{ workspace: true, 'with-side': Boolean(snippet.stdin || snippet.result) }}>
			<div class="pane editor-pane">
				<div class="pane-head">
					<span>{LANG_LABELS[snippet.language]?.filename ?? 'source'}</span>
					<span class="meta">sola lettura</span>
				</div>
				<CodeEditor value={snippet.code} language={snippet.language} readonly={true} />
			</div>

			{#if snippet.stdin || snippet.result}
				<div class="side-col">
					{#if snippet.stdin}
						<div class="pane">
							<div class="pane-head">
								<span>Stdin</span>
							</div>
							<pre class="box">{snippet.stdin}</pre>
						</div>
					{/if}

					{#if snippet.result}
						<div class="pane output-pane">
							<div class="pane-head">
								<span>Ultimo output</span>
								<span class="status status-{snippet.result.status}">
									{snippet.result.status}{#if snippet.result.durationMs !== null} · {snippet.result.durationMs} ms{/if}{#if snippet.result.exitCode !== null} · exit {snippet.result.exitCode}{/if}
								</span>
							</div>
							<div class="console">
								{#if snippet.result.stdout}
									<pre>{snippet.result.stdout}</pre>
								{/if}
								{#if snippet.result.stderr}
									<pre class="err">{snippet.result.stderr}</pre>
								{/if}
								{#if !snippet.result.stdout && !snippet.result.stderr}
									<pre class="muted">(nessun output)</pre>
								{/if}
							</div>
						</div>
					{/if}
				</div>
			{/if}
		</section>
	{/if}
</main>

<style>
	:global(body) {
		margin: 0;
		font-family: system-ui, -apple-system, sans-serif;
		background: #0f1117;
		color: #e6edf3;
	}

	.shell {
		max-width: 1400px;
		margin: 0 auto;
		padding: 1.25rem;
		height: 100vh;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}

	header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		flex-wrap: wrap;
	}

	.brand {
		display: flex;
		align-items: baseline;
		gap: 0.5rem;
	}

	.logo {
		font-size: 1.35rem;
		font-weight: 700;
		color: #e6edf3;
		text-decoration: none;
		letter-spacing: 0.02em;
	}

	.snippet-meta {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 1rem;
	}

	h1 {
		margin: 0;
		font-size: 1.05rem;
		font-weight: 600;
	}

	.controls {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}

	.badge {
		font-size: 0.82rem;
		color: #c9d1d9;
		background: #1c2128;
		border: 1px solid #30363d;
		padding: 0.38rem 0.65rem;
		border-radius: 6px;
	}

	.ghost-btn {
		background: transparent;
		color: #c9d1d9;
		border: 1px solid #30363d;
		padding: 0.42rem 0.75rem;
		border-radius: 6px;
		font-size: 0.82rem;
		cursor: pointer;
		text-decoration: none;
	}

	.ghost-btn:hover {
		border-color: #8b949e;
		color: #e6edf3;
	}

	.open-btn {
		background: #238636;
		color: #fff;
		border: 1px solid #2ea043;
		padding: 0.42rem 0.9rem;
		border-radius: 6px;
		font-size: 0.85rem;
		font-weight: 600;
		text-decoration: none;
	}

	.workspace {
		display: grid;
		grid-template-columns: 1fr;
		gap: 1rem;
		flex: 1;
		min-height: 0;
	}

	.workspace.with-side {
		grid-template-columns: 1.3fr 1fr;
	}

	@media (max-width: 960px) {
		.shell {
			height: auto;
			min-height: 100vh;
		}
		.workspace.with-side {
			grid-template-columns: 1fr;
		}
		.editor-pane {
			min-height: 360px;
		}
	}

	.side-col {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		min-height: 0;
	}

	.pane {
		display: flex;
		flex-direction: column;
		background: #161b22;
		border: 1px solid #30363d;
		border-radius: 8px;
		overflow: hidden;
		min-height: 0;
	}

	.output-pane {
		flex: 1;
	}

	.pad-box {
		padding: 1.25rem;
		align-items: flex-start;
		gap: 0.75rem;
	}

	.inline-link {
		display: inline-block;
	}

	.pane-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.55rem 0.9rem;
		font-size: 0.85rem;
		color: #9ba7b4;
		background: #1c2128;
		border-bottom: 1px solid #30363d;
		flex: 0 0 auto;
	}

	.box,
	.console {
		margin: 0;
		padding: 0.9rem;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.9rem;
		line-height: 1.5;
		overflow: auto;
		white-space: pre-wrap;
		word-break: break-word;
	}

	.console {
		flex: 1;
		min-height: 0;
	}

	pre {
		margin: 0 0 0.5rem 0;
		white-space: pre-wrap;
		word-break: break-word;
		font-family: inherit;
	}

	.meta {
		font-size: 0.78rem;
		color: #8b949e;
	}

	.err {
		color: #ff7b72;
	}

	.muted {
		color: #8b949e;
	}

	.status {
		font-size: 0.78rem;
		font-weight: 600;
	}

	.status-succeeded {
		color: #3fb950;
	}

	.status-failed,
	.status-timeout {
		color: #ff7b72;
	}

	.status-queued,
	.status-running {
		color: #d29922;
	}
</style>