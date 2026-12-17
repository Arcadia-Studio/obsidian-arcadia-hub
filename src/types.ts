import type { LicenseStatus } from './license';

export interface ArcadiaHubSettings {
	githubToken: string;
	defaultRepo: string;
	showClosedIssues: boolean;
	issuesPerPage: number;
	autoRefreshMinutes: number;
	licenseKey: string;
	licenseStatus: LicenseStatus | null;
	/** Premium: repositories shown in the multi-repo overview (owner/repo). */
	overviewRepos: string[];
	/** Premium: folder where imported issue notes are created. */
	issueNotesFolder: string;
}

/** Most repositories the multi-repo overview loads at once (3 API calls each). */
export const MAX_OVERVIEW_REPOS = 20;

/** Longest auto-refresh interval accepted (one day). */
export const MAX_AUTO_REFRESH_MINUTES = 24 * 60;

export const DEFAULT_SETTINGS: ArcadiaHubSettings = {
	githubToken: "",
	defaultRepo: "",
	showClosedIssues: false,
	issuesPerPage: 25,
	autoRefreshMinutes: 0,
	licenseKey: "",
	licenseStatus: null,
	overviewRepos: [],
	issueNotesFolder: "GitHub issues",
};

export interface GitHubRepo {
	owner: string;
	name: string;
	fullName: string;
	description: string;
	stars: number;
	openIssues: number;
	defaultBranch: string;
	url: string;
}

export interface GitHubLabel {
	name: string;
	color: string;
}

export interface GitHubIssue {
	number: number;
	title: string;
	body: string;
	state: "open" | "closed";
	labels: GitHubLabel[];
	assignee?: string;
	assignees: string[];
	author: string;
	isPullRequest: boolean;
	createdAt: string;
	updatedAt: string;
	commentsCount: number;
	url: string;
}

export interface GitHubPR {
	number: number;
	title: string;
	state: "open" | "closed" | "merged";
	author: string;
	branch: string;
	baseBranch: string;
	createdAt: string;
	updatedAt: string;
	reviewStatus: string;
	url: string;
}

export type HubTab = "issues" | "prs" | "repos" | "actions" | "overview";

export interface GitHubComment {
	id: number;
	author: string;
	body: string;
	createdAt: string;
	updatedAt: string;
	url: string;
}

export interface GitHubWorkflowRun {
	id: number;
	/** Workflow name, e.g. "CI". */
	workflowName: string;
	/** Commit message or PR title the run was started for. */
	title: string;
	runNumber: number;
	/** queued, in_progress, completed, waiting, requested, pending */
	status: string;
	/** success, failure, cancelled, skipped, timed_out, action_required, neutral, stale, or null while running */
	conclusion: string | null;
	branch: string;
	event: string;
	actor: string;
	createdAt: string;
	updatedAt: string;
	url: string;
}

export interface RepoActivity {
	number: number;
	title: string;
	isPullRequest: boolean;
	updatedAt: string;
	url: string;
}

export interface RepoSummary {
	fullName: string;
	url: string;
	openIssues: number;
	openPRs: number;
	pushedAt: string;
	latest: RepoActivity | null;
}

export interface CacheEntry<T> {
	data: T;
	timestamp: number;
}
