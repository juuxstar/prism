import assert           from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { LineAlignment } from './lineMatcher.js';
import { alignLines, commonBlocksFromEdits, matchLines, pairChangedLines } from './lineMatcher.js';

describe('alignLines on a heavily edited test file', () => {
	const { oldLines, newLines } = reportSpecFixture();
	const alignment              = alignLines(oldLines, newLines);
	const oldToNew               = matchedLines(alignment);

	it('anchors every unchanged line of the edited region to its counterpart', () => {
		const expected: [number, number][] = [
			[ 65, 70 ], // Await login.signInPO.signIn(...)
			[ 66, 71 ], // });
			[ 68, 73 ], // It('should render every section of a completed report', ...)
			[ 69, 74 ], // CreateCheck(EquifaxCreditReport, ...)
			[ 70, 75 ], // CreateCheck(BackgroundCheck, ...)
			[ 71, 76 ], // CreateCheck(TenantSearch, ...)
			[ 72, 77 ], // CreateCheck(PersonaIDVCheck, ...)
			[ 74, 79 ], // TenantScreeningReport.open(application.id)
			[ 76, 81 ], // NavigationLabels block
			[ 77, 82 ],
			[ 78, 83 ],
			[ 79, 84 ],
			[ 89, 94 ], // // One sample month is paid late...
			[ 94, 99 ], // });
			[ 96, 101 ], // It('should omit Requesting Account ...')
			[ 97, 102 ], // Org.name = '';
			[ 98, 103 ], // Await org.save();
			[ 100, 105 ], // CreateCheck(EquifaxCreditReport, ...): appears twice in each file
			[ 102, 107 ], // TenantScreeningReport.open(application.id): appears twice in each file
			[ 106, 111 ], // });
		];
		for (const [ oldLine, newLine ] of expected) {
			assert.equal(oldToNew.get(oldLine), newLine, `old line ${oldLine} (${oldLines[oldLine - 1].trim()}) should sit beside new line ${newLine}`);
		}
	});

	it('marks only the lines that really changed', () => {
		for (const line of [ 81, 82, 83, 84, 85, 87, 88, 90, 92, 93, 104, 105 ]) {
			assert.ok(alignment.deleted.has(line), `old line ${line} changed`);
		}
		for (const line of [ 68, 69, 74, 76, 86, 89, 91, 97, 98 ]) {
			assert.ok(!alignment.deleted.has(line), `old line ${line} is unchanged`);
		}
		for (const line of [ 86, 87, 88, 89, 90, 92, 93, 95, 97, 98, 109, 110 ]) {
			assert.ok(alignment.added.has(line), `new line ${line} changed`);
		}
		for (const line of [ 73, 74, 79, 81, 94, 102, 103 ]) {
			assert.ok(!alignment.added.has(line), `new line ${line} is unchanged`);
		}
	});

	it('pairs each rewritten assertion with the line it replaced', () => {
		const pairs                        = new Map(alignment.changedPairs.map(pair => [ pair.oldLine, pair.newLine ]));
		const expected: [number, number][] = [
			[ 81, 86 ], [ 82, 87 ], [ 83, 88 ], [ 84, 89 ], [ 85, 90 ],
			[ 87, 92 ], [ 88, 93 ], [ 90, 95 ],
			[ 92, 97 ], [ 93, 98 ],
			[ 104, 109 ], [ 105, 110 ],
		];
		for (const [ oldLine, newLine ] of expected) {
			assert.equal(pairs.get(oldLine), newLine, `old line ${oldLine} pairs with new line ${newLine}`);
		}
	});

	it('produces common blocks that are in order and contain no changed line', () => {
		let lastLeft  = 0;
		let lastRight = 0;
		for (const block of alignment.commonBlocks) {
			assert.ok(block.leftStart > lastLeft && block.rightStart > lastRight);
			assert.equal(block.leftEnd - block.leftStart, block.rightEnd - block.rightStart);
			for (let k = 0; k <= block.leftEnd - block.leftStart; k++) {
				assert.equal(oldLines[block.leftStart - 1 + k], newLines[block.rightStart - 1 + k]);
			}
			lastLeft  = block.leftEnd;
			lastRight = block.rightEnd;
		}
	});
});

describe('matchLines', () => {
	it('keeps every line of identical files as one block', () => {
		const lines = [ 'a', '', 'b', '}' ];
		assert.deepEqual(commonBlocksFromEdits(matchLines(lines, lines)), [ { leftStart : 1, leftEnd : 4, rightStart : 1, rightEnd : 4 } ]);
	});

	it('handles empty sides', () => {
		assert.deepEqual(matchLines([], []), []);
		assert.deepEqual(matchLines([], [ 'x' ]), [ { type : 'add', newIdx : 0 } ]);
		assert.deepEqual(matchLines([ 'x' ], []), [ { type : 'del', oldIdx : 0 } ]);
	});

	it('lists each change run as its deletions then its additions', () => {
		const edits = matchLines([ 'keep one', 'old a', 'old b', 'keep two' ], [ 'keep one', 'new a', 'keep two' ]);
		assert.deepEqual(edits.map(edit => edit.type), [ 'keep', 'del', 'del', 'add', 'keep' ]);
	});

	it('anchors real lines rather than blank lines and braces', () => {
		// A shortest edit script keeps four lines here, but all four are punctuation, and both lines with any
		// content end up marked as changed. The unique lines are the ones that must line up.
		const oldLines = [ '}', '', '{', 'betaTwo();', 'epsFive();', 'epsFive();', '}', '', 'gammaThree();' ];
		const newLines = [ 'betaTwo();', '{', '}', '{', 'gammaThree();', '', '{', '}' ];
		const oldToNew = matchedLines(alignLines(oldLines, newLines));
		assert.equal(oldToNew.get(4), 1);
		assert.equal(oldToNew.get(9), 5);
	});

	it('keeps a long file with scattered edits fast', () => {
		const oldLines = Array.from({ length : 20_000 }, (_unused, k) => (k % 7 === 0 ? '' : `\tline${k}();`));
		const newLines = oldLines.map((line, k) => (k % 50 === 3 ? `${line} // edited` : line));
		newLines.splice(10_000, 0, ...Array.from({ length : 300 }, (_unused, k) => `\tinserted${k}();`));
		const started   = performance.now();
		const alignment = alignLines(oldLines, newLines);
		assert.ok(performance.now() - started < 2000);
		assert.equal(alignment.deleted.size, 400);
		assert.equal(alignment.added.size, 700);
	});
});

describe('pairChangedLines', () => {
	it('pairs similar lines in order and leaves unrelated lines unpaired', () => {
		const dels = [ 'expect(await page.$title.getText()).to.equal(name);', 'const unrelated = 42;' ];
		const adds = [ '// a brand new comment', 'await expect(page.$title).to.have.text(name);' ];
		assert.deepEqual(pairChangedLines(dels, adds), [ [ 0, 1 ] ]);
	});

	it('pairs nothing when either side is empty', () => {
		assert.deepEqual(pairChangedLines([], [ 'a' ]), []);
		assert.deepEqual(pairChangedLines([ 'a' ], []), []);
	});
});

/** Old line number → new line number, for every line the alignment kept. 1-based. */
function matchedLines(alignment: LineAlignment): Map<number, number> {
	const map = new Map<number, number>();
	for (const edit of alignment.edits) {
		if (edit.type === 'keep') {
			map.set(edit.oldIdx! + 1, edit.newIdx! + 1);
		}
	}
	return map;
}

/**
 * The case from the screenshot that prompted the matcher: a spec file where nearly every assertion was
 * rewritten, a few setup lines were added above, and yet most structural lines (the `it(...)` headers, the
 * `createCheck` calls, the navigation labels) did not change at all. Old lines 65-106 and new lines 65-111
 * are the ones on screen.
 */
function reportSpecFixture(): { oldLines: string[]; newLines: string[] } {
	const setup = (k: number) => [
		`	describe('scenario ${k}', function() {`,
		`		let fixture${k};`,
		'',
		'		before(async function() {',
		`			fixture${k} = await createFixture('${k}');`,
		'		});',
		'	});',
		'',
	];

	const sharedHead = [
		"import { expect }  from '@wdio/globals';",
		'',
		"describe('Tenant screening report', function() {",
		...[ 1, 2, 3, 4, 5, 6, 7 ].flatMap(setup),
		'	beforeEach(async function() {',
		'		decisionSupport = await DecisionSupport.create({',
	];

	const oldHead = [
		...sharedHead,
		"			summary               : 'A preset decision support summary.',",
		'		});',
		'',
	];
	const newHead = [
		...sharedHead.slice(0, 1),
		"import { DeviceFingerprint } from '@/models';",
		"import { Country }           from '@/constants';",
		'',
		...sharedHead.slice(1),
		"			summary               : 'A preset decision support summary.',",
		'			// Where the Applicant has been, which a `suspect` reply answers from',
		"			applicantFingerprints : [ new DeviceFingerprint({ ip : '198.51.100.7', userAgent : 'Mozilla/5.0' }) ],",
		'		});',
		'',
	];
	assert.equal(oldHead.length, 64, 'old fixture head ends on line 64');
	assert.equal(newHead.length, 69, 'new fixture head ends on line 69');

	const createChecks = [
		'		await createCheck(EquifaxCreditReport, EquifaxCreditReport.getSample(landlord).report);',
		'		await createCheck(BackgroundCheck, BackgroundCheck.getSample(landlord).report);',
		'		await createCheck(TenantSearch, TenantSearch.getSample(landlord, Country.CA).report);',
		'		await createCheck(PersonaIDVCheck, PersonaIDVCheck.getSample(landlord).report);',
	];
	const navigationLabels = [
		'		expect(await tenantScreeningReport.navigationLabels()).to.deep.equal([',
		"			'Summary', 'Key Findings', 'Credit Score and Utilization', 'Credit Report',",
		"			'Tenant Records', 'Background Check', 'ID Verification', 'Decision Support Summary', 'Legal',",
		'		]);',
	];
	const comment = '		// One sample month is paid late, so rent history counts as a factor to consider rather than a strength';

	const oldLines = [
		...oldHead,
		'		await login.signInPO.signIn(account.user.email);',
		'	});',
		'',
		"	it('should render every section of a completed report', async function() {",
		...createChecks,
		'',
		'		await tenantScreeningReport.open(application.id);',
		'',
		...navigationLabels,
		'',
		"		expect(await tenantScreeningReport.$creditReport.getText()).to.contain('Tradelines');",
		"		expect(await tenantScreeningReport.$tenantRecords.getText()).to.contain('LCB Tenant Record');",
		"		expect(await tenantScreeningReport.$backgroundCheck.getText()).to.contain('How These Results Were Compared');",
		"		expect(await tenantScreeningReport.$idVerificationChecks.getText()).to.contain('Selfie matches ID photo');",
		"		expect(await tenantScreeningReport.$downloadPdf.getAttribute('aria-label')).to.equal('Download PDF');",
		'',
		'		const findings = await tenantScreeningReport.$keyFindings.getText();',
		"		expect(findings).to.contain('Credit score of 675');",
		comment,
		"		expect(findings).to.contain('Rent paid on time for 13 of 14 reported months');",
		'',
		'		expect(await tenantScreeningReport.$requestedBy.getText()).to.equal(landlord.user.fullName);',
		'		expect(await tenantScreeningReport.$requestingAccount.getText()).to.equal(org.name);',
		'	});',
		'',
		"	it('should omit Requesting Account when the organization name is blank', async function() {",
		"		org.name = '';",
		'		await org.save();',
		'',
		createChecks[0],
		'',
		'		await tenantScreeningReport.open(application.id);',
		'',
		'		expect(await tenantScreeningReport.$requestedBy.getText()).to.equal(landlord.user.fullName);',
		'		expect(await tenantScreeningReport.$requestingAccount.isExisting()).to.be.false;',
		'	});',
		'});',
		'',
	];

	const newLines = [
		...newHead,
		'		await login.signInPO.signIn(account.user.email);',
		'	});',
		'',
		"	it('should render every section of a completed report', async function() {",
		...createChecks,
		'',
		'		await tenantScreeningReport.open(application.id);',
		'',
		...navigationLabels,
		'',
		"		await expect(tenantScreeningReport.$creditReport).to.contain.text('Tradelines');",
		"		await expect(tenantScreeningReport.$tenantRecords).to.contain.text('LCB Tenant Record');",
		"		await expect(tenantScreeningReport.$backgroundCheck).to.contain.text('How These Results Were Compared');",
		"		await expect(tenantScreeningReport.$idVerificationChecks).to.contain.text('Selfie matches ID photo');",
		"		await expect(tenantScreeningReport.$downloadPdf).to.have.attribute('aria-label', 'Download PDF');",
		'',
		'		const findings = tenantScreeningReport.$keyFindings;',
		"		await expect(findings).to.contain.text('Credit score of 675');",
		comment,
		"		await expect(findings).to.contain.text('Rent paid on time for 13 of 14 reported months');",
		'',
		'		await expect(tenantScreeningReport.$requestedBy).to.have.text(landlord.user.fullName);',
		'		await expect(tenantScreeningReport.$requestingAccount).to.have.text(org.name);',
		'	});',
		'',
		"	it('should omit Requesting Account when the organization name is blank', async function() {",
		"		org.name = '';",
		'		await org.save();',
		'',
		createChecks[0],
		'',
		'		await tenantScreeningReport.open(application.id);',
		'',
		'		await expect(tenantScreeningReport.$requestedBy).to.have.text(landlord.user.fullName);',
		'		await expect(tenantScreeningReport.$requestingAccount).not.to.exist;',
		'	});',
		'});',
		'',
	];

	return { oldLines, newLines };
}
