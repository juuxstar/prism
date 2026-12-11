import type { LanguageFn, Mode } from 'highlight.js';
import hljs                      from 'highlight.js/lib/core';
import bash                      from 'highlight.js/lib/languages/bash';
import c                         from 'highlight.js/lib/languages/c';
import cpp                       from 'highlight.js/lib/languages/cpp';
import csharp                    from 'highlight.js/lib/languages/csharp';
import css                       from 'highlight.js/lib/languages/css';
import diff                      from 'highlight.js/lib/languages/diff';
import dockerfile                from 'highlight.js/lib/languages/dockerfile';
import go                        from 'highlight.js/lib/languages/go';
import graphql                   from 'highlight.js/lib/languages/graphql';
import java                      from 'highlight.js/lib/languages/java';
import javascript                from 'highlight.js/lib/languages/javascript';
import json                      from 'highlight.js/lib/languages/json';
import kotlin                    from 'highlight.js/lib/languages/kotlin';
import less                      from 'highlight.js/lib/languages/less';
import lua                       from 'highlight.js/lib/languages/lua';
import markdown                  from 'highlight.js/lib/languages/markdown';
import perl                      from 'highlight.js/lib/languages/perl';
import php                       from 'highlight.js/lib/languages/php';
import python                    from 'highlight.js/lib/languages/python';
import ruby                      from 'highlight.js/lib/languages/ruby';
import rust                      from 'highlight.js/lib/languages/rust';
import scss                      from 'highlight.js/lib/languages/scss';
import shell                     from 'highlight.js/lib/languages/shell';
import sql                       from 'highlight.js/lib/languages/sql';
import swift                     from 'highlight.js/lib/languages/swift';
import typescript                from 'highlight.js/lib/languages/typescript';
import xml                       from 'highlight.js/lib/languages/xml';
import yaml                      from 'highlight.js/lib/languages/yaml';

hljs.registerLanguage('typescript', withSubstitutionRegexes(typescript));
hljs.registerLanguage('javascript', withSubstitutionRegexes(javascript));
hljs.registerLanguage('python', python);
hljs.registerLanguage('go', go);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('java', java);
hljs.registerLanguage('css', css);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('json', json);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('ruby', ruby);
hljs.registerLanguage('c', c);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('csharp', csharp);
hljs.registerLanguage('swift', swift);
hljs.registerLanguage('kotlin', kotlin);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('diff', diff);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('graphql', graphql);
hljs.registerLanguage('scss', scss);
hljs.registerLanguage('less', less);
hljs.registerLanguage('php', php);
hljs.registerLanguage('perl', perl);
hljs.registerLanguage('lua', lua);
hljs.registerLanguage('shell', shell);

const EXT_MAP: Record<string, string> = {
	'.ts'         : 'typescript',
	'.tsx'        : 'typescript',
	// The ESM and CommonJS variants are ordinary TypeScript; only the module system differs.
	'.mts'        : 'typescript',
	'.cts'        : 'typescript',
	'.js'         : 'javascript',
	'.jsx'        : 'javascript',
	'.mjs'        : 'javascript',
	'.cjs'        : 'javascript',
	// Not a registered grammar: highlightLines splits a Vue file into its blocks and highlights each
	// in the language its tag names.
	'.vue'        : 'vue',
	'.svelte'     : 'xml',
	'.html'       : 'xml',
	'.htm'        : 'xml',
	'.xml'        : 'xml',
	'.svg'        : 'xml',
	'.py'         : 'python',
	'.pyw'        : 'python',
	'.go'         : 'go',
	'.rs'         : 'rust',
	'.java'       : 'java',
	'.css'        : 'css',
	'.scss'       : 'scss',
	'.less'       : 'less',
	'.json'       : 'json',
	'.yaml'       : 'yaml',
	'.yml'        : 'yaml',
	'.sh'         : 'bash',
	'.bash'       : 'bash',
	'.zsh'        : 'bash',
	'.sql'        : 'sql',
	'.rb'         : 'ruby',
	'.c'          : 'c',
	'.h'          : 'c',
	'.cpp'        : 'cpp',
	'.cc'         : 'cpp',
	'.cxx'        : 'cpp',
	'.hpp'        : 'cpp',
	'.hxx'        : 'cpp',
	'.cs'         : 'csharp',
	'.swift'      : 'swift',
	'.kt'         : 'kotlin',
	'.kts'        : 'kotlin',
	'.md'         : 'markdown',
	'.mdx'        : 'markdown',
	'.dockerfile' : 'dockerfile',
	'.graphql'    : 'graphql',
	'.gql'        : 'graphql',
	'.php'        : 'php',
	'.pl'         : 'perl',
	'.pm'         : 'perl',
	'.lua'        : 'lua',
};

const FILENAME_MAP: Record<string, string> = {
	'Makefile'      : 'bash',
	'.gitignore'    : 'bash',
	'.dockerignore' : 'bash',
	'.env'          : 'bash',
	'.bashrc'       : 'bash',
	'.zshrc'        : 'bash',
};

const DOCKERFILE_RE = /^(docker|container)file(\..+)?$/i;

const MAX_LINES = 10000;

// A Vue file's top-level blocks open and close at column 0, which tells them apart from a nested
// `<template v-if>` and from `<style>` written inside the template.
const VUE_OPEN_RE  = /^<(template|script|style)(\s[^>]*)?>\s*$/;
const VUE_CLOSE_RE = /^<\/(template|script|style)>\s*$/;
const VUE_LANG_RE  = /\blang\s*=\s*["']?([\w-]+)/i;

const VUE_STYLE_LANGS: Record<string, string> = {
	''        : 'css',
	'css'     : 'css',
	'scss'    : 'scss',
	// Highlight.js has no grammar for the indented syntax; the SCSS one reads its selectors,
	// properties and variables the same way.
	'sass'    : 'scss',
	'less'    : 'less',
	// PostCSS is usually written with nesting, which only the SCSS grammar follows.
	'postcss' : 'scss',
};

export function getLanguage(filename: string): string | undefined {
	const base = filename.split('/').pop() || '';
	if (FILENAME_MAP[base]) {
		return FILENAME_MAP[base];
	}
	// Variants carry their purpose as a suffix (Dockerfile.dev, Dockerfile.prod) rather than an
	// extension, and Podman's Containerfile is the same format under another name.
	if (DOCKERFILE_RE.test(base)) {
		return 'dockerfile';
	}
	const dotIdx = base.lastIndexOf('.');
	if (dotIdx === -1) {
		return undefined;
	}
	const ext = base.slice(dotIdx).toLowerCase();
	return EXT_MAP[ext];
}

export function highlightLines(code: string, filename: string): string[] | null {
	const lang = getLanguage(filename);
	if (!lang) {
		return null;
	}

	const lineCount = code.split('\n').length;
	if (lineCount > MAX_LINES) {
		return null;
	}

	try {
		if (lang === 'vue') {
			return highlightVueLines(code);
		}
		const result = hljs.highlight(code, { language : lang });
		return splitHighlightedLines(result.value);
	}
	catch {
		return null;
	}
}

/**
 * Highlights a Vue single-file component block by block.
 *
 * The xml grammar alone reads every `<style>` as plain CSS whatever its `lang`, every `<script>` as
 * JavaScript, and only switches language on seeing the opening tag. A diff hunk often starts inside
 * a block, past its opening tag, and then the whole hunk renders as unhighlighted text. Here each
 * top-level `<template>`, `<script>` and `<style>` is highlighted in the language its `lang` names,
 * and lines that come before any opening tag take the language of the block whose closing tag ends
 * them.
 */
function highlightVueLines(code: string): string[] {
	const lines              = code.split('\n');
	const html: string[]     = [];
	let block: string | null = null;
	let start                = 0;

	for (let i = 0; i < lines.length; i++) {
		const open  = VUE_OPEN_RE.exec(lines[i]);
		const close = open ? null : VUE_CLOSE_RE.exec(lines[i]);
		if (!open && !close) {
			continue;
		}

		const segmentLanguage = block ?? (close ? vueBlockLanguage(close[1] as VueBlock, null) : 'xml');
		html.push(...highlightSegment(lines.slice(start, i), segmentLanguage));
		html.push(...highlightSegment([ lines[i] ], 'xml'));

		block = open ? vueBlockLanguage(open[1] as VueBlock, open[2] ?? '') : null;
		start = i + 1;
	}
	html.push(...highlightSegment(lines.slice(start), block ?? 'xml'));

	return html;
}

function highlightSegment(lines: string[], language: string): string[] {
	if (!lines.length) {
		return [];
	}
	// A `lang` with no grammar here, such as pug or stylus, renders as plain text.
	if (!hljs.getLanguage(language)) {
		return lines.map(escapeHtml);
	}
	const result = hljs.highlight(lines.join('\n'), { language });
	return splitHighlightedLines(result.value);
}

/**
 * The grammar for a Vue block, from the `lang` attribute on its opening tag. `attrs` is null when the
 * opening tag is outside the code being highlighted, as in a diff hunk that starts mid-block; the
 * superset grammar is used then, since it reads the plain language just as well.
 */
function vueBlockLanguage(block: VueBlock, attrs: string | null): string {
	const lang = attrs === null ? null : (VUE_LANG_RE.exec(attrs)?.[1].toLowerCase() ?? '');
	switch (block) {
		case 'style':
			return lang === null ? 'scss' : (VUE_STYLE_LANGS[lang] ?? 'css');
		case 'script':
			return lang === null || lang === 'ts' || lang === 'tsx' ? 'typescript' : 'javascript';
		case 'template':
			return !lang || lang === 'html' ? 'xml' : lang;
	}
}

function escapeHtml(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Splits highlight.js output into one self-contained HTML string per line.
 *
 * highlight.js emits a single element around a construct that spans several lines (a JSDoc block,
 * a template literal, a multi-line string), so a plain split on newlines leaves the first line with
 * an unclosed tag, the middle lines with no tag at all and the last with a stray closing tag. Each
 * line is rendered on its own here, so any element still open at a line break is closed at the end
 * of that line and re-opened at the start of the next.
 */
function splitHighlightedLines(html: string): string[] {
	const lines: string[]    = [];
	const openTags: string[] = [];
	let current              = '';

	// The output only ever contains <span> elements; highlight.js escapes every other character.
	const TAG_RE = /<\/?span[^>]*>/g;
	let pos      = 0;

	for (let match = TAG_RE.exec(html); match; match = TAG_RE.exec(html)) {
		appendText(html.slice(pos, match.index));

		if (match[0].startsWith('</')) {
			openTags.pop();
		}
		else {
			openTags.push(match[0]);
		}
		current += match[0];
		pos      = match.index + match[0].length;
	}
	appendText(html.slice(pos));
	lines.push(current + '</span>'.repeat(openTags.length));

	return lines;

	function appendText(text: string) {
		const parts = text.split('\n');
		for (let i = 0; i < parts.length; i++) {
			if (i > 0) {
				lines.push(current + '</span>'.repeat(openTags.length));
				current = openTags.join('');
			}
			current += parts[i];
		}
	}
}

/**
 * Teaches a JavaScript-family grammar to recognise regex literals inside a template literal's
 * `${…}`.
 *
 * highlight.js leaves regexes out of substitutions on purpose (highlightjs/highlight.js#3288), since
 * `${a / b}` would otherwise read as the start of a regex. The cost is that a regex containing a
 * quote, such as `${value.replace(/'/g, "''")}`, reads as a `/` followed by a string that never
 * closes, and everything after it renders as one string. The mode added here only begins where a
 * regex can stand (after an opening bracket, a comma or an operator, never after an operand) and
 * cannot span lines, so division keeps reading as division.
 */
function withSubstitutionRegexes(factory: LanguageFn): LanguageFn {
	return api => {
		const language    = factory(api);
		const regex: Mode = {
			scope    : 'regexp',
			begin    : /(?<=[(,=:[!&|?{}]\s*)\/(?![/*])/,
			end      : /\/[dgimsuvy]*/,
			illegal  : /\n/,
			contains : [
				api.BACKSLASH_ESCAPE,
				{ begin : /\[/, end : /\]/, relevance : 0, illegal : /\n/, contains : [ api.BACKSLASH_ESCAPE ] },
			],
		};

		const seen = new Set<Mode>();
		visit(language);
		return language;

		function visit(mode: Mode) {
			if (seen.has(mode)) {
				return;
			}
			seen.add(mode);

			const children = [ ...(mode.contains ?? []), ...(mode.variants ?? []), mode.starts ];
			for (const child of children) {
				if (child && typeof child === 'object') {
					visit(child);
				}
			}

			// The substitution itself and the brace-pairing mode nested in it, which keeps a `}`
			// inside the expression from ending the substitution early.
			const isSubstitution = mode.className === 'subst' && String(mode.begin) === '\\$\\{';
			const isBracePair    = String(mode.begin) === '/\\{/' && mode.contains?.includes('self');
			if ((isSubstitution || isBracePair) && !mode.contains?.includes(regex)) {
				mode.contains?.push(regex);
			}
		}
	};
}

type VueBlock = 'template' | 'script' | 'style';
