# Projects Minimizer: unload unused projects, load them on demand

## Wording in the UI (agreed after the first preview)

| Term in this document | Shown to the user |
|---|---|
| Loaded / Unloaded | Ready to use / Archived |
| Clean | Remove rebuildable files |
| Unload to PC | Archive on this PC |
| Unload to GitHub | Archive to GitHub |
| Load | Restore |

The folder script is `restore.cmd`. Each button has a short explanation on hover and keyboard focus.
"Leave alone" was replaced by Block / Unblock on every project, see below.

## Uncommitted changes (requested by the user)

- Projects with uncommitted files are tagged in the list, with the number of files, unpushed commits and stashes.
- **Commit first (replaces the confirmation to keep them):** while a project has uncommitted files, emptying its folder and both kinds of archive are unavailable, with a tooltip that says to commit. **Remove rebuildable files** and **Delete completely** stay available. The engine checks this on fresh data. Blocked projects stay fully frozen.
- **Commit all changes:** asks for a message and commits to the current branch. It never pushes and skips git hooks. Left out: key and `.env` files that git does not ignore, rebuildable folders, and other git folders inside. The project stays uncommitted while any of these remain, and the program says which. Refused during a merge with conflicts and without a branch.
- **Check again** re-reads the project after the user has committed by hand.
- **Several projects:** **Commit changes** walks through the selected ones that have uncommitted files, one by one. Each has its own list and message, and can be committed or skipped. Cancel stops the walk; commits already made stay.
- Ignored files are still kept on this PC and put back by a restore. Archives made earlier with uncommitted files restore as before.

Approaches considered: keeping the confirmation beside the commit button (rejected: the user wants a commit first), and committing key files too (rejected: they would stay in history).

## Progress window (requested by the user)

- Opens when an operation starts: a progress bar for all of it, the current project, operation and step, and a list of every project with its status (waiting, running, done, failed, cancelled).
- It never closes by itself. **Close** hides it and the work goes on. The status box under the list, with its own bar, opens it again until **Dismiss**.
- Waiting operations can be cancelled, one or all, and a package rebuild can be stopped. Other started operations can't be cancelled, so files are never left half moved.
- While commits are confirmed one by one, it opens after the last dialog.

## Description and technologies (requested by the user)

- A project's page shows the description from its own metadata (`package.json`, `pyproject.toml`, `Cargo.toml`, `pom.xml`, `.csproj`), from the file nearest the top. Without one, nothing is shown.
- Technology tags come from the same files and their dependencies. The list is fixed, in `src/about.mjs`.
- Both are saved with an archive, so archived projects keep them.
- Operations on projects already read work while the others are still being read.

## Finding old, recent, own and other people's projects (requested by the user)

- **Last used** filter: any time, last 30 days, over 3, 6 or 12 months ago. The date is the newest change to the project's own files, not counting rebuildable folders or git's internal files. It is kept when a project is archived.
- **Owner** filter: all, mine, not mine, no owner. "Mine" follows **My git accounts**. "No owner" means no git, or a git with no online repo connected. This does not change blocking: such projects still start unblocked, except in the no-upload folders.
- Sorting adds "Recently used first" and "Longest unused first".
- Filters combine with the tabs and search, and the tab counts follow them. The selection bar says how many selected projects are not shown.
- The top of the page says how many projects were not used for over 6 months and how much space they take, with a button that lists them.

## Platform and name (decided by the user)

- Name: **Projects Manager**. Desktop app built with Electron, Windows first. Mac and Linux may follow, so system-specific code stays in one place.
- This replaces the local web server and `start.cmd` described below: the page talks to the engine through Electron. Archives are `.tar.zst` made with Node, not `tar.exe`.

## Rebuilding packages from the program (requested by the user)

- After a restore, or after removing rebuildable files, the project offers **Rebuild packages** next to the message, in its row, and for several selected projects. It never starts by itself, because install commands can run scripts from the project.
- The command is chosen by the engine from a fixed list, based on files in the project: `npm ci` / `npm install`, `pnpm install`, `yarn install`, `dotnet restore`, or creating `.venv` and running `pip install -r requirements.txt`. The page can only send a project id, never a command. The exact command is always shown.
- A project with several parts (for example backend and frontend) runs one command per part, in the matching folder.
- If the needed tool is not installed, say which one. On failure, show the command's output and offer Try again. The user can stop a running rebuild, which also ends its child processes.
- Blocked projects can't be rebuilt. Rebuilds use the same one-at-a-time queue.
- `npm ci` is preferred when a lock file exists, so the rebuild does not change project files.
- `restore.cmd` asks "Rebuild packages now? (Y/N)" after a restore.

## Simpler states and working on several projects (requested by the user)

- "Needs your decision" is removed. Tabs are All, Unblocked, Blocked, Archived. Projects without git and "No GitHub upload" projects still have nothing preselected.
- "Work code" is shown as **No GitHub upload**. The rule is unchanged.
- **Several at once:** select projects, then Free up space, Restore, Block or Unblock. The dialog lists what happens to each project and which are skipped and why. "Suggested option for each" skips projects the user must choose for personally. A project with a key file in its git history can go to GitHub only on its own, with its own confirmation.
- **Queue:** all operations run one at a time. A failure leaves that project unchanged and the rest continue. Waiting ones can be cancelled. A new archive repo is created once per batch. Block state is checked again when each job starts.
- **Block freezes everything (user decision):** any project can be blocked, archived or not. While blocked, nothing can be removed, archived, uploaded or restored. `restore.cmd` refuses too and says to unblock the project in the UI. Blocking never touches the archive itself. The block stays until the user unblocks. The Unblocked and Blocked tabs cover all projects, and Archived shows both kinds.

## Blocking projects (requested by the user)

- Every project can be blocked or unblocked. A blocked project is still listed and sized, but no operation may run on it, including restore. The engine enforces this for the UI and for `restore.cmd`.
- Settings hold **My git accounts** (host and owner, any git host). The first value comes from the signed-in `gh` account.
- **Blocked by default:** a project whose main remote (`origin`) is outside that list. Extra remotes, such as a fork's `upstream`, don't count. For a folder without its own git, any git inside it counts. Also blocked, work code without a remote. Matching uses whole path parts, so `github.com/ann` does not match `github.com/anna`.
- Other projects with no git or no remote are not blocked, because they belong to no other account.
- The user's own Block / Unblock choice for a project overrides the default and survives rescans and list changes.
- Unblocking work code does not lift the ban on uploading it to the user's GitHub.

This replaces "Leave alone" and the "Someone else's repo" flag used elsewhere in this document.

## Added after the first preview: use the project's own git

Requested by the user as the option they expect to use most. Archiving stays available.

**Option:** empty the folder and restore it from the project's existing remote, on any git host. Allowed for work code, since it only returns to its own git. The tool never commits or pushes.

**Before deleting anything**
1. Clone from the live remote into a temporary folder. This proves access and avoids trusting stale local tracking data.
2. Save on this PC, in `_archive-store\extras\<project>\`, everything the clone lacks: a git bundle of unpushed commits, local branches, tags and stashes; the index, local git config and hooks; and every non-rebuildable file that is missing or different, including ignored files such as `.env`.
3. Apply those extras to the clone and compare it with the original: all refs, stashes, `git status` and every file hash. Any mismatch stops the operation.
4. Re-check the original, then use the same rename, placeholder and delete steps as an archive.

**Restore:** clone, check that the recorded commits still exist, apply the extras, verify, move into place. If the remote is gone or was rewritten, stop with a clear message and keep the extras.

**Not available** when there is no remote or the project shares git data with a worktree outside its folder. Submodules and Git LFS must pass the same comparison or the option is refused.

**Risk shown in the UI:** for work code and other people's repos, restoring depends on keeping access.

**UI:** one "Free up space" button opens all four choices with the space each frees, and unavailable ones say why. Suggested order: own git, Archive to GitHub, Archive on this PC, Remove rebuildable files. For someone else's repo, own git is offered but not suggested. Projects that need a decision have nothing preselected.

**Tests:** round trip with unpushed commits on several branches, stashes, staged, untracked and ignored files, and line-ending conversion; stale tracking refs; no access; rewritten remote.

## Context

`D:\Work` takes about 9.1 GB. A scan showed about 8.2 GB is rebuildable (`node_modules` 4.0, `bin` 2.7, `obj` 0.7, `.venv` 0.3, ...) and only about 0.9 GB is source plus `.git`. The goal is to free that space without losing anything, bring projects back only when needed, and never expose them publicly.

Several projects have no remote, unpushed commits or uncommitted files. Some remotes belong to other people, and some of the user's own are public. So "delete and re-clone from the existing remote" is not safe.

## Decided by the user

- A visual UI and per-folder scripts, built together.
- **The UI can both archive and load (unarchive).** Folder scripts can only load.
- **Projects without git:** the user decides for each one: Clean, Unload to GitHub, Unload to PC, or Leave alone. The tool preselects nothing and lists them under "Needs decision".
- **Archive repo:** the user chooses it. See "Choosing the GitHub repo".
- An unloaded project stays in place as a nearly empty folder.
- Company code (`Develop/Opinov`, `Develop/OnePoint.Portal`) is flagged in the UI. The user picks per project: **Clean only**, or **Archive on this PC** at maximum compression.
- `.env` and key files stay on this PC.
- GitHub storage is private by default. A public repo is allowed only when the user explicitly chooses it.

## Approach

**Recommended:** pack each project's exact state (source, full `.git`, stashes, uncommitted and untracked files) into one `.tar.xz`. Upload it as a release file in the GitHub repo the user chose. Company projects use the same archive format, stored locally.

- One mechanism serves both destinations and restores the exact state. Existing repos and remotes are never touched.
- **Trade-off:** archived code can't be browsed file by file on GitHub.
- The alternative, one private repo per project with normal pushes, is browsable. But it adds dozens of repos and needs extra handling for stashes, uncommitted work and nested repos.

**Stack (my call):** Node 24 with no npm dependencies, a local web page, and the already installed `gh` and Windows `tar.exe` (has xz support).

## What the user sees

`start.cmd` opens a page on `127.0.0.1`:

```
D:\Work   9.1 GB   can free 8.2 GB          [Rescan] [Add folder]
Filter: [All] [Loaded] [Unloaded] [Needs decision]
--------------------------------------------------------------------
FitLeveler     939 MB  last used Jun 2026  1 uncommitted
                              [Clean] [Unload to GitHub] [Unload to PC]
Opinov/EndToEndPlatform   WORK CODE  17 unpushed
                              [Clean] [Unload to PC]
btf-25         NO GIT, needs decision
               [Clean] [Unload to GitHub] [Unload to PC] [Leave alone]
my-next-app    unloaded, on GitHub                           [Load]
```

An unloaded folder contains only `restore.cmd` (double-click to restore) and `ARCHIVED.txt` (date, location, instructions).

- **Clean:** removes rebuildable folders only.
- **Unload:** shows exactly what will be removed, asks for confirmation, then shows progress.
- **Load:** restores the project, then shows the likely rebuild command, such as `npm install`. It does not run it.

## Choosing the GitHub repo

- On the first Unload to GitHub, the UI asks for a repo: **create new** (the user types the name, `projects-archive` is only a suggestion, private is preselected) or **pick an existing one**.
- The choice becomes the default. It can be changed in Settings, or for a single project in the unload dialog. Each project remembers which repo holds its archive.
- Choosing a public repo shows a clear warning that anyone can download the full code and git history, and needs a separate confirmation. Uploads with a key file in git history are blocked for public repos.
- Visibility is checked before every upload. If a repo chosen as private has become public, the upload stops and asks.

## Rules

**Finding projects**
- A git root is a project. Otherwise it is the topmost folder with a manifest (`package.json`, `.sln`, `.csproj`, `pyproject.toml`, `requirements.txt`). Other folders can be added by hand.
- This tool and its archive store are excluded.
- A main repo with a linked worktree outside its folder (`InvestTracker`, `testReactTask`) is Clean only in this version, as is the worktree. The UI says why.

**Flags**
- `WORK CODE`: a non-GitHub remote, or located under a configured work path (initially `D:\Work\Develop`, which also catches Opinov folders without git). GitHub upload is blocked in the engine, not just hidden. The user can change the flag.
- `SOMEONE ELSE'S REPO`: a GitHub owner other than the user. Information only.

**Rebuildable folders**
- Removed only with supporting evidence: `node_modules` beside `package.json`, `bin`/`obj` beside a project file, `.venv` containing `pyvenv.cfg`. `.next`, `.angular`, `.vs`, `dist` and `build` must be git-ignored.
- Never removed if they contain git-tracked files. Generic names such as `packages` are kept and archived unless they are git-ignored NuGet output.
- A key or `.env` file found only inside such a folder blocks its removal and is shown.

**Secrets**
- For GitHub archives, `.env*` (except examples), `*.pem`, `*.pfx`, `*.key` and `secrets.json` are left out and copied to `D:\Work\_archive-store\secrets\<project>\`. They return to their original places on load.
- If such a file is already in git history, it would travel inside `.git`. The UI warns and requires explicit confirmation.
- Local archives include everything, since they stay on this PC.

**Local store:** one folder on this PC, `D:\Work\_archive-store` by default. The location can be changed in Settings before the first unload.

- `secrets\<project>\`: `.env` and key files of projects unloaded to GitHub
- `archives\<project>\`: compressed projects unloaded to this PC
- `registry.json`: what is stored where

The UI shows this path, has an "Open folder" button, and states that these files exist only on this disk.

## Unload sequence

Any failure before step 6 leaves the project untouched.

1. Hash every file to be kept and check free disk space.
2. Create the archive in staging, extract it to a temporary folder, and compare all hashes.
3. Store it. For GitHub: confirm the repo's visibility still matches the user's choice, upload, download it back, and compare the hash. Files over GitHub's 2 GB limit are refused with a suggestion to use local storage.
4. Copy secrets to the store and verify them.
5. Re-hash the project. Stop if anything changed meanwhile.
6. Rename the folder aside. This fails safely if an editor or process has it open.
7. Create the small folder with `restore.cmd` and `ARCHIVED.txt`, and save the registry.
8. Delete the renamed copy without following links or junctions.

Load runs in reverse: fetch, verify hash, extract to staging, compare, restore secrets, move into place, remove the placeholder files. It refuses to overwrite unexpected files. Archives are kept after loading and are never deleted automatically. An interrupted operation is detected at startup and offered for recovery.

## Files to create in `D:\Work\Mini-Saas\projects-minmizer`

- `start.cmd`, `package.json`, `README.md`, `config.json` (root, work paths, archive repo, store path)
- `src/scan.mjs`: discovery, sizes, git state, flags
- `src/rebuildable.mjs`, `src/secrets.mjs`: the removal and secret rules
- `src/archive.mjs`: pack, extract, hash comparison
- `src/stores/local.mjs`, `src/stores/github.mjs`: same put/get interface; GitHub goes through `gh`
- `src/operations.mjs`: clean, unload, load, recovery
- `src/registry.mjs`: atomic writes; each GitHub release also carries its own project details, so the list can be rebuilt if this PC's copy is lost
- `src/server.mjs`, `public/`: the UI. Listens on localhost only, with a per-session token and Origin check on every action
- `src/cli.mjs`: `load` and `list` only, used by `restore.cmd`
- `docs/superpowers/specs/2026-12-27-projects-minimizer-design.md`: this design
- `test/`

## Build order

1. **UI first (user request).** Build the real page in `public/` as a clickable version on sample data modelled on the scan. It covers the project list, filters, work-code and no-git decisions, repo choice (new or existing, private or public), settings, unload confirmation, progress, error, unloaded and load states. Buttons only simulate actions. Open it for the user, then **stop until they approve the look and flow**. The approved page is kept and connected in step 5.
2. Scan and rules, test-first, checked read-only against `D:\Work`.
3. Archive, local store, and clean/unload/load, on fixture projects only.
4. GitHub store. Ask the user which repo name to use for the real upload test before creating anything on their account.
5. Connect the approved UI to the engine, and add the folder scripts.
6. End-to-end verification and README.

Building the tool does not unload or clean any real project. The user does that in the UI.

## Verification

- **Automated (`node --test`, independent test files in parallel, fixtures in temp folders):**
  - Exact round trip with a stash, staged, uncommitted and untracked files, several branches, empty folders, long and non-English paths.
  - Junction targets survive deletion, and tracked `bin` or `packages` folders are kept.
  - Failures injected at every unload step leave the original or a verified archive.
  - Work code can't reach GitHub, a public repo is refused without its separate confirmation, a no-git project is never acted on without a choice, and archiving is impossible from the CLI.
- **Real scan:** compare results with the measured totals above and confirm Opinov and OnePoint are flagged. No changes made.
- **Real GitHub round trip:** use a small fixture, then confirm that the repo has the chosen visibility and the hashes match.
- **UI in a browser (Playwright):** unload a copy of a real project from a temporary root. Load it once with the UI and once with `restore.cmd`, comparing hashes and `git status` each time.

## Delete completely, Open in Explorer, loading

- **Delete completely** is the last option in "Free up space", never suggested, and only for one project at a time. The dialog lists what exists only on this PC, and the user types the project name. The engine checks the name again, and refuses if new unsaved work appeared since the list was loaded. Blocked and linked projects can't be deleted. It does not use the Recycle Bin. Archives made earlier stay in the store.
- **Open in Explorer** works for every listed project, also blocked and archived ones, because it changes nothing.
- While projects are being read, a spinner replaces everything below the folder line.
- **Uncommitted changes** filter: Any, With, Without. With and Without show only projects that have git and are still in their folders.
- **First start:** nothing is scanned until the user picks the projects folder on a welcome screen. A saved folder that no longer exists brings the same screen back with an explanation, and is never created anew.
- **Unavailable GitHub repo:** the repo is checked before any other work. Missing, read-only, empty and unreachable repos each get their own message, and the project stays untouched. If the usual repo is gone, the dialog says so instead of quietly preselecting another one. Archived projects link to their release page, because archives are not in the repo's file list.
- **Default GitHub repo:** saved in `registry.json` in the local store, so it survives a start with new settings. The dialog shows only the default and a "Choose another repo" link. Another repo is used once, unless "Make this my default repo" is ticked. It can be changed in Settings.
- **Errors:** a bar that stays at the top of the window shows every error. Each can be closed. Two or more are shown as a count with the latest one, "Show all" and "Close all". A failed project also keeps its message in the list, and closing one closes both.
- **Success messages** close by themselves after 30 seconds. While the mouse or keyboard focus is on one it stays, and it closes 3 seconds after they leave. Coming back starts the 3 seconds again. Errors don't. After cleaning, "Rebuild packages" stays available on the project.
- **GitHub archives after a restore** (replaces "archives are kept" for GitHub): once every file is checked and back in the folder, the release and its tag are deleted. If that fails, the project stays restored, the user is told, and it is tried again at the next scan or restore. Archives on this PC are still kept.
- **Fresh data:** a project is read again when its details or "Free up space" are opened. A `node_modules` without a `package.json` next to it is kept whole, and the details say why.
- **Archive names:** `<project path>-<time>-<GUID>`, a new GUID for every archive, so projects with similar names and repeated archives never clash. On GitHub the release title is the project path with the first 8 characters of the GUID. Older archives keep their names and restore as before.
- **Own git, second version** (replaces "use the project's own git" above; the user's idea): `.git` stays in the folder. The project switches to a new branch without history, `emptied-by-projects-manager`, which holds only the note and the restore script. The note names the previous branch. Files git doesn't have go to `extras/`. Restoring reads the files from `.git`, checks each one, puts them back, and only then switches HEAD and the staged state back. So no network or access to the remote is needed, a project without a remote can use it, and uncommitted files must be committed first. Trade-off: the git history keeps its disk space (429 MB for all 44 repos in `D:\Work`). A hidden reference protects staged files and detached commits from git's clean-up meanwhile.
- **Time stamps after every restore:** git is asked to refresh the time stamps it keeps for each file. Without this, editors can show all restored files as changed.

## Startup window, Delete, editors, rebuildable filter (requested by the user)

- **First start** is centred, with its own drawing and fonts (Bricolage Grotesque and Figtree, bundled in `public/fonts`). Other screens keep Segoe UI.
- **Delete** is a row on every project page and no longer part of "Free up space". It is turned off, with the reason, for blocked, archived, shared-git and unreadable projects. The name is still typed to confirm.
- **Open in editor:** editors found on this PC (Windows only for now) can be chosen in Settings, VS Code first. The page sends only a project id; the program picks the path and starts it without a shell.
- **Rebuildable files** filter: Any, With, Without.
- **By folder** is the view shown at the first start. The choice between By folder and List is remembered.
- **Sorting by folder:** a folder's own projects come first, then its subfolders. Both follow the chosen sort. A folder counts its total size, or its newest work, among the projects shown.
