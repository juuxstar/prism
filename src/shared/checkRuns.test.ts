import assert           from 'node:assert/strict';
import { describe, it } from 'node:test';

import { currentChecks, summarizeChecks }            from '../server/lib/AutoMergeService.js';
import { dropSupersededRuns, isCancelledConclusion } from './checkRuns.js';

/** GraphQL's own field name, which the naming rule would reject as a plain key. */
const TYPENAME = '__typename';

describe('dropSupersededRuns', () => {
	it('drops cancelled runs when another run of the same check did not cancel', () => {
		const runs = [
			run('Checking hot releasability', 'CANCELLED', '2026-12-11T10:00:00Z'),
			run('Checking hot releasability', 'CANCELLED', '2026-12-11T10:05:00Z'),
			run('Checking hot releasability', null, '2026-12-11T10:10:00Z'),
			run('Checking hot releasability', 'SUCCESS', '2026-12-11T09:00:00Z'),
			run('Lint', 'SUCCESS', '2026-12-11T10:00:00Z'),
		];
		assert.deepEqual(dropSupersededRuns(runs, identity), [ runs[2], runs[3], runs[4] ]);
	});

	it('keeps only the newest run when every run of a check was cancelled', () => {
		const runs = [
			run('Deploy', 'CANCELLED', '2026-12-11T10:05:00Z'),
			run('Deploy', 'CANCELLED', '2026-12-11T10:00:00Z'),
			run('Deploy', 'CANCELLED', null),
		];
		assert.deepEqual(dropSupersededRuns(runs, identity), [ runs[0] ]);
	});

	it('keeps a single cancelled run, failures and unnamed contexts', () => {
		const runs = [
			run('Tests', 'CANCELLED', '2026-12-11T10:00:00Z'),
			run('Build', 'FAILURE', '2026-12-11T10:00:00Z'),
			run('Build', 'SUCCESS', '2026-12-11T10:05:00Z'),
			{ name : null, conclusion : 'CANCELLED', startedAt : null },
		];
		assert.deepEqual(dropSupersededRuns(runs, identity), runs);
	});

	it('reads cancellation in either spelling', () => {
		assert.equal(isCancelledConclusion('CANCELLED'), true);
		assert.equal(isCancelledConclusion('cancelled'), true);
		assert.equal(isCancelledConclusion('FAILURE'), false);
		assert.equal(isCancelledConclusion(null), false);
	});
});

describe('auto-merge checks', () => {
	it('does not count a cancelled run that a newer run replaced as a failure', () => {
		const contexts = [
			checkRun('Checking hot releasability', 'COMPLETED', 'CANCELLED', '2026-12-11T10:00:00Z'),
			checkRun('Checking hot releasability', 'COMPLETED', 'SUCCESS', '2026-12-11T10:10:00Z'),
			checkRun('Lint', 'COMPLETED', 'SUCCESS', '2026-12-11T10:00:00Z'),
			{ [TYPENAME] : 'StatusContext', context : 'ci/external', state : 'SUCCESS' },
		];
		assert.deepEqual(summarizeChecks(currentChecks(contexts)), { total : 3, passed : 3, pending : 0, failed : [] });
	});

	it('waits on the newer run while it is still going', () => {
		const contexts = [
			checkRun('Checking hot releasability', 'COMPLETED', 'CANCELLED', '2026-12-11T10:00:00Z'),
			checkRun('Checking hot releasability', 'IN_PROGRESS', null, '2026-12-11T10:10:00Z'),
		];
		assert.deepEqual(summarizeChecks(currentChecks(contexts)), { total : 1, passed : 0, pending : 1, failed : [] });
	});

	it('still blocks on a cancelled check that nothing replaced', () => {
		const contexts = [ checkRun('Tests', 'COMPLETED', 'CANCELLED', '2026-12-11T10:00:00Z') ];
		assert.deepEqual(summarizeChecks(currentChecks(contexts)).failed, [ 'Tests' ]);
	});
});

function run(name: string | null, conclusion: string | null, startedAt: string | null) {
	return { name, conclusion, startedAt };
}

function identity(item: ReturnType<typeof run>) {
	return { name : item.name, cancelled : isCancelledConclusion(item.conclusion), startedAt : item.startedAt };
}

function checkRun(name: string, status: string, conclusion: string | null, startedAt: string) {
	return { [TYPENAME] : 'CheckRun', name, status, conclusion, startedAt };
}
