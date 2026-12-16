import type { PRFile } from '@/lib/api/githubClient';
import { parseHunks }  from '@/lib/diff/patchDiff';

/**
 * Finds the changed files whose diff a reviewer can skip: changes that make no difference to what the code
 * does, or that the TypeScript compiler or a linter would catch if they did. PRism knows nothing about a
 * project's own lint rules, so the checks are generic and deliberately conservative — anything they cannot
 * prove harmless counts as a real change.
 *
 * - Any file: every changed line differs from its counterpart only in whitespace (indentation-sensitive
 *   formats such as Python or YAML must keep their indentation; Markdown is never skipped).
 * - TypeScript, JavaScript and Vue/Svelte script blocks: both versions are read in full and compared as
 *   token streams, so a reflow across lines, trailing commas, quote style, parentheses around a lone arrow
 *   parameter, and import statements reordered, merged or split all compare equal. An import binding may
 *   only be added or dropped when nothing else in the file uses its name — an unused import is what the
 *   compiler or linter catches, while a newly used or newly unused one means the code itself changed.
 *   One that stays must keep its imported name and come from a module with the same name, so an alias or
 *   relative-path rewrite passes but a switch to another module does not. Strings, template literals,
 *   regular expressions and comments keep their exact text.
 *
 * Script files are only read when their patch passes a cheap screen, so a pull request full of real
 * changes costs no extra requests.
 */
export async function findTrivialFiles(
	files: PRFile[],
	loadContents: (file: PRFile) => Promise<{ base: string; head: string }>,
	concurrency = 4
): Promise<Record<string, TrivialReason>> {
	const found: Record<string, TrivialReason> = {};
	const toRead: PRFile[]                     = [];

	for (const file of files) {
		if ((file.status !== 'modified' && file.status !== 'renamed') || !file.patch?.trim()) {
			continue;
		}
		if (SCRIPT_FILE.test(file.filename)) {
			if (scriptPatchMayBeTrivial(file.patch)) {
				toRead.push(file);
			}
		}
		else if (isWhitespaceOnlyPatch(file.patch, file.filename)) {
			found[file.filename] = 'whitespace';
		}
	}

	let next     = 0;
	const worker = async () => {
		while (next < toRead.length) {
			const file = toRead[next++];
			try {
				const { base, head } = await loadContents(file);
				const reason         = compareScriptSources(base, head, file.filename);
				if (reason) {
					found[file.filename] = reason;
				}
			}
			catch (e) {
				// A file that cannot be read cannot be proven trivial, so it simply stays for review.
				console.warn(`Could not read ${file.filename} to check for trivial changes:`, e);
			}
		}
	};
	await Promise.all(Array.from({ length : Math.min(concurrency, toRead.length) }, worker));

	return found;
}

/**
 * Compares two versions of a script file (or a Vue/Svelte component) and says why they are equivalent, or
 * returns null when they are not provably so.
 */
export function compareScriptSources(base: string, head: string, filename: string): TrivialReason | null {
	if (base === head) {
		return null;
	}
	const before = parseSource(base, filename);
	const after  = parseSource(head, filename);

	if (before.markup.join('\u0000') !== after.markup.join('\u0000') || before.code.join('\u0000') !== after.code.join('\u0000')) {
		return null;
	}
	if (!importsCompatible(before, after)) {
		return null;
	}

	if (collapseWhitespace(base) === collapseWhitespace(head)) {
		return 'whitespace';
	}
	return before.importStatements.join('\u0000') === after.importStatements.join('\u0000') ? 'formatting' : 'imports';
}

/**
 * True when every changed line pairs up with one that differs from it only in whitespace. Files whose
 * indentation carries meaning must keep it, and files where any whitespace can matter never qualify.
 */
export function isWhitespaceOnlyPatch(patch: string, filename: string): boolean {
	if (WHITESPACE_SENSITIVE_FILE.test(filename)) {
		return false;
	}
	const keepIndent = INDENT_SENSITIVE_FILE.test(filename);
	const hunks      = parseHunks(patch.trim());
	let sawChange    = false;

	for (const hunk of hunks) {
		const lines = hunk.lines.filter(l => !isPatchMetadata(l));
		let i       = 0;
		while (i < lines.length) {
			if (lines[i].type === 'context') {
				i++;
				continue;
			}
			const dels: string[] = [];
			while (i < lines.length && lines[i].type === 'del') {
				dels.push(lines[i++].content);
			}
			const adds: string[] = [];
			while (i < lines.length && lines[i].type === 'add') {
				adds.push(lines[i++].content);
			}
			if (dels.length !== adds.length) {
				return false;
			}
			for (let j = 0; j < dels.length; j++) {
				if (collapseWhitespace(dels[j]) !== collapseWhitespace(adds[j])) {
					return false;
				}
				if (keepIndent && leadingWhitespace(dels[j]) !== leadingWhitespace(adds[j])) {
					return false;
				}
			}
			sawChange ||= dels.length > 0;
		}
	}
	return sawChange;
}

/**
 * Cheap, patch-only filter that never rejects a file `compareScriptSources` would accept: both sides of the
 * patch must hold the same words and operators once whitespace, commas, quotes, parentheses and semicolons
 * are set aside, either as they stand or once anything that looks like part of an import statement is too.
 */
function scriptPatchMayBeTrivial(patch: string): boolean {
	const before: string[] = [];
	const after: string[]  = [];
	let sawChange          = false;
	for (const hunk of parseHunks(patch.trim())) {
		for (const line of hunk.lines) {
			if (isPatchMetadata(line)) {
				continue;
			}
			if (line.type !== 'add') {
				before.push(line.content);
			}
			if (line.type !== 'del') {
				after.push(line.content);
			}
			sawChange ||= line.type !== 'context';
		}
	}
	// Import-like lines are only set aside in the second try: a reflowed argument list has lines that look
	// like the names inside an import on one side but not the other.
	return sawChange && (screenKey(before, false) === screenKey(after, false) || screenKey(before, true) === screenKey(after, true));

	function screenKey(lines: string[], skipImportLike: boolean): string {
		const kept = skipImportLike ? lines.filter(l => !IMPORT_LIKE_LINE.test(l)) : lines;
		return (kept.join('\n').match(SCREEN_TOKEN) ?? []).join(' ');
	}
}

/** Splits a file into its script code (as comparison keys) and, for components, the markup around it. */
function parseSource(text: string, filename: string): ParsedSource {
	const parsed: ParsedSource = { code : [], markup : [], imports : [], importStatements : [], usedNames : new Set() };

	if (!COMPONENT_FILE.test(filename)) {
		addScript(parsed, text);
		return parsed;
	}

	let last = 0;
	for (const match of text.matchAll(SCRIPT_BLOCK)) {
		parsed.markup.push(collapseWhitespace(text.slice(last, match.index)), collapseWhitespace(match[1]));
		addScript(parsed, match[2]);
		parsed.code.push('<script-block-end>');
		last = match.index + match[0].length;
	}
	const rest = text.slice(last);
	parsed.markup.push(collapseWhitespace(rest));

	// Templates use imported components and directives under their kebab-case names too.
	const markup = parsed.markup.join(' ');
	for (const word of markup.match(WORD_GLOBAL) ?? []) {
		parsed.usedNames.add(word);
	}
	for (const kebab of markup.match(KEBAB_WORD) ?? []) {
		const camel = kebab.replace(/-([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
		parsed.usedNames.add(camel);
		parsed.usedNames.add(camel[0].toUpperCase() + camel.slice(1));
	}
	return parsed;
}

function addScript(parsed: ParsedSource, source: string) {
	const tokens        = lex(source);
	const kept: Token[] = [];

	for (let i = 0; i < tokens.length;) {
		const statement = tokens[i].text === 'import' && isStatementStart(tokens, i) ? parseImport(tokens, i) : null;
		if (statement) {
			parsed.imports.push(...statement.bindings);
			parsed.importStatements.push(tokens.slice(i, statement.end).map(t => t.text).join(' '));
			i = statement.end;
			continue;
		}
		kept.push(tokens[i++]);
	}

	const code = normalize(kept);
	for (let i = 0; i < code.length; i++) {
		const token = code[i];
		parsed.code.push(tokenKey(token, code[i - 1], code[i + 1]));
		if (token.kind === 'word') {
			parsed.usedNames.add(token.text);
		}
		else if (token.kind === 'template' || token.kind === 'regex') {
			for (const word of token.text.match(WORD_GLOBAL) ?? []) {
				parsed.usedNames.add(word);
			}
		}
	}
}

/**
 * Bindings may come and go only while unused, and one that both versions import must still name the same
 * export of a module with the same name.
 */
function importsCompatible(before: ParsedSource, after: ParsedSource): boolean {
	const beforeByLocal = bindingsByLocal(before.imports);
	const afterByLocal  = bindingsByLocal(after.imports);
	if (!beforeByLocal || !afterByLocal) {
		return false;
	}

	for (const [ local, binding ] of beforeByLocal) {
		const kept = afterByLocal.get(local);
		if (!kept) {
			if (before.usedNames.has(local)) {
				return false;
			}
			continue;
		}
		if (kept.imported !== binding.imported || moduleName(kept.source) !== moduleName(binding.source)) {
			return false;
		}
	}
	for (const local of afterByLocal.keys()) {
		if (!beforeByLocal.has(local) && after.usedNames.has(local)) {
			return false;
		}
	}
	return true;

	function bindingsByLocal(bindings: ImportBinding[]): Map<string, ImportBinding> | null {
		const map = new Map<string, ImportBinding>();
		for (const binding of bindings) {
			const held = map.get(binding.local);
			// The same name imported twice is a compile error unless both are identical; anything odder is not ours to judge.
			if (held && (held.imported !== binding.imported || held.source !== binding.source)) {
				return null;
			}
			map.set(binding.local, binding);
		}
		return map;
	}

	/** `../lib/utils.ts`, `@/lib/utils` and `./utils/index` all name the module `utils`. */
	function moduleName(source: string): string {
		const parts = source.replace(/\.[cm]?[jt]sx?$/, '').split('/').filter(p => p && p !== '.' && p !== '..');
		if (parts.length > 1 && parts[parts.length - 1] === 'index') {
			parts.pop();
		}
		return parts[parts.length - 1] ?? source;
	}
}

/**
 * Parses an import declaration that binds names — default, namespace or named — starting at `tokens[start]`.
 * A bare side-effect import, `import x = require()`, import attributes, or anything else unexpected returns
 * null, which leaves the statement in the compared code where any change to it counts.
 */
function parseImport(tokens: Token[], start: number): { bindings: ImportBinding[]; end: number } | null {
	const parsed: Omit<ImportBinding, 'source'>[] = [];
	let i        = start + 1;
	const text   = (at: number) => tokens[at]?.text;
	const isName = (at: number) => tokens[at]?.kind === 'word';

	if (text(i) === 'type' && (text(i + 1) === '{' || text(i + 1) === '*' || (isName(i + 1) && text(i + 1) !== 'from'))) {
		i++;
	}
	if (isName(i) && text(i) !== 'from') {
		parsed.push({ local : text(i)!, imported : 'default' });
		i++;
		if (text(i) === ',') {
			i++;
		}
		else if (text(i) !== 'from') {
			return null;
		}
	}
	if (text(i) === '*') {
		if (text(i + 1) !== 'as' || !isName(i + 2)) {
			return null;
		}
		parsed.push({ local : text(i + 2)!, imported : '*' });
		i += 3;
	}
	else if (text(i) === '{') {
		i++;
		while (text(i) !== '}') {
			if (text(i) === 'type' && isName(i + 1) && text(i + 1) !== 'as') {
				i++;
			}
			const imported = tokens[i];
			if (!imported || (imported.kind !== 'word' && imported.kind !== 'string')) {
				return null;
			}
			i++;
			let local = imported.text;
			if (text(i) === 'as') {
				if (!isName(i + 1)) {
					return null;
				}
				local  = text(i + 1)!;
				i     += 2;
			}
			else if (imported.kind === 'string') {
				return null;
			}
			parsed.push({ local, imported : imported.kind === 'string' ? canonicalString(imported.text) : imported.text });
			if (text(i) === ',') {
				i++;
			}
			else if (text(i) !== '}') {
				return null;
			}
		}
		i++;
	}

	if (!parsed.length || text(i) !== 'from' || tokens[i + 1]?.kind !== 'string') {
		return null;
	}
	const source  = canonicalString(tokens[i + 1].text);
	i            += 2;
	if (text(i) === 'with' || text(i) === 'assert') {
		return null;
	}
	if (text(i) === ';') {
		i++;
	}
	return { bindings : parsed.map(b => ({ ...b, source })), end : i };
}

function isStatementStart(tokens: Token[], i: number): boolean {
	const next = tokens[i + 1]?.text;
	if (next === '(' || next === '.') {
		return false;
	}
	const prev = tokens[i - 1];
	return !prev || prev.kind === 'comment' || prev.text === ';' || prev.text === '}' || tokens[i].newlineBefore;
}

/**
 * Formatter-level rewrites that cannot change behaviour: a trailing comma before a closing bracket, and the
 * parentheses around a lone, untyped arrow-function parameter.
 */
function normalize(tokens: Token[]): Token[] {
	const out: Token[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i];
		const prev  = out[out.length - 1];
		if (token.text === ',' && CLOSERS.has(tokens[i + 1]?.text) && prev && prev.text !== ',' && prev.text !== '[' && prev.text !== '(') {
			continue;
		}
		if (
			token.text === '(' && tokens[i + 1]?.kind === 'word' && tokens[i + 2]?.text === ')'
			&& tokens[i + 3]?.text === '=' && tokens[i + 4]?.text === '>' && tokens[i + 4].gluedBefore
		) {
			out.push(tokens[i + 1]);
			i += 2;
			continue;
		}
		out.push(token);
	}
	return out;
}

/**
 * What a token contributes to the comparison. Besides its text this records where whitespace changes
 * meaning: between operator characters (`+ +` is not `++`), and at a line break after `return` and its
 * kin or before a postfix `++`/`--`, where automatic semicolon insertion depends on it.
 */
function tokenKey(token: Token, prev: Token | undefined, next: Token | undefined): string {
	switch (token.kind) {
		case 'string':
			return `s${canonicalString(token.text)}`;
		case 'comment':
			return `c${collapseWhitespace(token.text)}`;
		case 'word':
			return RESTRICTED_WORDS.has(token.text) && next?.newlineBefore ? `w${token.text}\n` : `w${token.text}`;
		case 'punct': {
			const glued        = token.gluedBefore && prev?.kind === 'punct' && OPERATOR_CHARS.has(prev.text) && OPERATOR_CHARS.has(token.text);
			const breaksBefore = (token.text === '+' || token.text === '-') && next?.text === token.text && next.gluedBefore && token.newlineBefore;
			return `p${glued ? '~' : ''}${breaksBefore ? '\n' : ''}${token.text}`;
		}
		default:
			return `${token.kind[0]}${token.text}`;
	}
}

/** A quoted string by value rather than spelling, so `'it\'s'` and `"it's"` match. Other escapes stay as written. */
function canonicalString(raw: string): string {
	const quote = raw[0];
	if (raw.length < 2 || raw[raw.length - 1] !== quote) {
		return raw;
	}
	return raw.slice(1, -1).replace(/\\([\s\S])/g, (m, ch: string) => (ch === '"' || ch === "'" ? ch : m));
}

/** A small JavaScript/TypeScript tokenizer: just enough to tell code from strings, templates, regexes and comments. */
function lex(src: string): Token[] {
	const tokens: Token[] = [];
	let i                 = 0;
	let newline           = false;
	let space             = false;

	while (i < src.length) {
		const c = src[i];
		if (c === '\n') {
			newline = space = true;
			i++;
			continue;
		}
		if (/\s/.test(c)) {
			space = true;
			i++;
			continue;
		}

		const start = i;
		let kind: Token['kind'];
		if (c === '/' && src[i + 1] === '/') {
			i    = lineEnd(src, i);
			kind = 'comment';
		}
		else if (c === '/' && src[i + 1] === '*') {
			const end = src.indexOf('*/', i + 2);
			i         = end < 0 ? src.length : end + 2;
			kind      = 'comment';
		}
		else if (c === '"' || c === "'") {
			i    = skipQuoted(src, i);
			kind = 'string';
		}
		else if (c === '`') {
			i    = skipTemplate(src, i);
			kind = 'template';
		}
		else if (c === '/' && regexAllowedAfter(tokens[tokens.length - 1]) && skipRegex(src, i) > 0) {
			i    = skipRegex(src, i);
			kind = 'regex';
		}
		else if (WORD_CHAR.test(c)) {
			WORD_RUN.lastIndex = i;
			WORD_RUN.exec(src);
			i    = WORD_RUN.lastIndex;
			kind = 'word';
		}
		else {
			i++;
			kind = 'punct';
		}
		tokens.push({ kind, text : src.slice(start, i), newlineBefore : newline, gluedBefore : !space });
		newline = space = false;
	}
	return tokens;
}

function lineEnd(src: string, i: number): number {
	const end = src.indexOf('\n', i);
	return end < 0 ? src.length : end;
}

/** End of a quoted string; an unterminated one ends at the line break. */
function skipQuoted(src: string, i: number): number {
	const quote = src[i++];
	while (i < src.length) {
		const c = src[i];
		if (c === '\\') {
			i += 2;
		}
		else if (c === quote) {
			return i + 1;
		}
		else if (c === '\n') {
			return i;
		}
		else {
			i++;
		}
	}
	return src.length;
}

function skipTemplate(src: string, i: number): number {
	i++;
	while (i < src.length) {
		const c = src[i];
		if (c === '\\') {
			i += 2;
		}
		else if (c === '`') {
			return i + 1;
		}
		else if (c === '$' && src[i + 1] === '{') {
			i = skipBraced(src, i + 2);
		}
		else {
			i++;
		}
	}
	return src.length;
}

/** Skips the code inside `${ … }`, past any nested braces, strings and templates, to just after its `}`. */
function skipBraced(src: string, i: number): number {
	let depth = 1;
	while (i < src.length) {
		const c = src[i];
		if (c === "'" || c === '"') {
			i = skipQuoted(src, i);
		}
		else if (c === '`') {
			i = skipTemplate(src, i);
		}
		else if (c === '/' && src[i + 1] === '/') {
			i = lineEnd(src, i);
		}
		else if (c === '/' && src[i + 1] === '*') {
			const end = src.indexOf('*/', i + 2);
			i         = end < 0 ? src.length : end + 2;
		}
		else {
			if (c === '{') {
				depth++;
			}
			else if (c === '}' && --depth === 0) {
				return i + 1;
			}
			i++;
		}
	}
	return src.length;
}

/** End of a regex literal starting at `i`, or -1 when none closes on this line (so the `/` is division). */
function skipRegex(src: string, i: number): number {
	let inClass = false;
	for (i++; i < src.length; i++) {
		const c = src[i];
		if (c === '\n') {
			return -1;
		}
		if (c === '\\') {
			i++;
		}
		else if (c === '[') {
			inClass = true;
		}
		else if (c === ']') {
			inClass = false;
		}
		else if (c === '/' && !inClass) {
			WORD_RUN.lastIndex = i + 1;
			return WORD_RUN.exec(src) && WORD_RUN.lastIndex > i + 1 ? WORD_RUN.lastIndex : i + 1;
		}
	}
	return -1;
}

function regexAllowedAfter(prev: Token | undefined): boolean {
	if (!prev) {
		return true;
	}
	if (prev.kind === 'word') {
		return REGEX_PRECEDING_WORDS.has(prev.text);
	}
	return prev.kind === 'punct' ? prev.text !== ')' && prev.text !== ']' && prev.text !== '}' : prev.kind === 'comment';
}

function collapseWhitespace(text: string): string {
	return text.split(/\s+/).filter(Boolean).join(' ');
}

function leadingWhitespace(line: string): string {
	return /^\s*/.exec(line)![0];
}

function isPatchMetadata(line: { type: string; content: string }): boolean {
	return line.type === 'context' && line.content.startsWith('\\');
}

const SCRIPT_FILE    = /\.(?:[cm]?[jt]sx?|vue|svelte)$/i;
const COMPONENT_FILE = /\.(?:vue|svelte)$/i;
const SCRIPT_BLOCK   = /(<script\b[^>]*>)([\s\S]*?)<\/script\s*>/gi;
/** Indentation carries meaning, so only whitespace inside or at the end of a line may change. */
const INDENT_SENSITIVE_FILE = /(?:\.(?:py|pyi|pyw|ya?ml|pug|jade|haml|slim|coffee|sass|styl|nim|fs|fsx|hs|elm)|(?:^|\/)(?:[^/]*\.mk|(?:GNU)?[Mm]akefile))$/;
/** Whitespace anywhere can change the output, so these are never skipped as whitespace-only. */
const WHITESPACE_SENSITIVE_FILE = /\.(?:md|markdown|mdx|txt|rst|adoc|tsv|diff|patch|snap)$/i;
/** Lines that could belong to an import declaration, including the names inside a multi-line `{ … }`. */
// Names must be comma-separated. With both the comma and the spaces optional, a long word could be split into
// names in exponentially many ways, and a line that did not match hung the page trying them all.
const IMPORT_LIKE_LINE = /^\s*(?:import\b|\}?\s*from\s*['"]|(?:type\s+)?[\w$]+(?:\s+as\s+[\w$]+)?(?:\s*,\s*(?:type\s+)?[\w$]+(?:\s+as\s+[\w$]+)?)*\s*,?\s*\}?\s*$)/;
const SCREEN_TOKEN     = /[\p{L}\p{N}_$]+|[^\s,()'"`;\\]/gu;
const WORD_CHAR        = /[\p{L}\p{N}_$‌‍]/u;
const WORD_RUN         = /[\p{L}\p{N}_$‌‍]+/uy;
const WORD_GLOBAL      = /[\p{L}\p{N}_$]+/gu;
const KEBAB_WORD       = /[a-z][a-z0-9]*(?:-[a-z0-9]+)+/g;
const CLOSERS          = new Set([ ')', ']', '}' ]);
const OPERATOR_CHARS   = new Set([ ...'+-*/%&|^!~<>=?.:' ]);
/** A line break after these ends the statement (automatic semicolon insertion), so it is not just whitespace. */
const RESTRICTED_WORDS      = new Set([ 'return', 'throw', 'break', 'continue', 'yield', 'async' ]);
const REGEX_PRECEDING_WORDS = new Set([ 'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await' ]);

export type TrivialReason = 'whitespace' | 'formatting' | 'imports';

interface Token {
	kind: 'word' | 'string' | 'template' | 'regex' | 'comment' | 'punct';
	text: string;
	newlineBefore: boolean;
	/** No whitespace separates this token from the one before it. */
	gluedBefore: boolean;
}

interface ImportBinding {
	local: string;
	imported: string;
	source: string;
}

interface ParsedSource {
	/** Comparison keys for every code token outside binding imports. */
	code: string[];
	/** A component's non-script text and `<script>` tags, whitespace-collapsed. */
	markup: string[];
	imports: ImportBinding[];
	/** The binding imports as written, in order, to tell a formatting-only change from one that touched imports. */
	importStatements: string[];
	/** Every name the code or template could refer to; a superset, so unused-import checks err towards "used". */
	usedNames: Set<string>;
}
