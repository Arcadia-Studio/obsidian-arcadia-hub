// Premium: recent GitHub Actions workflow runs for the active repository.

import { Component } from "obsidian";
import type ArcadiaHubPlugin from "../main";
import { GitHubWorkflowRun } from "../types";
import { formatRelativeDate } from "../utils";

type RunFilter = "all" | "failed" | "running";
type RunOutcome = "success" | "failure" | "running" | "neutral";

const RUNS_TO_LOAD = 30;
const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure", "action_required"]);

export function runOutcome(run: GitHubWorkflowRun): RunOutcome {
	if (run.status !== "completed") return "running";
	if (run.conclusion === "success") return "success";
	if (run.conclusion && FAILED_CONCLUSIONS.has(run.conclusion)) return "failure";
	return "neutral";
}

function outcomeLabel(run: GitHubWorkflowRun): string {
	if (run.status !== "completed") return run.status.replace(/_/g, " ");
	return (run.conclusion ?? "completed").replace(/_/g, " ");
}

export class ActionsView {
	private plugin: ArcadiaHubPlugin;
	private containerEl: HTMLElement;
	private component: Component;
	private runs: GitHubWorkflowRun[] = [];
	private filter: RunFilter = "all";
	private branchFilter = "";
	/** Incremented per load so a slow, superseded response is discarded. */
	private loadToken = 0;
	private listEl: HTMLElement | null = null;
	private summaryEl: HTMLElement | null = null;

	constructor(plugin: ArcadiaHubPlugin, containerEl: HTMLElement, component: Component) {
		this.plugin = plugin;
		this.containerEl = containerEl;
		this.component = component;
	}

	async render(): Promise<void> {
		this.containerEl.empty();

		const repo = this.plugin.getActiveRepo();
		if (!repo) {
			this.containerEl.createEl("p", {
				text: "No repository configured. Set a default repo in settings or pick one in the Repos tab.",
				cls: "arcadia-hub-empty-state",
			});
			return;
		}

		const filterBar = this.containerEl.createDiv({ cls: "arcadia-hub-filter-bar" });
		const toggle = filterBar.createDiv({ cls: "arcadia-hub-state-toggle" });
		const filters: Array<{ label: string; value: RunFilter }> = [
			{ label: "All", value: "all" },
			{ label: "Failed", value: "failed" },
			{ label: "Running", value: "running" },
		];
		for (const f of filters) {
			const btn = toggle.createEl("button", {
				text: f.label,
				cls: `arcadia-hub-toggle-btn ${this.filter === f.value ? "is-active" : ""}`,
			});
			btn.addEventListener("click", () => {
				this.filter = f.value;
				toggle.querySelectorAll(".arcadia-hub-toggle-btn").forEach((b) => b.removeClass("is-active"));
				btn.addClass("is-active");
				this.renderRuns();
			});
		}

		const branchInput = filterBar.createEl("input", {
			type: "text",
			placeholder: "Filter by branch...",
			cls: "arcadia-hub-label-filter",
		});
		branchInput.value = this.branchFilter;
		branchInput.addEventListener("input", () => {
			this.branchFilter = branchInput.value.trim().toLowerCase();
			this.renderRuns();
		});

		this.summaryEl = this.containerEl.createDiv({ cls: "arcadia-hub-muted arcadia-hub-summary" });
		const listEl = this.containerEl.createDiv({ cls: "arcadia-hub-run-list" });
		this.listEl = listEl;

		const token = ++this.loadToken;
		listEl.createDiv({ cls: "arcadia-hub-loading", text: "Loading workflow runs..." });
		try {
			const runs = await this.plugin.githubAPI.getWorkflowRuns(repo, RUNS_TO_LOAD);
			if (token !== this.loadToken || !listEl.isConnected) return;
			this.runs = runs;
			this.renderRuns();
		} catch (err) {
			if (token !== this.loadToken || !listEl.isConnected) return;
			listEl.empty();
			listEl.createEl("p", {
				text: `Error: ${(err as Error).message}`,
				cls: "arcadia-hub-error",
			});
		}
	}

	private renderRuns(): void {
		const listEl = this.listEl;
		if (!listEl || !listEl.isConnected) return;
		listEl.empty();

		if (this.summaryEl) {
			const counts = { success: 0, failure: 0, running: 0, neutral: 0 };
			for (const run of this.runs) counts[runOutcome(run)]++;
			this.summaryEl.setText(
				this.runs.length === 0
					? ""
					: `Last ${this.runs.length} runs: ${counts.success} passed, ${counts.failure} failed, ${counts.running} running`
			);
		}

		const filtered = this.runs.filter((run) => {
			const outcome = runOutcome(run);
			if (this.filter === "failed" && outcome !== "failure") return false;
			if (this.filter === "running" && outcome !== "running") return false;
			if (this.branchFilter && !run.branch.toLowerCase().includes(this.branchFilter)) return false;
			return true;
		});

		if (filtered.length === 0) {
			listEl.createEl("p", {
				text: this.runs.length === 0
					? "No workflow runs found. This repository may not use GitHub Actions."
					: "No runs match the current filter.",
				cls: "arcadia-hub-empty-state",
			});
			return;
		}

		for (const run of filtered) {
			const outcome = runOutcome(run);
			const item = listEl.createDiv({ cls: `arcadia-hub-run-item arcadia-hub-run-${outcome}` });

			const header = item.createDiv({ cls: "arcadia-hub-run-header" });
			header.createSpan({
				text: outcomeLabel(run),
				cls: `arcadia-hub-run-status arcadia-hub-run-status-${outcome}`,
			});
			header.createSpan({
				text: `${run.workflowName} #${run.runNumber}`,
				cls: "arcadia-hub-run-name",
			});

			if (run.title) {
				item.createDiv({ text: run.title, cls: "arcadia-hub-run-title" });
			}

			const meta = item.createDiv({ cls: "arcadia-hub-pr-meta" });
			if (run.branch) {
				meta.createSpan({ text: run.branch, cls: "arcadia-hub-pr-branch" });
			}
			meta.createSpan({ text: run.event.replace(/_/g, " "), cls: "arcadia-hub-date" });
			meta.createSpan({ text: `by ${run.actor}`, cls: "arcadia-hub-date" });
			meta.createSpan({ text: formatRelativeDate(run.createdAt), cls: "arcadia-hub-date" });

			const openLink = meta.createEl("a", {
				text: "Open in GitHub",
				cls: "arcadia-hub-link",
				href: run.url,
			});
			openLink.addEventListener("click", (e) => {
				e.preventDefault();
				window.open(run.url, "_blank");
			});
		}
	}
}
