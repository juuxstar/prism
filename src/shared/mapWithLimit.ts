/**
 * Runs `work` over every item, at most `limit` at a time, and resolves to the results in the order of the items.
 * After a failure no further item is started; the ones already running finish first, and then the failure is thrown.
 */
export async function mapWithLimit<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next           = 0;
	let failed         = false;

	const runs     = Array.from({ length : Math.min(limit, items.length) }, runQueue);
	const outcomes = await Promise.allSettled(runs);
	const failure  = outcomes.find(outcome => outcome.status === 'rejected');
	if (failure) {
		throw failure.reason;
	}
	return results;

	async function runQueue(): Promise<void> {
		while (next < items.length && !failed) {
			const index = next++;
			try {
				results[index] = await work(items[index]);
			}
			catch (error) {
				failed = true;
				throw error;
			}
		}
	}
}
