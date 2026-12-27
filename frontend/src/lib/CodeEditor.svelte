<script lang="ts">
	import { untrack } from 'svelte';
	import { basicSetup } from 'codemirror';
	import { Compartment, EditorState, Prec } from '@codemirror/state';
	import { EditorView, keymap } from '@codemirror/view';
	import { indentWithTab } from '@codemirror/commands';
	import { indentUnit, type LanguageSupport } from '@codemirror/language';
	import { oneDark } from '@codemirror/theme-one-dark';
	import { python } from '@codemirror/lang-python';
	import { cpp } from '@codemirror/lang-cpp';
	import { java } from '@codemirror/lang-java';
	import { go } from '@codemirror/lang-go';
	import { rust } from '@codemirror/lang-rust';

	type Language = 'python' | 'c' | 'cpp' | 'java' | 'go' | 'rust';

	interface Props {
		value?: string;
		language: Language;
		readonly?: boolean;
		onRun?: () => void;
	}

	let { value = $bindable(''), language, readonly = false, onRun }: Props = $props();

	let container = $state<HTMLDivElement>();
	let view: EditorView | null = null;
	let appliedLang: Language | null = null;
	let appliedReadOnly: boolean | null = null;

	const langCompartment = new Compartment();
	const indentCompartment = new Compartment();
	const readOnlyCompartment = new Compartment();

	function getLanguageExtension(lang: Language): LanguageSupport {
		switch (lang) {
			case 'python':
				return python();
			case 'c':
			case 'cpp':
				return cpp();
			case 'java':
				return java();
			case 'go':
				return go();
			case 'rust':
				return rust();
		}
	}

	function getIndentString(lang: Language): string {
		return lang === 'go' ? '\t' : '    ';
	}

	const thinkerTheme = EditorView.theme(
		{
			'&': {
				height: '100%',
				width: '100%',
				backgroundColor: 'transparent',
				color: '#e6edf3',
				fontSize: '0.92rem'
			},
			'&.cm-focused': {
				outline: 'none'
			},
			'.cm-scroller': {
				overflow: 'auto',
				fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
				lineHeight: '1.5'
			},
			'.cm-content': {
				padding: '0.75rem 0'
			},
			'.cm-line': {
				padding: '0 0.75rem'
			},
			'.cm-gutters': {
				backgroundColor: '#161b22',
				color: '#6e7681',
				borderRight: '1px solid #21262d'
			},
			'.cm-activeLine': {
				backgroundColor: 'rgba(110, 118, 129, 0.12)'
			},
			'.cm-activeLineGutter': {
				backgroundColor: 'rgba(110, 118, 129, 0.16)',
				color: '#c9d1d9'
			},
			'.cm-cursor': {
				borderLeftColor: '#e6edf3'
			}
		},
		{ dark: true }
	);

	export function focus() {
		view?.focus();
	}

	$effect(() => {
		if (!container) return;

		const initialDoc = untrack(() => value);
		const initialLang = untrack(() => language);
		const initialReadOnly = untrack(() => readonly);
		appliedLang = initialLang;
		appliedReadOnly = initialReadOnly;

		const editor = new EditorView({
			state: EditorState.create({
				doc: initialDoc,
				extensions: [
					Prec.highest(
						keymap.of([
							{
								key: 'Mod-Enter',
								run: (v) => {
									if (v.state.readOnly || !onRun) return false;
									onRun();
									return true;
								}
							},
							{
								key: 'Backspace',
								run: (v) => {
									if (v.state.readOnly) return false;
									const sel = v.state.selection;
									if (sel.ranges.length !== 1 || !sel.main.empty) return false;
									const pos = sel.main.head;
									if (pos === 0) return false;

									const line = v.state.doc.lineAt(pos);
									const before = v.state.doc.sliceString(line.from, pos);
									if (!/^ +$/.test(before)) return false;

									const removeCount = before.length % 4 || 4;
									v.dispatch({
										changes: { from: pos - removeCount, to: pos, insert: '' },
										userEvent: 'delete.backward',
										scrollIntoView: true
									});
									return true;
								}
							}
						])
					),
					basicSetup,
					keymap.of([indentWithTab]),
					EditorState.tabSize.of(4),
					langCompartment.of(getLanguageExtension(initialLang)),
					indentCompartment.of(indentUnit.of(getIndentString(initialLang))),
					readOnlyCompartment.of([
						EditorState.readOnly.of(initialReadOnly),
						EditorView.editable.of(!initialReadOnly)
					]),
					oneDark,
					thinkerTheme,
					EditorView.contentAttributes.of({ 'aria-label': 'Editor di codice' }),
					EditorView.updateListener.of((update) => {
						if (!update.docChanged || update.state.readOnly) return;
						const next = update.state.doc.toString();
						if (next !== value) {
							value = next;
						}
					})
				]
			}),
			parent: container
		});

		view = editor;

		return () => {
			editor.destroy();
			view = null;
			appliedLang = null;
			appliedReadOnly = null;
		};
	});

	$effect(() => {
		const currentValue = value;
		if (!view) return;
		const doc = view.state.doc.toString();
		if (currentValue !== doc) {
			view.dispatch({
				changes: { from: 0, to: doc.length, insert: currentValue }
			});
		}
	});

	$effect(() => {
		const currentLang = language;
		if (!view || currentLang === appliedLang) return;
		appliedLang = currentLang;
		view.dispatch({
			effects: [
				langCompartment.reconfigure(getLanguageExtension(currentLang)),
				indentCompartment.reconfigure(indentUnit.of(getIndentString(currentLang)))
			]
		});
	});

	$effect(() => {
		const currentReadOnly = readonly;
		if (!view || currentReadOnly === appliedReadOnly) return;
		appliedReadOnly = currentReadOnly;
		view.dispatch({
			effects: readOnlyCompartment.reconfigure([
				EditorState.readOnly.of(currentReadOnly),
				EditorView.editable.of(!currentReadOnly)
			])
		});
	});
</script>

<div class="cm-host" bind:this={container}></div>

<style>
	.cm-host {
		flex: 1;
		min-height: 240px;
		width: 100%;
		overflow: hidden;
		display: flex;
		flex-direction: column;
	}
</style>