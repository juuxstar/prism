import assert           from 'node:assert/strict';
import { describe, it } from 'node:test';

import { countViewed, reviewPct } from './reviewProgress.js';

describe('countViewed', () => {
	it('counts only files still marked viewed', () => {
		assert.equal(countViewed([ 'VIEWED', 'UNVIEWED', 'DISMISSED', 'VIEWED' ]), 2);
	});
});

describe('reviewPct', () => {
	it('rounds to a whole percentage', () => {
		assert.equal(reviewPct(1, 3), 33);
		assert.equal(reviewPct(2, 3), 67);
	});

	it('is 0 for a pull request with no files', () => {
		assert.equal(reviewPct(0, 0), 0);
	});

	it('never passes 100', () => {
		assert.equal(reviewPct(3, 2), 100);
	});
});
