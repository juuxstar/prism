/**
 * Counts the refreshes a view runs on its own — polls, revalidations, re-reads on coming back to the tab — so
 * its Refresh button can spin for them as well as for a click. A count rather than a flag, because they overlap.
 */
export class BackgroundActivity {

	count = 0;

	get active(): boolean {
		return this.count > 0;
	}

	/** Holds the spinner for as long as `work` runs, and passes its result or error straight through. */
	async track<T>(work: Promise<T> | undefined): Promise<T | undefined> {
		this.count++;
		try {
			return await work;
		}
		finally {
			this.count--;
		}
	}

}
