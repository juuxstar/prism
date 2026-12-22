import assert           from 'node:assert/strict';
import { describe, it } from 'node:test';

import { boardColumnOf, emptyBoardOrder, moveInOrder, sortByOrder } from './boardOrder.js';

describe('boardColumnOf', () => {
	const order = { ...emptyBoardOrder(), reviewing : [ 2, 3 ] };

	it('starts a PR in To Review and keeps one dragged to Reviewing there', () => {
		assert.equal(boardColumnOf({ id : 1 }, order), 'toReview');
		assert.equal(boardColumnOf({ id : 2, labels : [] }, order), 'reviewing');
	});

	it('lets the label win over the dragged placement', () => {
		assert.equal(boardColumnOf({ id : 3, labels : [ { name : 'Ready to Merge' } ] }, order), 'checks');
	});

	it('gives the old team labels no meaning', () => {
		assert.equal(boardColumnOf({ id : 1, labels : [ { name : '\u03b2: review requested' } ] }, order), 'toReview');
	});
});

describe('sortByOrder', () => {
	it('puts unsaved PRs after the saved ones, in the order given', () => {
		assert.deepEqual(sortByOrder([ 1, 2, 3, 4 ].map(id => ({ id })), [ 4, 2 ]).map(pr => pr.id), [ 4, 2, 1, 3 ]);
	});
});

describe('moveInOrder', () => {
	it('reorders a column nothing was saved for yet', () => {
		assert.deepEqual(moveInOrder(emptyBoardOrder(), [ 3 ], 'toReview', [ 1, 2, 3 ], 1).toReview, [ 3, 1, 2 ]);
		assert.deepEqual(moveInOrder(emptyBoardOrder(), [ 1 ], 'toReview', [ 1, 2, 3 ], null).toReview, [ 2, 3, 1 ]);
	});

	it('takes a PR out of the column it came from', () => {
		const next = moveInOrder({ ...emptyBoardOrder(), reviewing : [ 5, 6 ] }, [ 5 ], 'toReview', [ 1, 2 ], 2);
		assert.deepEqual(next.reviewing, [ 6 ]);
		assert.deepEqual(next.toReview, [ 1, 5, 2 ]);
	});

	it('keeps saved PRs that are not on screen', () => {
		const next = moveInOrder({ ...emptyBoardOrder(), reviewing : [ 90, 1, 91, 2 ] }, [ 2 ], 'reviewing', [ 1, 2 ], 1);
		assert.deepEqual(next.reviewing, [ 90, 2, 1, 91 ]);
	});

	it('moves a stack as one block', () => {
		assert.deepEqual(moveInOrder(emptyBoardOrder(), [ 1, 2 ], 'toReview', [ 1, 2, 3, 4 ], 4).toReview, [ 3, 1, 2, 4 ]);
	});
});
