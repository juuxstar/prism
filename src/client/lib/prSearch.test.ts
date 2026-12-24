import assert           from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { PrSearchResult }                      from './prSearch.js';
import { findOnBoard, mergeResults, parsePrNumber } from './prSearch.js';

describe('parsePrNumber', () => {
	it('reads a number with or without its #', () => {
		assert.equal(parsePrNumber('123'), 123);
		assert.equal(parsePrNumber(' #123 '), 123);
	});

	it('rejects anything else', () => {
		for (const text of [ '', '#', '0', '12a', 'fix 12', '1234567890' ]) {
			assert.equal(parsePrNumber(text), null, text);
		}
	});
});

describe('findOnBoard', () => {
	const prs = [ card('acme/app', 12), card('acme/app', 123), card('acme/api', 12), card('acme/app', 512) ];

	it('matches from the start of the number, across repositories', () => {
		assert.deepEqual(findOnBoard(prs, 12).map(name), [ 'app#12', 'app#123', 'api#12' ]);
	});

	it('keeps to one repository when given it', () => {
		assert.deepEqual(findOnBoard(prs, 12, 'acme/api').map(name), [ 'api#12' ]);
	});
});

describe('mergeResults', () => {
	it('puts the exact number first, open before finished, then longer numbers', () => {
		const board = findOnBoard([ card('acme/app', 123), card('acme/app', 12) ], 12);
		const found = [ result('web', 12, 'Merged', '2026-12-24'), result('api', 12, 'Open', '2026-01-01') ];
		assert.deepEqual(mergeResults(board, found, 12).map(name), [ 'app#12', 'api#12', 'web#12', 'app#123' ]);
	});

	it("lists a PR once, with GitHub's state over the board's", () => {
		const board = findOnBoard([ card('acme/app', 12) ], 12);
		const all   = mergeResults(board, [ result('app', 12, 'Merged', '2026-12-24') ], 12);
		assert.deepEqual(all.map(pr => pr.state), [ 'Merged' ]);
	});
});

function card(repo: string, number: number) {
	return { number, title : '', updated_at : '2026-06-01', repository_url : `https://api.github.com/repos/${repo}` };
}

function result(repo: string, number: number, state: PrSearchResult['state'], updatedAt: string): PrSearchResult {
	return { owner : 'acme', repo, number, title : '', state, updatedAt };
}

function name(pr: PrSearchResult): string {
	return `${pr.repo}#${pr.number}`;
}
