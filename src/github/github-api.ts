import { requestUrl, RequestUrlParam, RequestUrlResponse, Notice } from "obsidian";
import {
	GitHubRepo,
	GitHubIssue,
	GitHubPR,
	GitHubLabel,
	GitHubComment,
	GitHubWorkflowRun,
	RepoSummary,
	CacheEntry,
} from "../types";

const GITHUB_API = "https://api.github.com";
const CACHE_TTL_MS = 60_000; // 60 seconds
const RATE_LIMIT_NOTICE_COOLDOWN_MS = 5 * 60_000; // notify at most every 5 minutes
const PAGE_SIZE = 100; // GitHub's maximum per_page
const MAX_LIST_PAGES = 10;
/** Comments imported per issue note (10 pages of 100). */
const MAX_COMMENT_PAGES = 10;

interface RawRepo {
	full_name: string;
	description: string | null;
	stargazers_count: number;
	open_issues_count: number;
	default_branch: string;
	html_url: string;
	owner: { login: string };
	name: string;
}

interface RawLabel {
	name: string;
	color: string;
}

interface RawIssue {
	number: number;
	title: string;
	body: string | null;
	state: string;
	labels: Array<RawLabel | string>;
	assignee?: { login: string } | null;
	assignees?: Array<{ login: string }> | null;
	user?: { login: string } | null;
	created_at: string;
	updated_at: string;
	comments: number;
	html_url: string;
	pull_request?: unknown;
}

interface RawComment {
	id: number;
	user: { login: string } | null;
	body: string | null;
	created_at: string;
	updated_at: string;
	html_url: string;
}

interface RawWorkflowRun {
	id: number;
	name: string | null;
	display_title?: string | null;
	run_number: number;
	status: string | null;
	conclusion: string | null;
	head_branch: string | null;
	event: string;
	actor?: { login: string } | null;
	triggering_actor?: { login: string } | null;
	created_at: string;
	updated_at: string;
	html_url: string;
	head_commit?: { message?: string } | null;
}

interface RawRepoDetails extends RawRepo {
	pushed_at: string | null;
	updated_at: string;
}

interface RawPR {
	number: number;
	title: string;
	state: string;
	merged_at: string | null;
	user: { login: string } | null;
	head: { ref: string };
	base: { ref: string };
	created_at: string;
	updated_at: string;
	html_url: string;
	draft?: boolean;
	requested_reviewers?: { login: string }[] | null;
}

function mapRepo(r: RawRepo): GitHubRepo {
	return {
		owner: r.owner.login,
		name: r.name,
		fullName: r.full_name,
		description: r.description || "",
		stars: r.stargazers_count,
		openIssues: r.open_issues_count,
		defaultBranch: r.default_branch,
		url: r.html_url,
	};
}

function mapIssue(i: RawIssue): GitHubIssue {
	return {
		number: i.number,
		title: i.title,
		body: i.body || "",
		state: i.state === "closed" ? "closed" : "open",
		// The API may return labels as plain strings
		labels: i.labels.map((l) =>
			typeof l === "string" ? { name: l, color: "" } : { name: l.name, color: l.color }
		),
		assignee: i.assignee?.login,
		assignees: (i.assignees ?? []).map((a) => a.login),
		// user is null for deleted ("ghost") accounts
		author: i.user?.login ?? "ghost",
		isPullRequest: i.pull_request !== undefined && i.pull_request !== null,
		createdAt: i.created_at,
		updatedAt: i.updated_at,
		commentsCount: i.comments,
		url: i.html_url,
	};
}

function mapComment(c: RawComment): GitHubComment {
	return {
		id: c.id,
		author: c.user?.login ?? "ghost",
		body: c.body || "",
		createdAt: c.created_at,
		updatedAt: c.updated_at,
		url: c.html_url,
	};
}

function mapWorkflowRun(r: RawWorkflowRun): GitHubWorkflowRun {
	const firstCommitLine = (r.head_commit?.message ?? "").split("\n")[0];
	return {
		id: r.id,
		workflowName: r.name || "Workflow",
		title: r.display_title || firstCommitLine || "",
		runNumber: r.run_number,
		status: r.status || "unknown",
		conclusion: r.conclusion,
		branch: r.head_branch || "",
		event: r.event,
		actor: r.triggering_actor?.login ?? r.actor?.login ?? "ghost",
		createdAt: r.created_at,
		updatedAt: r.updated_at,
		url: r.html_url,
	};
}

/**
 * Reads the page number of rel="last" from a GitHub Link header, which with
 * per_page=1 equals the total number of items.
 */
function lastPageFromLink(link: string | undefined): number | null {
	if (!link) return null;
	for (const part of link.split(",")) {
		if (!/rel="last"/.test(part)) continue;
		const match = /[?&]page=(\d+)/.exec(part);
		if (match) return parseInt(match[1], 10);
	}
	return null;
}

function mapPR(p: RawPR): GitHubPR {
	let state: GitHubPR["state"];
	if (p.merged_at) {
		state = "merged";
	} else {
		state = p.state === "closed" ? "closed" : "open";
	}

	let reviewStatus = "none";
	if (p.draft) {
		reviewStatus = "draft";
	} else if (p.requested_reviewers && p.requested_reviewers.length > 0) {
		reviewStatus = "review requested";
	}

	return {
		number: p.number,
		title: p.title,
		state,
		// user is null for deleted ("ghost") accounts
		author: p.user?.login ?? "ghost",
		branch: p.head.ref,
		baseBranch: p.base.ref,
		createdAt: p.created_at,
		updatedAt: p.updated_at,
		reviewStatus,
		url: p.html_url,
	};
}

export class GitHubAPI {
	private token: string;
	private cache: Map<string, CacheEntry<unknown>> = new Map();
	private rateLimitRemaining = -1;
	private lastRateLimitNotice = 0;

	constructor(token: string) {
		this.token = token;
	}

	setToken(token: string): void {
		// Settings are saved on every keystroke; keep the cache unless the token changed
		if (token === this.token) return;
		this.token = token;
		this.clearCache();
	}

	isConfigured(): boolean {
		return this.token.length > 0;
	}

	clearCache(): void {
		this.cache.clear();
	}

	private getCached<T>(key: string): T | null {
		const entry = this.cache.get(key);
		if (!entry) return null;
		if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
			this.cache.delete(key);
			return null;
		}
		return entry.data as T;
	}

	private setCache<T>(key: string, data: T): void {
		this.cache.set(key, { data, timestamp: Date.now() });
	}

	private async request<T>(
		path: string,
		method = "GET",
		body?: unknown
	): Promise<T> {
		return (await this.requestWithResponse<T>(path, method, body)).data;
	}

	/** Like request(), but also returns the raw response so callers can read headers. */
	private async requestWithResponse<T>(
		path: string,
		method = "GET",
		body?: unknown
	): Promise<{ data: T; response: RequestUrlResponse }> {
		if (!this.token) {
			throw new Error(
				"GitHub token not configured. Add a personal access token in the plugin settings."
			);
		}

		const params: RequestUrlParam = {
			url: `${GITHUB_API}${path}`,
			method,
			headers: {
				Authorization: `Bearer ${this.token}`,
				Accept: "application/vnd.github.v3+json",
				"Content-Type": "application/json",
			},
			throw: false,
		};

		if (body) {
			params.body = JSON.stringify(body);
		}

		let response: RequestUrlResponse;
		try {
			response = await requestUrl(params);
		} catch {
			throw new Error("Could not reach GitHub. Check your internet connection.");
		}

		// Track rate limit and warn before it runs out (throttled to avoid spam)
		const remainingHeader = this.getHeader(response, "x-ratelimit-remaining");
		let remaining: number | null = null;
		if (remainingHeader !== undefined) {
			const parsed = parseInt(remainingHeader, 10);
			if (!Number.isNaN(parsed)) {
				remaining = parsed;
				this.rateLimitRemaining = parsed;
				const now = Date.now();
				if (
					parsed < 10 &&
					response.status < 400 &&
					now - this.lastRateLimitNotice > RATE_LIMIT_NOTICE_COOLDOWN_MS
				) {
					this.lastRateLimitNotice = now;
					new Notice(
						`GitHub API rate limit low (${parsed} requests remaining).`
					);
				}
			}
		}

		if (response.status === 401) {
			throw new Error(
				"GitHub authentication failed. Check your personal access token in settings."
			);
		}
		if (response.status === 403 || response.status === 429) {
			// Judge by this response's headers, not a value left over from an
			// earlier request. Secondary rate limits send retry-after instead.
			if (
				remaining === 0 ||
				response.status === 429 ||
				this.getHeader(response, "retry-after") !== undefined
			) {
				throw new Error(
					`GitHub rate limit exceeded. ${this.rateLimitResetMessage(response)}`
				);
			}
			throw new Error(
				"GitHub denied the request. Your token may be missing the repo scope."
			);
		}
		if (response.status === 404) {
			throw new Error("GitHub resource not found. Check the repository name.");
		}
		if (response.status >= 400) {
			throw new Error(
				`GitHub API error (HTTP ${response.status}): ${this.extractApiMessage(response)}`
			);
		}

		return { data: response.json as T, response };
	}

	private getHeader(response: RequestUrlResponse, name: string): string | undefined {
		if (response.headers[name] !== undefined) return response.headers[name];
		// Header casing is not guaranteed; fall back to a case-insensitive match
		for (const key of Object.keys(response.headers)) {
			if (key.toLowerCase() === name) return response.headers[key];
		}
		return undefined;
	}

	private rateLimitResetMessage(response: RequestUrlResponse): string {
		const retryAfter = parseInt(this.getHeader(response, "retry-after") ?? "", 10);
		if (!Number.isNaN(retryAfter)) {
			const minutes = Math.max(1, Math.ceil(retryAfter / 60));
			return `Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`;
		}
		const reset = this.getHeader(response, "x-ratelimit-reset");
		const resetEpoch = reset !== undefined ? parseInt(reset, 10) : NaN;
		if (!Number.isNaN(resetEpoch)) {
			const minutes = Math.max(
				1,
				Math.ceil((resetEpoch * 1000 - Date.now()) / 60_000)
			);
			return `Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`;
		}
		return "Try again later.";
	}

	private extractApiMessage(response: RequestUrlResponse): string {
		try {
			const data = response.json as { message?: string } | null;
			if (data && typeof data.message === "string") return data.message;
		} catch {
			// Response body was not JSON
		}
		return "Unknown error";
	}

	/** Validates "owner/repo" and returns the encoded /repos/{owner}/{repo} API path. */
	private repoPath(repo: string): string {
		const parts = repo.trim().split("/");
		if (parts.length !== 2 || !parts[0] || !parts[1]) {
			throw new Error(
				`Invalid repository format "${repo}". Expected owner/repo.`
			);
		}
		return `/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`;
	}

	/**
	 * Fetches every page of a list endpoint (100 items per page), stopping at
	 * MAX_LIST_PAGES so a very large account cannot exhaust the rate limit.
	 */
	private async requestAllPages<T>(path: string): Promise<T[]> {
		const separator = path.includes("?") ? "&" : "?";
		const all: T[] = [];
		for (let page = 1; page <= MAX_LIST_PAGES; page++) {
			const batch = await this.request<T[]>(
				`${path}${separator}per_page=${PAGE_SIZE}&page=${page}`
			);
			all.push(...batch);
			if (batch.length < PAGE_SIZE) break;
		}
		return all;
	}

	async getRepos(): Promise<GitHubRepo[]> {
		const cacheKey = "repos";
		const cached = this.getCached<GitHubRepo[]>(cacheKey);
		if (cached) return cached;

		const raw = await this.requestAllPages<RawRepo>("/user/repos?sort=updated");
		const repos = raw.map(mapRepo);

		this.setCache(cacheKey, repos);
		return repos;
	}

	async getRepoInfo(repo: string): Promise<GitHubRepo> {
		const cacheKey = `repo:${repo}`;
		const cached = this.getCached<GitHubRepo>(cacheKey);
		if (cached) return cached;

		const result = mapRepo(await this.request<RawRepo>(this.repoPath(repo)));

		this.setCache(cacheKey, result);
		return result;
	}

	async getIssues(
		repo: string,
		state: "open" | "closed" | "all" = "open",
		page = 1,
		perPage = 25
	): Promise<GitHubIssue[]> {
		const cacheKey = `issues:${repo}:${state}:${page}:${perPage}`;
		const cached = this.getCached<GitHubIssue[]>(cacheKey);
		if (cached) return cached;

		const raw = await this.request<RawIssue[]>(
			`${this.repoPath(repo)}/issues?state=${state}&page=${page}&per_page=${perPage}&sort=updated`
		);

		// GitHub API returns PRs mixed in with issues; filter them out
		const issues = raw.filter((i) => !i.pull_request).map(mapIssue);

		this.setCache(cacheKey, issues);
		return issues;
	}

	async getIssue(repo: string, issueNumber: number): Promise<GitHubIssue> {
		const cacheKey = `issue:${repo}:${issueNumber}`;
		const cached = this.getCached<GitHubIssue>(cacheKey);
		if (cached) return cached;

		const issue = mapIssue(
			await this.request<RawIssue>(`${this.repoPath(repo)}/issues/${issueNumber}`)
		);

		this.setCache(cacheKey, issue);
		return issue;
	}

	async createIssue(
		repo: string,
		title: string,
		body: string,
		labels: string[] = []
	): Promise<GitHubIssue> {
		const raw = await this.request<RawIssue>(
			`${this.repoPath(repo)}/issues`,
			"POST",
			{ title, body, labels }
		);

		// Invalidate this repo's issue lists (the trailing colon keeps
		// "owner/repo" from also matching "owner/repo-other")
		for (const key of Array.from(this.cache.keys())) {
			if (key.startsWith(`issues:${repo}:`)) {
				this.cache.delete(key);
			}
		}

		return mapIssue(raw);
	}

	async getLabels(repo: string): Promise<GitHubLabel[]> {
		const cacheKey = `labels:${repo}`;
		const cached = this.getCached<GitHubLabel[]>(cacheKey);
		if (cached) return cached;

		const raw = await this.requestAllPages<RawLabel>(`${this.repoPath(repo)}/labels`);
		const labels: GitHubLabel[] = raw.map((l) => ({ name: l.name, color: l.color }));

		this.setCache(cacheKey, labels);
		return labels;
	}

	async getPullRequests(
		repo: string,
		state: "open" | "closed" | "all" = "open"
	): Promise<GitHubPR[]> {
		const cacheKey = `prs:${repo}:${state}`;
		const cached = this.getCached<GitHubPR[]>(cacheKey);
		if (cached) return cached;

		const raw = await this.request<RawPR[]>(
			`${this.repoPath(repo)}/pulls?state=${state}&per_page=50&sort=updated`
		);
		const prs = raw.map(mapPR);

		this.setCache(cacheKey, prs);
		return prs;
	}

	async getPR(repo: string, prNumber: number): Promise<GitHubPR> {
		const cacheKey = `pr:${repo}:${prNumber}`;
		const cached = this.getCached<GitHubPR>(cacheKey);
		if (cached) return cached;

		const pr = mapPR(
			await this.request<RawPR>(`${this.repoPath(repo)}/pulls/${prNumber}`)
		);

		this.setCache(cacheKey, pr);
		return pr;
	}

	/**
	 * Full issue details for issue-to-note sync. Bypasses the cache so a
	 * refresh always reflects GitHub's current state.
	 */
	async getIssueFresh(repo: string, issueNumber: number): Promise<GitHubIssue> {
		const issue = mapIssue(
			await this.request<RawIssue>(`${this.repoPath(repo)}/issues/${issueNumber}`)
		);
		this.setCache(`issue:${repo}:${issueNumber}`, issue);
		return issue;
	}

	/** All comments on an issue or pull request, oldest first (capped at 1,000). */
	async getIssueComments(repo: string, issueNumber: number): Promise<GitHubComment[]> {
		const path = `${this.repoPath(repo)}/issues/${issueNumber}/comments`;
		const all: RawComment[] = [];
		for (let page = 1; page <= MAX_COMMENT_PAGES; page++) {
			const batch = await this.request<RawComment[]>(
				`${path}?per_page=${PAGE_SIZE}&page=${page}`
			);
			all.push(...batch);
			if (batch.length < PAGE_SIZE) break;
		}
		return all.map(mapComment);
	}

	/** Most recent GitHub Actions workflow runs for a repository. */
	async getWorkflowRuns(repo: string, perPage = 30): Promise<GitHubWorkflowRun[]> {
		const cacheKey = `runs:${repo}:${perPage}`;
		const cached = this.getCached<GitHubWorkflowRun[]>(cacheKey);
		if (cached) return cached;

		const data = await this.request<{ workflow_runs?: RawWorkflowRun[] }>(
			`${this.repoPath(repo)}/actions/runs?per_page=${perPage}`
		);
		const runs = (data.workflow_runs ?? []).map(mapWorkflowRun);

		this.setCache(cacheKey, runs);
		return runs;
	}

	/**
	 * Open issue and pull request counts plus latest activity for one
	 * repository. Uses three core-API requests: the repository, a one-item
	 * page of open pull requests (the Link header gives the total), and the
	 * most recently updated issue or pull request.
	 */
	async getRepoSummary(repo: string): Promise<RepoSummary> {
		const cacheKey = `summary:${repo}`;
		const cached = this.getCached<RepoSummary>(cacheKey);
		if (cached) return cached;

		const base = this.repoPath(repo);
		const [details, prPage, latestPage] = await Promise.all([
			this.request<RawRepoDetails>(base),
			this.requestWithResponse<RawPR[]>(`${base}/pulls?state=open&per_page=1`),
			this.request<RawIssue[]>(`${base}/issues?state=all&sort=updated&direction=desc&per_page=1`),
		]);

		const openPRs =
			lastPageFromLink(this.getHeader(prPage.response, "link")) ?? prPage.data.length;
		const latestRaw = latestPage[0];

		const summary: RepoSummary = {
			fullName: details.full_name,
			url: details.html_url,
			// GitHub's open_issues_count includes open pull requests
			openIssues: Math.max(0, details.open_issues_count - openPRs),
			openPRs,
			pushedAt: details.pushed_at ?? details.updated_at,
			latest: latestRaw
				? {
					number: latestRaw.number,
					title: latestRaw.title,
					isPullRequest: latestRaw.pull_request !== undefined && latestRaw.pull_request !== null,
					updatedAt: latestRaw.updated_at,
					url: latestRaw.html_url,
				}
				: null,
		};

		this.setCache(cacheKey, summary);
		return summary;
	}

	getRateLimitRemaining(): number {
		return this.rateLimitRemaining;
	}
}
