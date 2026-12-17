import { Component } from "obsidian";
import type ArcadiaHubPlugin from "../main";
import { GitHubRepo } from "../types";

export class ReposView {
	private plugin: ArcadiaHubPlugin;
	private containerEl: HTMLElement;
	private component: Component;
	private repos: GitHubRepo[] = [];
	/** Wrapper this view renders into, so a late response never draws over another tab. */
	private listEl: HTMLElement | null = null;

	constructor(plugin: ArcadiaHubPlugin, containerEl: HTMLElement, component: Component) {
		this.plugin = plugin;
		this.containerEl = containerEl;
		this.component = component;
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

		const listEl = this.containerEl.createDiv({ cls: "arcadia-hub-repo-list" });
		this.listEl = listEl;
		listEl.createDiv({ cls: "arcadia-hub-loading", text: "Loading repositories..." });

		try {
			const repos = await this.plugin.githubAPI.getRepos();
			if (this.listEl !== listEl || !listEl.isConnected) return;
			this.repos = repos;
			this.renderRepoList();
		} catch (err) {
			if (this.listEl !== listEl || !listEl.isConnected) return;
			listEl.empty();
			listEl.createEl("p", {
				text: `Error: ${(err as Error).message}`,
				cls: "arcadia-hub-error",
			});
		}
	}

	private renderRepoList(): void {
		const listEl = this.listEl;
		if (!listEl || !listEl.isConnected) return;
		listEl.empty();

		if (this.repos.length === 0) {
			listEl.createEl("p", {
				text: "No repositories found.",
				cls: "arcadia-hub-empty-state",
			});
			return;
		}

		const activeRepo = this.plugin.getActiveRepo();

		for (const repo of this.repos) {
			const isActive = repo.fullName === activeRepo;
			const item = listEl.createDiv({
				cls: `arcadia-hub-repo-item ${isActive ? "is-active" : ""}`,
			});

			const header = item.createDiv({ cls: "arcadia-hub-repo-header" });

			header.createSpan({
				text: repo.fullName,
				cls: "arcadia-hub-repo-name",
			});

			if (isActive) {
				header.createSpan({
					text: "Active",
					cls: "arcadia-hub-repo-active-badge",
				});
			}

			if (repo.description) {
				item.createEl("p", {
					text: repo.description,
					cls: "arcadia-hub-repo-desc",
				});
			}

			const stats = item.createDiv({ cls: "arcadia-hub-repo-stats" });

			stats.createSpan({
				text: `★ ${repo.stars}`,
				cls: "arcadia-hub-repo-stars",
			});

			stats.createSpan({
				text: `${repo.openIssues} issues`,
				cls: "arcadia-hub-repo-issues",
			});

			stats.createSpan({
				text: repo.defaultBranch,
				cls: "arcadia-hub-repo-branch",
			});

			const actions = item.createDiv({ cls: "arcadia-hub-repo-actions" });

			if (!isActive) {
				const setActiveBtn = actions.createEl("button", {
					text: "Set active",
					cls: "arcadia-hub-btn arcadia-hub-btn-small",
				});
				setActiveBtn.addEventListener("click", (e) => {
					e.stopPropagation();
					this.plugin.setActiveRepo(repo.fullName);
					this.renderRepoList();
				});
			}

			const openLink = actions.createEl("a", {
				text: "Open in GitHub",
				cls: "arcadia-hub-link",
				href: repo.url,
			});
			openLink.addEventListener("click", (e) => {
				e.preventDefault();
				window.open(repo.url, "_blank");
			});
		}
	}
}
