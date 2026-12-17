// Premium: open issue and pull request counts and latest activity across a
// user-chosen list of repositories.

import { Component, Notice, setIcon } from "obsidian";
import type ArcadiaHubPlugin from "../main";
import { MAX_OVERVIEW_REPOS, RepoSummary } from "../types";
import { formatRelativeDate } from "../utils";

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const CONCURRENCY = 4;

interface RowResult {
	repo: string;
	summary?: RepoSummary;
	error?: string;
}

/** Normalizes a user-typed repository ("owner/repo" or a github.com URL). */
export function normalizeRepoInput(input: string): string | null {
	let value = input.trim().replace(/\.git$/, "").replace(/\/+$/, "");
	const url = /^https?:\/\/github\.com\/([^/]+\/[^/]+)/.exec(value);
	if (url) value = url[1];
	return REPO_PATTERN.test(value) ? value : null;
}

async function mapWithLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
	const results: R[] = new Array<R>(items.length);
	let next = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (next < items.length) {
			const index = next++;
			results[index] = await fn(items[index]);
		}
	});
	await Promise.all(workers);
	return results;
}

export class OverviewView {
	private plugin: ArcadiaHubPlugin;
	private containerEl: HTMLElement;
	private component: Component;
	private onOpenRepo: (repo: string) => void;
	private loadToken = 0;
	private listEl: HTMLElement | null = null;
	private totalsEl: HTMLElement | null = null;

	constructor(
		plugin: ArcadiaHubPlugin,
		containerEl: HTMLElement,
		component: Component,
		onOpenRepo: (repo: string) => void
	) {
		this.plugin = plugin;
		this.containerEl = containerEl;
		this.component = component;
		this.onOpenRepo = onOpenRepo;
	}

	async render(): Promise<void> {
		this.containerEl.empty();

		if (!this.plugin.githubAPI.isConfigured()) {
			this.containerEl.createEl("p", {
				text: "GitHub token not configured. Set it in settings.",
				cls: "arcadia-hub-empty-state",
			});
			return;
		}

		// Add-repository bar
		const addBar = this.containerEl.createDiv({ cls: "arcadia-hub-filter-bar" });
		const input = addBar.createEl("input", {
			type: "text",
			placeholder: "Add owner/repo...",
			cls: "arcadia-hub-label-filter",
		});
		const addBtn = addBar.createEl("button", { text: "Add", cls: "arcadia-hub-btn" });
		const add = (value: string): void => {
			if (this.addRepo(value)) {
				input.value = "";
				void this.render();
			}
		};
		addBtn.addEventListener("click", () => add(input.value));
		input.addEventListener("keydown", (e) => {
			if (e.key === "Enter") {
				e.preventDefault();
				add(input.value);
			}
		});

		const active = this.plugin.getActiveRepo();
		if (active && !this.hasRepo(active)) {
			const addActive = addBar.createEl("button", {
				text: "Add active repo",
				cls: "arcadia-hub-btn",
			});
			addActive.addEventListener("click", () => add(active));
		}

		const repos = this.plugin.settings.overviewRepos.slice(0, MAX_OVERVIEW_REPOS);
		if (repos.length === 0) {
			this.containerEl.createEl("p", {
				text: "Add the repositories you want to watch. Each shows its open issues, open pull requests, and latest activity.",
				cls: "arcadia-hub-empty-state",
			});
			return;
		}

		this.totalsEl = this.containerEl.createDiv({ cls: "arcadia-hub-muted arcadia-hub-summary" });
		const listEl = this.containerEl.createDiv({ cls: "arcadia-hub-overview-list" });
		this.listEl = listEl;
		listEl.createDiv({
			cls: "arcadia-hub-loading",
			text: `Loading ${repos.length} repositor${repos.length === 1 ? "y" : "ies"}...`,
		});

		const token = ++this.loadToken;
		const results = await mapWithLimit(repos, CONCURRENCY, async (repo): Promise<RowResult> => {
			try {
				return { repo, summary: await this.plugin.githubAPI.getRepoSummary(repo) };
			} catch (err) {
				return { repo, error: (err as Error).message };
			}
		});
		if (token !== this.loadToken || !listEl.isConnected) return;
		this.renderRows(results);
	}

	private hasRepo(repo: string): boolean {
		const lower = repo.toLowerCase();
		return this.plugin.settings.overviewRepos.some((r) => r.toLowerCase() === lower);
	}

	private addRepo(value: string): boolean {
		const repo = normalizeRepoInput(value);
		if (!repo) {
			new Notice("Enter a repository as owner/repo.");
			return false;
		}
		if (this.hasRepo(repo)) {
			new Notice(`${repo} is already in the overview.`);
			return false;
		}
		if (this.plugin.settings.overviewRepos.length >= MAX_OVERVIEW_REPOS) {
			new Notice(`The overview holds up to ${MAX_OVERVIEW_REPOS} repositories.`);
			return false;
		}
		this.plugin.settings.overviewRepos = [...this.plugin.settings.overviewRepos, repo];
		void this.plugin.saveSettings();
		return true;
	}

	private removeRepo(repo: string): void {
		const lower = repo.toLowerCase();
		this.plugin.settings.overviewRepos = this.plugin.settings.overviewRepos.filter(
			(r) => r.toLowerCase() !== lower
		);
		void this.plugin.saveSettings();
		void this.render();
	}

	private renderRows(results: RowResult[]): void {
		const listEl = this.listEl;
		if (!listEl) return;
		listEl.empty();

		// Most recent activity first; repositories that failed to load go last
		const activityTime = (r: RowResult): number => {
			if (!r.summary) return -1;
			const times = [r.summary.pushedAt, r.summary.latest?.updatedAt ?? ""]
				.map((t) => new Date(t).getTime())
				.filter((t) => !Number.isNaN(t));
			return times.length ? Math.max(...times) : 0;
		};
		const sorted = [...results].sort((a, b) => activityTime(b) - activityTime(a));

		let issues = 0;
		let prs = 0;
		for (const r of results) {
			issues += r.summary?.openIssues ?? 0;
			prs += r.summary?.openPRs ?? 0;
		}
		this.totalsEl?.setText(
			`${results.length} repositor${results.length === 1 ? "y" : "ies"} · ${issues} open issues · ${prs} open pull requests`
		);

		const activeRepo = this.plugin.getActiveRepo().toLowerCase();

		for (const row of sorted) {
			const item = listEl.createDiv({
				cls: `arcadia-hub-repo-item ${row.repo.toLowerCase() === activeRepo ? "is-active" : ""}`,
			});
			const header = item.createDiv({ cls: "arcadia-hub-repo-header" });
			const name = header.createEl("a", {
				text: row.summary?.fullName ?? row.repo,
				cls: "arcadia-hub-repo-name arcadia-hub-overview-name",
				attr: { "aria-label": "Set as active repository and show its issues" },
			});
			name.addEventListener("click", (e) => {
				e.preventDefault();
				this.onOpenRepo(row.summary?.fullName ?? row.repo);
			});

			const removeBtn = header.createEl("button", {
				cls: "clickable-icon arcadia-hub-overview-remove",
				attr: { "aria-label": `Remove ${row.repo} from the overview` },
			});
			setIcon(removeBtn, "x");
			removeBtn.addEventListener("click", () => this.removeRepo(row.repo));

			if (!row.summary) {
				item.createEl("p", { text: `Error: ${row.error ?? "unknown"}`, cls: "arcadia-hub-error" });
				continue;
			}
			const s = row.summary;

			const stats = item.createDiv({ cls: "arcadia-hub-repo-stats" });
			stats.createSpan({ text: `${s.openIssues} open issue${s.openIssues === 1 ? "" : "s"}` });
			stats.createSpan({ text: `${s.openPRs} open PR${s.openPRs === 1 ? "" : "s"}` });
			if (s.pushedAt) stats.createSpan({ text: `pushed ${formatRelativeDate(s.pushedAt)}` });

			if (s.latest) {
				const latest = item.createDiv({ cls: "arcadia-hub-overview-latest" });
				latest.createSpan({
					text: `Latest ${s.latest.isPullRequest ? "PR" : "issue"}: `,
					cls: "arcadia-hub-muted",
				});
				const link = latest.createEl("a", {
					text: `#${s.latest.number} ${s.latest.title}`,
					cls: "arcadia-hub-link",
					href: s.latest.url,
				});
				const url = s.latest.url;
				link.addEventListener("click", (e) => {
					e.preventDefault();
					window.open(url, "_blank");
				});
				latest.createSpan({
					text: ` · updated ${formatRelativeDate(s.latest.updatedAt)}`,
					cls: "arcadia-hub-muted",
				});
			}
		}
	}
}
