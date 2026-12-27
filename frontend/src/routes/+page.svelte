<script lang="ts">
	import { untrack } from 'svelte';
	import CodeEditor from '../lib/CodeEditor.svelte';

	type Language = 'python' | 'c' | 'cpp' | 'java' | 'go' | 'rust';
	type RunStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'timeout';

	interface LangMeta {
		id: Language;
		label: string;
		short: string;
		filename: string;
		template: string;
	}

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

	interface RunRecord {
		id: string;
		title?: string;
		language: Language;
		status: RunStatus;
		exitCode: number | null;
		durationMs: number | null;
		createdAt: string;
		finishedAt?: string;
		stdoutPreview: string;
		stderrPreview: string;
	}

	const LANGS: LangMeta[] = [
		{ id: 'python', label: 'Python 3.12', short: 'PY', filename: 'main.py', template: 'print("Ciao da Thinker!")' },
		{ id: 'c', label: 'C (GCC 16)', short: 'C', filename: 'main.c', template: '#include <stdio.h>\n\nint main(void) {\n    printf("Ciao da Thinker!\\n");\n    return 0;\n}' },
		{ id: 'cpp', label: 'C++ (GCC 16)', short: 'C++', filename: 'main.cpp', template: '#include <iostream>\n\nint main() {\n    std::cout << "Ciao da Thinker!\\n";\n    return 0;\n}' },
		{ id: 'java', label: 'Java (JDK 25)', short: 'JAVA', filename: 'Main.java', template: 'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Ciao da Thinker!");\n    }\n}' },
		{ id: 'go', label: 'Go (1.27)', short: 'GO', filename: 'main.go', template: 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("Ciao da Thinker!")\n}' },
		{ id: 'rust', label: 'Rust (1.x)', short: 'RS', filename: 'main.rs', template: 'fn main() {\n    println!("Ciao da Thinker!");\n}' }
	];

	const LANG_MAP = Object.fromEntries(LANGS.map((l) => [l.id, l])) as Record<Language, LangMeta>;

	let language = $state<Language>('python');
	let code = $state(LANG_MAP.python.template);
	let stdin = $state('');
	let stdinOpen = $state(false);
	let status = $state<RunStatus | 'idle'>('idle');
	let result = $state<RunResult | null>(null);
	let history = $state<RunRecord[]>([]);
	let loadingHistory = $state(false);
	let historyError = $state('');
	let errorMsg = $state('');
	let activeJobId = $state<string | null>(null);
	let editingId = $state<string | null>(null);
	let editingTitle = $state('');
	let busyId = $state<string | null>(null);
	let sharing = $state(false);
	let shareUrl = $state('');
	let editor = $state<{ focus: () => void } | null>(null);
	let pollTimer: ReturnType<typeof setTimeout> | null = null;

	const isLive = (s: RunStatus | 'idle') => s === 'queued' || s === 'running';
	const langShort = (lang: Language) => LANG_MAP[lang]?.short ?? String(lang).toUpperCase();
	const formatTime = (iso: string) =>
		new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'medium' });
	const errText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
	const focusInput = (node: HTMLInputElement): void => {
		node.focus();
		node.select();
	};
	const json = (method: string, body: unknown): RequestInit => ({
		method,
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});

	async function api<T = Record<string, unknown>>(url: string, init?: RequestInit): Promise<T> {
		const res = await fetch(url, init);
		const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
		if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : `HTTP ${res.status}`);
		return data as T;
	}

	const isRunning = $derived(isLive(status));
	const isUpdating = $derived(activeJobId !== null);
	const activeLangMeta = $derived(LANG_MAP[language] ?? LANG_MAP.python);
	const activeTitle = $derived(
		activeJobId ? (history.find((h) => h.id === activeJobId)?.title ?? '') : ''
	);

	function clearPoll() {
		if (pollTimer !== null) {
			clearTimeout(pollTimer);
			pollTimer = null;
		}
	}

	function cancelRename() {
		editingId = null;
		editingTitle = '';
	}

	function resetDraft() {
		code = activeLangMeta.template;
		stdin = '';
		result = null;
		status = 'idle';
		errorMsg = '';
	}

	function handleLanguageChange() {
		if (!isUpdating) {
			clearPoll();
			resetDraft();
		}
	}

	function newRun() {
		clearPoll();
		cancelRename();
		activeJobId = null;
		stdinOpen = false;
		resetDraft();
	}

	async function loadHistory() {
		loadingHistory = true;
		historyError = '';
		try {
			const data = await api<{ runs?: RunRecord[] }>('/api/runs?limit=50');
			history = Array.isArray(data.runs) ? data.runs : [];
		} catch (e) {
			historyError = errText(e, 'Errore nel caricamento cronologia.');
		} finally {
			loadingHistory = false;
		}
	}

	async function loadSharedSnippet(id: string) {
		clearPoll();
		cancelRename();
		activeJobId = null;
		errorMsg = '';
		try {
			const data = await api<{
				language?: string;
				code?: string;
				stdin?: string;
				result?: RunResult | null;
			}>(`/api/snippets/${id}`);
			if (data.language && LANG_MAP[data.language as Language]) {
				language = data.language as Language;
			}
			if (typeof data.code === 'string') code = data.code;
			stdin = typeof data.stdin === 'string' ? data.stdin : '';
			stdinOpen = stdin.length > 0;
			result = data.result ?? null;
			status = result ? result.status : 'idle';
		} catch (e) {
			errorMsg = errText(e, 'Errore nel caricamento dello snippet.');
		} finally {
			window.history.replaceState({}, '', '/');
		}
	}

	async function shareCurrent() {
		if (!code.trim() || sharing) return;
		sharing = true;
		errorMsg = '';
		shareUrl = '';
		try {
			const data = await api<{ url: string }>(
				'/api/snippets',
				json('POST', {
					language,
					code,
					stdin,
					...(activeTitle ? { title: activeTitle } : {}),
					...(activeJobId ? { sourceJobId: activeJobId } : {})
				})
			);
			const fullUrl = `${window.location.origin}${data.url}`;
			shareUrl = fullUrl;
			await navigator.clipboard?.writeText(fullUrl).catch(() => {});
		} catch (e) {
			errorMsg = errText(e, 'Errore nella condivisione dello snippet.');
		} finally {
			sharing = false;
		}
	}

	async function pollResult(jobId: string, attempts = 0) {
		if (activeJobId !== jobId) return;
		if (attempts >= 75) {
			status = 'failed';
			errorMsg = 'Timeout in attesa del worker. Controlla che dev:worker sia attivo.';
			return;
		}
		try {
			const data = await api<RunResult>(`/api/runs/${jobId}`);
			if (activeJobId !== jobId) return;
			result = data;
			status = data.status;
			if (isLive(data.status)) {
				pollTimer = setTimeout(() => pollResult(jobId, attempts + 1), 800);
			} else {
				void loadHistory();
			}
		} catch (e) {
			status = 'failed';
			errorMsg = errText(e, 'Errore nel recupero del risultato.');
		}
	}

	async function runCode() {
		clearPoll();
		errorMsg = '';
		result = null;
		status = 'queued';
		try {
			const data = await api<RunResult>(
				activeJobId ? `/api/runs/${activeJobId}` : '/api/runs',
				json(activeJobId ? 'PUT' : 'POST', {
					language,
					code,
					stdin
				})
			);
			activeJobId = data.jobId;
			result = data;
			status = data.status;
			void loadHistory();
			pollTimer = setTimeout(() => pollResult(data.jobId, 0), 500);
		} catch (e) {
			status = 'failed';
			errorMsg = errText(e, "Errore durante l'invio del codice.");
		}
	}

	const triggerRun = () => {
		if (!isRunning && code.trim()) void runCode();
	};

	async function selectRun(item: RunRecord) {
		clearPoll();
		cancelRename();
		errorMsg = '';
		activeJobId = item.id;
		try {
			const [dRun, dSrc] = await Promise.all([
				api<RunResult>(`/api/runs/${item.id}`),
				api<{ code?: string; stdin?: string }>(`/api/runs/${item.id}/source`)
			]);
			if (activeJobId !== item.id) return;
			if (LANG_MAP[dRun.language]) language = dRun.language;
			if (typeof dSrc.code === 'string') code = dSrc.code;
			stdin = typeof dSrc.stdin === 'string' ? dSrc.stdin : '';
			stdinOpen = stdin.length > 0;
			result = dRun;
			status = dRun.status;
			if (isLive(dRun.status)) pollTimer = setTimeout(() => pollResult(item.id, 0), 600);
		} catch (e) {
			if (activeJobId === item.id) activeJobId = null;
			errorMsg = errText(e, "Errore nel caricamento dell'esecuzione.");
		}
	}

	function startRename(item: RunRecord) {
		historyError = '';
		editingId = item.id;
		editingTitle = item.title ?? '';
	}

	async function saveRename(item: RunRecord) {
		const title = editingTitle.trim();
		if (!title) {
			historyError = 'Il nome non può essere vuoto.';
			return;
		}
		if (title === (item.title ?? '')) {
			cancelRename();
			return;
		}
		busyId = item.id;
		historyError = '';
		try {
			const data = await api<{ title?: string }>(`/api/runs/${item.id}`, json('PATCH', { title }));
			history = history.map((entry) =>
				entry.id === item.id ? { ...entry, title: data.title ?? title } : entry
			);
			cancelRename();
		} catch (e) {
			historyError = errText(e, 'Errore nella rinomina.');
		} finally {
			busyId = null;
		}
	}

	async function deleteRun(item: RunRecord) {
		if (!confirm(`Vuoi eliminare "${item.title || formatTime(item.createdAt)}"?`)) return;
		busyId = item.id;
		historyError = '';
		try {
			await api(`/api/runs/${item.id}`, { method: 'DELETE' });
			history = history.filter((h) => h.id !== item.id);
			if (editingId === item.id) cancelRename();
			if (activeJobId === item.id) newRun();
		} catch (e) {
			historyError = errText(e, "Errore nell'eliminazione.");
		} finally {
			busyId = null;
		}
	}

	function handleRenameKeydown(e: KeyboardEvent, item: RunRecord) {
		if (e.key === 'Enter') {
			e.preventDefault();
			void saveRename(item);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			cancelRename();
		}
	}

	function handleKeydown(e: KeyboardEvent) {
		if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
			e.preventDefault();
			triggerRun();
		}
	}

	$effect(() => {
		untrack(() => {
			void loadHistory();
			const snippetParam = new URLSearchParams(window.location.search).get('snippet');
			if (snippetParam) void loadSharedSnippet(snippetParam);
		});
		return clearPoll;
	});
</script>

<main class="shell">
	<header>
		<h1>Thinker</h1>
		<div class="controls">
			<select
				class="lang-select"
				bind:value={language}
				onchange={handleLanguageChange}
				disabled={isRunning || isUpdating}
				aria-label="Linguaggio"
				title={isUpdating ? 'Clicca Nuova per cambiare linguaggio' : 'Seleziona linguaggio'}
			>
				{#each LANGS as lang (lang.id)}
					<option value={lang.id}>{lang.label}</option>
				{/each}
			</select>
			<button
				type="button"
				class="share-btn"
				onclick={shareCurrent}
				disabled={sharing || !code.trim()}
			>
				{sharing ? 'Salvataggio...' : 'Condividi'}
			</button>
			<button type="button" class="run-btn" onclick={runCode} disabled={isRunning || !code.trim()}>
				{isRunning ? 'In esecuzione...' : isUpdating ? 'Aggiorna (Ctrl+Invio)' : 'Esegui (Ctrl+Invio)'}
			</button>
		</div>
	</header>

	{#if shareUrl}
		<div class="share-banner">
			<span>Link snippet copiato:</span>
			<a href={shareUrl} target="_blank" rel="noreferrer">{shareUrl}</a>
			<button type="button" class="ghost-btn" onclick={() => (shareUrl = '')}>Chiudi</button>
		</div>
	{/if}

	<section class="workspace">
		<aside class="pane history-pane">
			<div class="pane-head">
				<span>Cronologia</span>
				<button type="button" class="ghost-btn" onclick={loadHistory} disabled={loadingHistory}>
					{loadingHistory ? '...' : 'Aggiorna'}
				</button>
			</div>

			<div class="history-scroll">
				{#if historyError}
					<p class="err pad">{historyError}</p>
				{/if}

				{#if history.length === 0}
					<p class="muted pad">Nessuna esecuzione salvata.</p>
				{:else}
					<ul class="history-list">
						{#each history as item (item.id)}
							{const itemBusy = $derived(busyId === item.id)}
							{const itemRunning = $derived(isLive(item.status))}
							<li class={{ 'history-item': true, active: activeJobId === item.id }}>
								{#if editingId === item.id}
									<div class="rename-box">
										<input
											type="text"
											class="rename-input"
											maxlength="80"
											placeholder="Es. Calcolo fattoriale"
											aria-label="Nome"
											bind:value={editingTitle}
											onkeydown={(e) => handleRenameKeydown(e, item)}
											{@attach focusInput}
											disabled={itemBusy}
										/>
										<div class="rename-actions">
											<button
												type="button"
												class="mini-btn save-btn"
												onclick={() => saveRename(item)}
												disabled={itemBusy || !editingTitle.trim()}
											>
												Salva
											</button>
											<button
												type="button"
												class="mini-btn"
												onclick={cancelRename}
												disabled={itemBusy}
											>
												Annulla
											</button>
										</div>
									</div>
								{:else}
									<button type="button" class="history-select" onclick={() => selectRun(item)}>
										<span class="row">
											<span class="row-left">
												<span class="lang-pill">{langShort(item.language)}</span>
												<span class="status status-{item.status}">{item.status}</span>
											</span>
											{#if item.durationMs !== null}
												<span class="meta">{item.durationMs} ms</span>
											{/if}
										</span>
										<span class="history-title">
											{item.title || formatTime(item.createdAt)}
										</span>
										{#if item.title}
											<span class="meta">{formatTime(item.createdAt)}</span>
										{/if}
										{#if item.stdoutPreview || item.stderrPreview}
											<span class="preview">{item.stdoutPreview || item.stderrPreview}</span>
										{/if}
									</button>
									<div class="history-actions">
										<button
											type="button"
											class="mini-btn"
											onclick={() => startRename(item)}
											disabled={itemBusy}
										>
											Rinomina
										</button>
										<button
											type="button"
											class="mini-btn danger"
											onclick={() => deleteRun(item)}
											disabled={itemBusy || itemRunning}
										>
											Elimina
										</button>
									</div>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		</aside>

		<div class="pane editor-pane">
			<div class="pane-head">
				<span class="head-left">
					<button type="button" class="file-btn" onclick={() => editor?.focus()}>
						{activeLangMeta.filename}
					</button>
					<span class="meta active-label">
						{#if isUpdating}
							· {activeTitle || 'modifica voce'}
						{:else}
							· nuova
						{/if}
					</span>
				</span>
				{#if isUpdating}
					<button type="button" class="ghost-btn" onclick={newRun} disabled={isRunning}>
						Nuova
					</button>
				{/if}
			</div>

			<CodeEditor bind:this={editor} bind:value={code} {language} onRun={triggerRun} />

			<div class="pane-head stdin-head">
				<button
					type="button"
					class="stdin-toggle"
					aria-expanded={stdinOpen}
					aria-controls="stdin-editor"
					onclick={() => (stdinOpen = !stdinOpen)}
				>
					{stdinOpen ? '▾' : '▸'} Stdin{#if stdin.length > 0} · {stdin.length} car.{/if}
				</button>
				{#if stdin.length > 0}
					<button type="button" class="ghost-btn" onclick={() => (stdin = '')}>
						Pulisci
					</button>
				{/if}
			</div>
			{#if stdinOpen}
				<textarea
					id="stdin-editor"
					class="stdin-area"
					aria-label="Stdin"
					bind:value={stdin}
					onkeydown={handleKeydown}
					placeholder="Opzionale: testo passato allo standard input del programma"
					spellcheck="false"
				></textarea>
			{/if}
		</div>

		<div class="pane output-pane" aria-live="polite">
			<div class="pane-head">
				<span>Output</span>
				<span class="status status-{status}">
					{status}{#if result?.durationMs !== null && result?.durationMs !== undefined} · {result.durationMs} ms{/if}{#if result?.exitCode !== null && result?.exitCode !== undefined} · exit {result.exitCode}{/if}
				</span>
			</div>

			<div class="console">
				{#if errorMsg}
					<pre class="err">{errorMsg}</pre>
				{:else if isRunning}
					<pre class="muted">Compilazione ed esecuzione nel container isolato in corso...</pre>
				{:else if result}
					{#if result.stdout}
						<pre>{result.stdout}</pre>
					{/if}
					{#if result.stderr}
						<pre class="err">{result.stderr}</pre>
					{/if}
					{#if !result.stdout && !result.stderr}
						<pre class="muted">(nessun output)</pre>
					{/if}
				{:else}
					<pre class="muted">Premi "Esegui" per lanciare il programma.</pre>
				{/if}
			</div>
		</div>
	</section>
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
		gap: 1rem;
	}

	header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		flex: 0 0 auto;
	}

	h1 {
		margin: 0;
		font-size: 1.35rem;
		letter-spacing: 0.02em;
	}

	.controls {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}

	.lang-select {
		background: #1c2128;
		color: #e6edf3;
		border: 1px solid #30363d;
		border-radius: 6px;
		padding: 0.45rem 0.7rem;
		font-size: 0.85rem;
		outline: none;
	}

	.lang-select:focus {
		border-color: #2ea043;
	}

	.lang-select:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.lang-select option {
		background: #1c2128;
		color: #e6edf3;
	}

	.run-btn {
		background: #238636;
		color: #fff;
		border: 1px solid #2ea043;
		padding: 0.5rem 1rem;
		border-radius: 6px;
		font-weight: 600;
		cursor: pointer;
	}

	.run-btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}

	.share-btn {
		background: #1c2128;
		color: #e6edf3;
		border: 1px solid #30363d;
		padding: 0.5rem 0.9rem;
		border-radius: 6px;
		font-weight: 500;
		cursor: pointer;
	}

	.share-btn:hover:not(:disabled) {
		border-color: #8b949e;
	}

	.share-btn:disabled {
		opacity: 0.55;
		cursor: not-allowed;
	}

	.share-banner {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.55rem 0.9rem;
		background: #161b22;
		border: 1px solid #2ea043;
		border-radius: 6px;
		font-size: 0.85rem;
		flex: 0 0 auto;
	}

	.share-banner a {
		color: #58a6ff;
		word-break: break-all;
		flex: 1;
	}

	.workspace {
		display: grid;
		grid-template-columns: 290px 1fr 1fr;
		gap: 1rem;
		flex: 1;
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

	.pane-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
		padding: 0.55rem 0.9rem;
		font-size: 0.85rem;
		color: #9ba7b4;
		background: #1c2128;
		border-bottom: 1px solid #30363d;
		flex: 0 0 auto;
	}

	.head-left {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		min-width: 0;
	}

	.file-btn {
		background: transparent;
		border: none;
		padding: 0;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}

	.file-btn:hover {
		color: #e6edf3;
	}

	.active-label {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.stdin-head {
		border-top: 1px solid #30363d;
	}

	.stdin-head:last-child {
		border-bottom: none;
	}

	.stdin-toggle {
		background: transparent;
		border: none;
		padding: 0;
		color: #9ba7b4;
		font: inherit;
		font-weight: 500;
		cursor: pointer;
	}

	.stdin-toggle:hover {
		color: #e6edf3;
	}

	.ghost-btn {
		background: transparent;
		color: #9ba7b4;
		border: 1px solid #30363d;
		border-radius: 4px;
		padding: 0.15rem 0.5rem;
		font-size: 0.75rem;
		cursor: pointer;
	}

	.ghost-btn:hover:not(:disabled) {
		color: #e6edf3;
		border-color: #8b949e;
	}

	.ghost-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.history-scroll {
		flex: 1;
		overflow-y: auto;
	}

	.history-list {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.history-item {
		border-bottom: 1px solid #21262d;
		padding: 0.65rem 0.85rem;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}

	.history-item:hover {
		background: #1c2128;
	}

	.history-item.active {
		background: #1f2937;
		box-shadow: inset 3px 0 0 #2ea043;
	}

	.history-select {
		width: 100%;
		text-align: left;
		background: transparent;
		border: none;
		padding: 0;
		color: inherit;
		cursor: pointer;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}

	.row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
	}

	.row-left {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		min-width: 0;
	}

	.lang-pill {
		font-size: 0.65rem;
		font-weight: 700;
		color: #c9d1d9;
		background: #21262d;
		border: 1px solid #30363d;
		padding: 0.08rem 0.35rem;
		border-radius: 4px;
	}

	.history-title {
		font-size: 0.82rem;
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.meta {
		font-size: 0.72rem;
		color: #8b949e;
	}

	.preview {
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.75rem;
		color: #c9d1d9;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		max-width: 100%;
	}

	.history-actions,
	.rename-actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.35rem;
	}

	.rename-box {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.rename-input {
		width: 100%;
		box-sizing: border-box;
		background: #0f1117;
		color: #e6edf3;
		border: 1px solid #30363d;
		border-radius: 4px;
		padding: 0.32rem 0.5rem;
		font-size: 0.78rem;
		outline: none;
	}

	.rename-input:focus {
		border-color: #2ea043;
	}

	.mini-btn {
		background: transparent;
		color: #9ba7b4;
		border: 1px solid #30363d;
		border-radius: 4px;
		padding: 0.14rem 0.48rem;
		font-size: 0.7rem;
		cursor: pointer;
	}

	.mini-btn:hover:not(:disabled) {
		color: #e6edf3;
		border-color: #8b949e;
	}

	.mini-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.save-btn {
		color: #3fb950;
		border-color: #2ea043;
	}

	.danger:hover:not(:disabled) {
		color: #ff7b72;
		border-color: #8f3a35;
	}

	.pad {
		margin: 0;
		padding: 0.85rem;
		font-size: 0.82rem;
	}

	.stdin-area,
	.console {
		margin: 0;
		padding: 0.9rem;
		background: transparent;
		color: #e6edf3;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 0.92rem;
		line-height: 1.5;
		border: none;
		outline: none;
		resize: none;
		overflow: auto;
	}

	.console {
		flex: 1;
		min-height: 0;
	}

	.stdin-area {
		flex: 0 0 120px;
		font-size: 0.88rem;
		background: #11161d;
	}

	.stdin-area::placeholder {
		color: #6e7681;
	}

	pre {
		margin: 0 0 0.5rem 0;
		white-space: pre-wrap;
		word-break: break-word;
		font-family: inherit;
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

	@media (max-width: 960px) {
		.shell {
			height: auto;
			min-height: 100vh;
		}
		.workspace {
			grid-template-columns: 1fr;
		}
		.history-pane {
			max-height: 280px;
		}
		.editor-pane {
			min-height: 440px;
		}
		.output-pane {
			min-height: 220px;
		}
	}
</style>