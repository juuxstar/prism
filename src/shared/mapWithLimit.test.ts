import assert   from 'node:assert/strict';
import { test } from 'node:test';

import { mapWithLimit } from './mapWithLimit';

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test('keeps the order of the items and never runs more than the limit at once', async () => {
	let running = 0;
	let most    = 0;
	const out   = await mapWithLimit([ 5, 1, 4, 2, 3 ], 2, async item => {
		most = Math.max(most, ++running);
		await pause(item);
		running--;
		return item * 10;
	});
	assert.deepEqual(out, [ 50, 10, 40, 20, 30 ]);
	assert.equal(most, 2);
});

test('starts nothing new after a failure and lets what is running finish before throwing', async () => {
	const finished: number[] = [];
	await assert.rejects(mapWithLimit([ 1, 2, 3, 4 ], 2, async item => {
		await pause(item === 1 ? 1 : 10);
		if (item === 1) {
			throw new Error('first failed');
		}
		finished.push(item);
	}), /first failed/);
	assert.deepEqual(finished, [ 2 ]);
});

test('resolves to an empty list for no items', async () => {
	assert.deepEqual(await mapWithLimit([], 3, async item => item), []);
});
