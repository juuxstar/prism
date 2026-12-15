import { DecoratedRouter, Get, Post } from '@juuxstar/http-decorators';
import type { Request, Response }     from 'express';

import type { AutoMergeService } from '../lib/AutoMergeService.js';

/**
 * Auto-merge: arm a pull request to merge once every check passes, and read how the armed ones are getting on.
 * Every request hands the watcher the page's GitHub token, which is how it keeps merging after a restart.
 */
export class AutoMergeApi extends DecoratedRouter {

	private autoMerge: AutoMergeService;

	constructor(autoMerge: AutoMergeService) {
		super();
		this.autoMerge = autoMerge;
	}

	@Get('/')
	async list(req: Request, res: Response) {
		this.autoMerge.useAuthorization(req.headers.authorization);
		res.json(await this.autoMerge.list());
	}

	@Post('/arm')
	async arm(req: Request, res: Response) {
		this.autoMerge.useAuthorization(req.headers.authorization);
		res.json(await this.autoMerge.arm(req.body?.repo, req.body?.number, req.body?.skipReview));
	}

	@Post('/preview')
	async preview(req: Request, res: Response) {
		this.autoMerge.useAuthorization(req.headers.authorization);
		res.json(await this.autoMerge.preview(req.body?.repo, req.body?.number));
	}

	/** Turns auto-merge off for a waiting PR, or clears a finished one once its outcome has been seen. */
	@Post('/remove')
	async remove(req: Request, res: Response) {
		this.autoMerge.useAuthorization(req.headers.authorization);
		await this.autoMerge.remove(req.body?.repo, req.body?.number);
		res.json(await this.autoMerge.list());
	}

}
