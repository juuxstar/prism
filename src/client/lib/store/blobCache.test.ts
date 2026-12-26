import assert               from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import type { BlobTarget }                from './blobCache';
import { clearBlobs, loadBlob, peekBlob } from './blobCache';

const target: BlobTarget = { owner : 'acme', repo : 'app', ref : 'abc123', path : 'src/a.ts', encoding : 'text' };

beforeEach(() => clearBlobs());

test('two reads of the same blob at once download it once', async () => {
	let downloads = 0;
	const fetcher = async () => {
		downloads++;
		return 'content';
	};
	assert.deepEqual(await Promise.all([ loadBlob(target, fetcher), loadBlob(target, fetcher) ]), [ 'content', 'content' ]);
	assert.equal(downloads, 1);
	assert.equal(peekBlob(target), 'content');
});

test('a failed read is not remembered', async () => {
	await assert.rejects(loadBlob(target, async () => {
		throw new Error('offline');
	}), /offline/);
	assert.equal(await loadBlob(target, async () => 'content'), 'content');
});

test('a read that outlives a sign-out does not refill the cache', async () => {
	let finish!: (content: string) => void;
	const download = new Promise<string>(resolve => {
		finish = resolve;
	});
	const read = loadBlob(target, () => download);
	clearBlobs();
	finish('content');
	assert.equal(await read, 'content');
	assert.equal(peekBlob(target), undefined);
});
