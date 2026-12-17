// Premium: import a GitHub issue (or pull request) into a note with
// frontmatter, and refresh it later without touching the user's own notes.

import { App, Modal, Notice, Setting, TFile, TFolder, normalizePath } from "obsidian";
import type ArcadiaHubPlugin from "./main";
import { GitHubComment, GitHubIssue } from "./types";

export const SYNC_START = "<!-- arcadia-hub:issue:start -->";
export const SYNC_END = "<!-- arcadia-hub:issue:end -->";
const USER_NOTES_HINT = "<!-- Your own notes go below this line. Refreshing the issue only replaces the synced block above. -->";

export interface IssueRef {
	repo: string;
	number: number;
}

const REPO_PART = "[A-Za-z0-9_.-]+";
const URL_REF = new RegExp(`^https?://github\\.com/(${REPO_PART})/(${REPO_PART})/(?:issues|pull)/(\\d+)(?:[/?#].*)?$`);
const SHORT_REF = new RegExp(`^(${REPO_PART})/(${REPO_PART})#(\\d+)$`);
const NUMBER_REF = /^#?(\d+)$/;

/**
 * Parses "#123" / "123" (in the default repo), "owner/repo#123", or a
 * github.com issue or pull request URL.
 */
export function parseIssueRef(input: string, defaultRepo: string): IssueRef | null {
	const value = input.trim();
	let match = URL_REF.exec(value);
	if (match) return { repo: `${match[1]}/${match[2]}`, number: parseInt(match[3], 10) };
	match = SHORT_REF.exec(value);
	if (match) return { repo: `${match[1]}/${match[2]}`, number: parseInt(match[3], 10) };
	match = NUMBER_REF.exec(value);
	if (match && defaultRepo) return { repo: defaultRepo, number: parseInt(match[1], 10) };
	return null;
}

/** Keeps synced text from closing the synced block early. */
function neutralizeMarkers(text: string): string {
	return text.replace(/<!--\s*arcadia-hub:/g, "<!-- arcadia-hub :");
}

function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

function isoDate(iso: string): string {
	return iso ? iso.slice(0, 10) : "";
}

/** File-name-safe title: drops characters that break paths or wiki links. */
function safeFileName(text: string): string {
	return oneLine(text.replace(/[\\/:*?"<>|#^[\]]/g, " ")).slice(0, 80).trim();
}

/** Builds the synced block (between the markers) for an issue and its comments. */
export function buildSyncedBlock(repo: string, issue: GitHubIssue, comments: GitHubComment[]): string {
	const kind = issue.isPullRequest ? "Pull request" : "Issue";
	const lines: string[] = [
		SYNC_START,
		`# ${neutralizeMarkers(oneLine(issue.title))}`,
		"",
		`${kind} [${repo}#${issue.number}](${issue.url}) · ${issue.state} · opened by @${issue.author} on ${isoDate(issue.createdAt)}`,
		"",
		issue.body.trim() ? neutralizeMarkers(issue.body.trim()) : "_No description provided._",
		"",
		`## Comments (${comments.length})`,
		"",
	];
	if (comments.length === 0) {
		lines.push("_No comments yet._", "");
	}
	for (const comment of comments) {
		lines.push(
			`### @${comment.author} · ${isoDate(comment.createdAt)}`,
			"",
			comment.body.trim() ? neutralizeMarkers(comment.body.trim()) : "_Empty comment._",
			"",
		);
	}
	lines.push(SYNC_END);
	return lines.join("\n");
}

export class IssueNoteSync {
	private plugin: ArcadiaHubPlugin;

	constructor(plugin: ArcadiaHubPlugin) {
		this.plugin = plugin;
	}

	private get app(): App {
		return this.plugin.app;
	}

	/** The repo and issue number a note was imported from, or null. */
	getIssueRef(file: TFile): IssueRef | null {
		if (file.extension !== "md") return null;
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
		if (!fm) return null;
		const repo = fm.github_repo;
		const num = typeof fm.github_issue === "number" ? fm.github_issue : parseInt(String(fm.github_issue ?? ""), 10);
		if (typeof repo !== "string" || !/^[^/\s]+\/[^/\s]+$/.test(repo.trim()) || !Number.isInteger(num) || num <= 0) {
			return null;
		}
		return { repo: repo.trim(), number: num };
	}

	/** Every note in the vault that was imported from a GitHub issue. */
	findAllIssueNotes(): TFile[] {
		return this.app.vault.getMarkdownFiles().filter((f) => this.getIssueRef(f) !== null);
	}

	findNote(ref: IssueRef): TFile | null {
		const repo = ref.repo.toLowerCase();
		for (const file of this.app.vault.getMarkdownFiles()) {
			const existing = this.getIssueRef(file);
			if (existing && existing.number === ref.number && existing.repo.toLowerCase() === repo) {
				return file;
			}
		}
		return null;
	}

	/**
	 * Imports an issue as a new note, or refreshes the existing note for that
	 * issue. Returns the note, or null when GitHub could not be read.
	 */
	async importIssue(ref: IssueRef): Promise<TFile | null> {
		const existing = this.findNote(ref);
		if (existing) {
			const ok = await this.refreshFile(existing, false);
			if (ok) new Notice(`Updated existing note for ${ref.repo}#${ref.number}.`);
			return ok ? existing : null;
		}

		let issue: GitHubIssue;
		let comments: GitHubComment[];
		try {
			[issue, comments] = await this.fetch(ref);
		} catch (err) {
			new Notice(`Could not import ${ref.repo}#${ref.number}: ${(err as Error).message}`);
			return null;
		}

		const folder = await this.ensureFolder(this.plugin.settings.issueNotesFolder);
		const repoName = ref.repo.split("/")[1];
		const baseName = safeFileName(`${repoName} ${ref.number} ${issue.title}`) || `${repoName} ${ref.number}`;
		const path = this.uniquePath(folder, baseName);

		const content = `${buildSyncedBlock(ref.repo, issue, comments)}\n\n${USER_NOTES_HINT}\n`;
		const file = await this.app.vault.create(path, content);
		await this.writeFrontmatter(file, ref, issue, comments);
		new Notice(`Imported ${ref.repo}#${ref.number} as a note.`);
		return file;
	}

	/** Re-fetches the issue behind a note and replaces only the synced block. */
	async refreshFile(file: TFile, notify: boolean): Promise<boolean> {
		const ref = this.getIssueRef(file);
		if (!ref) {
			if (notify) new Notice("This note was not imported from a GitHub issue.");
			return false;
		}

		let issue: GitHubIssue;
		let comments: GitHubComment[];
		try {
			[issue, comments] = await this.fetch(ref);
		} catch (err) {
			new Notice(`Could not refresh ${ref.repo}#${ref.number}: ${(err as Error).message}`);
			return false;
		}

		const block = buildSyncedBlock(ref.repo, issue, comments);
		await this.app.vault.process(file, (data) => {
			const start = data.indexOf(SYNC_START);
			const end = start >= 0 ? data.indexOf(SYNC_END, start) : -1;
			if (start >= 0 && end >= 0) {
				return data.slice(0, start) + block + data.slice(end + SYNC_END.length);
			}
			// The markers were removed by hand: keep everything and append a fresh block
			return `${data.replace(/\s*$/, "")}\n\n${block}\n`;
		});
		await this.writeFrontmatter(file, ref, issue, comments);
		if (notify) new Notice(`Refreshed ${ref.repo}#${ref.number}.`);
		return true;
	}

	async refreshAll(): Promise<void> {
		const files = this.findAllIssueNotes();
		if (files.length === 0) {
			new Notice("No GitHub issue notes found. Use \"Import GitHub issue as note\" first.");
			return;
		}
		new Notice(`Refreshing ${files.length} issue note${files.length === 1 ? "" : "s"}...`);
		let ok = 0;
		for (const file of files) {
			// Sequential on purpose: keeps well inside GitHub's rate limits
			if (await this.refreshFile(file, false)) ok++;
		}
		const failed = files.length - ok;
		new Notice(`Refreshed ${ok} issue note${ok === 1 ? "" : "s"}${failed ? `, ${failed} failed` : ""}.`);
	}

	private async fetch(ref: IssueRef): Promise<[GitHubIssue, GitHubComment[]]> {
		const api = this.plugin.githubAPI;
		return Promise.all([
			api.getIssueFresh(ref.repo, ref.number),
			api.getIssueComments(ref.repo, ref.number),
		]);
	}

	private async writeFrontmatter(
		file: TFile,
		ref: IssueRef,
		issue: GitHubIssue,
		comments: GitHubComment[]
	): Promise<void> {
		await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
			fm.github_repo = ref.repo;
			fm.github_issue = ref.number;
			fm.github_type = issue.isPullRequest ? "pull_request" : "issue";
			fm.github_title = oneLine(issue.title);
			fm.github_url = issue.url;
			fm.github_state = issue.state;
			fm.github_author = issue.author;
			fm.github_labels = issue.labels.map((l) => l.name);
			fm.github_assignees = issue.assignees;
			fm.github_comments = comments.length;
			fm.github_created = issue.createdAt;
			fm.github_updated = issue.updatedAt;
			fm.github_synced = new Date().toISOString();
		});
	}

	/** Creates the folder (and any parents) if needed; returns its normalized path ("" for the vault root). */
	private async ensureFolder(folderSetting: string): Promise<string> {
		const trimmed = folderSetting.trim().replace(/^\/+|\/+$/g, "");
		if (!trimmed) return "";
		const folder = normalizePath(trimmed);
		let current = "";
		for (const part of folder.split("/")) {
			current = current ? `${current}/${part}` : part;
			const existing = this.app.vault.getAbstractFileByPath(current);
			if (!existing) {
				await this.app.vault.createFolder(current);
			} else if (!(existing instanceof TFolder)) {
				throw new Error(`"${current}" exists and is not a folder.`);
			}
		}
		return folder;
	}

	private uniquePath(folder: string, baseName: string): string {
		const prefix = folder ? `${folder}/` : "";
		let path = normalizePath(`${prefix}${baseName}.md`);
		for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++) {
			path = normalizePath(`${prefix}${baseName} (${i}).md`);
		}
		return path;
	}
}

/** Asks for an issue reference and imports it. */
export class ImportIssueModal extends Modal {
	private plugin: ArcadiaHubPlugin;
	private value = "";
	private busy = false;

	constructor(app: App, plugin: ArcadiaHubPlugin) {
		super(app);
		this.plugin = plugin;
	}

	onOpen(): void {
		const { contentEl } = this;
		new Setting(contentEl).setName("Import GitHub issue as note").setHeading();

		const activeRepo = this.plugin.getActiveRepo();
		contentEl.createEl("p", {
			text: activeRepo
				? `Enter an issue or pull request number from ${activeRepo}, an owner/repo#number reference, or a GitHub URL.`
				: "Enter an owner/repo#number reference or a GitHub issue or pull request URL.",
			cls: "setting-item-description",
		});

		const feedbackEl = contentEl.createEl("p", { cls: "arcadia-hub-error" });

		new Setting(contentEl)
			.setName("Issue")
			.addText((text) => {
				text
					.setPlaceholder(activeRepo ? "#123" : "Owner/repo#123")
					.onChange((v) => { this.value = v; });
				text.inputEl.addEventListener("keydown", (e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						void this.submit(feedbackEl);
					}
				});
				window.setTimeout(() => text.inputEl.focus(), 0);
			});

		new Setting(contentEl).addButton((btn) =>
			btn
				.setButtonText("Import")
				.setCta()
				.onClick(() => { void this.submit(feedbackEl); })
		);

		contentEl.createEl("p", {
			text: `Notes are saved in "${this.plugin.settings.issueNotesFolder || "the vault root"}". Run "Refresh GitHub issue note" later to pull new comments; your own notes below the synced block are kept.`,
			cls: "setting-item-description",
		});
	}

	private async submit(feedbackEl: HTMLElement): Promise<void> {
		if (this.busy) return;
		const ref = parseIssueRef(this.value, this.plugin.getActiveRepo());
		if (!ref) {
			feedbackEl.setText("Could not read that reference. Try #123, owner/repo#123, or a github.com issue URL.");
			return;
		}
		this.busy = true;
		feedbackEl.setText("Importing...");
		try {
			const file = await this.plugin.issueNotes.importIssue(ref);
			if (file) {
				this.close();
				await this.plugin.openFile(file);
			} else {
				feedbackEl.setText("Import failed. See the notice for details.");
			}
		} catch (err) {
			feedbackEl.setText(`Import failed: ${(err as Error).message}`);
		} finally {
			this.busy = false;
		}
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
