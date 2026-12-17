# Arcadia Hub

Arcadia Hub puts your GitHub workflow inside Obsidian. Browse repositories, triage issues, and review pull requests from a sidebar panel, then turn any note into a GitHub issue without leaving your vault. If your project notes and your project code live in different windows, this plugin closes the gap.

![Arcadia Hub](docs/screenshot.png)

![Version](https://img.shields.io/badge/version-1.1.0-blue)
![Obsidian](https://img.shields.io/badge/Obsidian-1.7.2+-purple)
![License](https://img.shields.io/badge/license-MIT-green)

> Desktop only.

## Features

| Feature | Free | Premium |
|---|---|---|
| Repository browser with active repo switching | Yes | Yes |
| Issues viewer with open/closed filter, label filter, and pagination | Yes | Yes |
| Pull request dashboard with state and review status | Yes | Yes |
| Create a GitHub issue from the current note | Yes | Yes |
| Auto-refresh on a configurable interval | Yes | Yes |
| Actions view: recent workflow runs for the active repo with status, branch, trigger, and a link to each run; filter by failed, running, or branch | No | Yes |
| Multi-repo overview: open issues, open pull requests, last push, and latest updated issue or PR across up to 20 repos you choose | No | Yes |
| Issue-to-note sync: import an issue or PR (title, body, labels, comments) as a note with frontmatter, and refresh it later | No | Yes |

The GitHub module above is free forever. Premium features appear as locked tabs and commands; opening one without a license shows which premium feature it is and how to unlock it.

### Premium features in detail

**Actions view.** The Actions tab lists the 30 most recent GitHub Actions workflow runs for the active repository: workflow name and run number, the commit or PR title, status or conclusion, branch, trigger event, who started it, and when. A summary line counts passed, failed, and running runs. Filter by failed or running runs, or by branch. Each run links to its page on GitHub.

**Multi-repo overview.** The Overview tab shows the repositories you choose (add them in the tab or in settings, up to 20): open issue count, open pull request count, last push, and the most recently updated issue or pull request with a link. Repositories are sorted by latest activity. Click a repository name to make it the active repo and jump to its issues.

**Issue-to-note sync.** Run "Import GitHub issue as note" and enter `#123`, `owner/repo#123`, or a GitHub issue or pull request URL, or press "Save as note" on an expanded issue in the Issues tab. The note gets frontmatter (`github_repo`, `github_issue`, `github_type`, `github_title`, `github_url`, `github_state`, `github_author`, `github_labels`, `github_assignees`, `github_comments`, `github_created`, `github_updated`, `github_synced`) and a synced block with the title, body, and every comment. "Refresh GitHub issue note" updates the open note; "Refresh all GitHub issue notes" updates every imported note. Refreshing replaces only the synced block and the `github_` frontmatter fields, so your own notes and other properties are kept. Importing an issue that already has a note refreshes that note instead of making a duplicate.

## Commands

| Command | Plan |
|---|---|
| Open hub | Free |
| View GitHub issues | Free |
| View pull requests | Free |
| Create issue from note | Free |
| View GitHub Actions runs | Premium |
| Open multi-repo overview | Premium |
| Import GitHub issue as note | Premium |
| Refresh GitHub issue note | Premium |
| Refresh all GitHub issue notes | Premium |

## Install

Community Plugins listing is pending review. Until it is approved, install with one of these methods:

### BRAT (recommended)

1. Install the [BRAT plugin](https://obsidian.md/plugins?id=obsidian42-brat) from Community Plugins
2. In BRAT settings, choose "Add beta plugin" and enter `Arcadia-Studio/obsidian-arcadia-hub`
3. Enable Arcadia Hub in Settings > Community plugins

### Manual install

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub release](https://github.com/Arcadia-Studio/obsidian-arcadia-hub/releases)
2. Create the folder `.obsidian/plugins/arcadia-hub/` in your vault and copy the three files into it
3. Reload Obsidian and enable Arcadia Hub in Settings > Community plugins

## Quick start

1. Generate a GitHub personal access token with `repo` scope at [github.com/settings/tokens](https://github.com/settings/tokens)
   (with a fine-grained token, grant Metadata read, Issues read and write, Pull requests read, and Actions read for the Premium Actions view)
2. Open Settings > Arcadia Hub and paste the token
3. Set your default repository in `owner/repo` format
4. Open the hub from the ribbon icon (git branch) or the "Open hub" command

From there: the Issues tab lists open issues with label filtering and pagination, the PRs tab shows pull request state and review status, and the Repos tab lets you switch the active repository. With Premium, the Actions and Overview tabs unlock. Run "Create issue from note" in any note to open a pre-filled issue form (selected text becomes the body; with no selection, the full note is used).

## Settings

| Setting | Description | Default |
|---|---|---|
| Personal access token | GitHub token with `repo` scope. Stored locally in this vault's plugin settings and masked in the UI. | empty |
| Default repository | Repository shown on open, in `owner/repo` format | empty |
| Show closed issues | Include closed issues in the issues list | off |
| Issues per page | Number of issues loaded per page (1 to 100) | 25 |
| Auto-refresh interval | Minutes between automatic refreshes; 0 disables | 0 |
| Overview repositories | Premium: repositories in the multi-repo overview, one `owner/repo` per line (up to 20) | empty |
| Issue notes folder | Premium: folder for imported issue notes; empty means the vault root | GitHub issues |
| License key | Premium license key with a validate button | empty |

## Pricing

The GitHub module is free, with no account beyond your own GitHub token. Premium (Actions view, multi-repo overview, issue-to-note sync) is a subscription from [arcadia-studio.lemonsqueezy.com](https://arcadia-studio.lemonsqueezy.com). If the subscription ends, the premium features lock again and everything free keeps working; notes you already imported stay in your vault.

To activate: Settings > Arcadia Hub > License key > Validate, or enter the key in the dialog that opens from any premium feature. Keys are checked against the Lemon Squeezy API, must belong to Arcadia Hub, and are rechecked once a day. If the license server cannot be reached, a previously validated license keeps working for up to 14 days.

## Network use and privacy

- GitHub calls go only to the GitHub REST API (`api.github.com`), authenticated with your own personal access token. The plugin reads repositories, issues, comments, pull requests, and Actions workflow runs, and creates issues when you ask it to. Your token is sent only to GitHub and stored only in your vault's plugin settings.
- License checks call the Lemon Squeezy API (`api.lemonsqueezy.com`) and send only the license key.
- No telemetry, no analytics, no other network calls.

## Support

Questions, bugs, feature requests: [open an issue](https://github.com/Arcadia-Studio/obsidian-arcadia-hub/issues) or email arcadiastudio77@gmail.com.

## License

The plugin code is MIT licensed. See [LICENSE](LICENSE).
