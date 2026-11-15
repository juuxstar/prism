import { DecoratedRouter, Post }  from '@juuxstar/http-decorators';
import type { Request, Response } from 'express';
import express                    from 'express';

import { ClaudeNotesService } from '../lib/ClaudeNotesService.js';
import { GitService }         from '../lib/GitService.js';

/** Review notes for Claude: writing a sent group into the PR's worktree, and reading back how Claude got on. */
export class ClaudeNotesApi extends DecoratedRouter {

	private notesService: ClaudeNotesService;

	constructor(workspaceDir: string, checkoutHostDir?: string, desktopSessionsDir?: string) {
		super();
		this.notesService = new ClaudeNotesService(new GitService(workspaceDir, undefined, checkoutHostDir), desktopSessionsDir);
	}

	/** A group carries each note's selected code, which can outgrow the parser's 100kb default. */
	@Post('/send', express.json({ limit : '4mb' }))
	async send(req: Request, res: Response) {
		res.json(await this.notesService.sendGroup(req.body?.worktreePath, req.body?.pr, req.body?.notes));
	}

	@Post('/groups')
	async groups(req: Request, res: Response) {
		res.json(await this.notesService.listGroups(req.body?.worktreePath, req.body?.prNumber));
	}

}
