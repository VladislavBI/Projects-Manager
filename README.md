# Projects Manager

Frees disk space from projects you are not using, and brings them back when you need them. Windows desktop app.

## Use it

- Install: run the installer in `release/`. Windows may warn about it, because it is not signed.
- From source: `npm install`, then `npm start`. It opens like a first start every time and doesn't touch the installed program's settings. To use those settings instead, run `npx electron .`
- Needs `git`. Archiving to GitHub also needs the `gh` tool, signed in with `gh auth login`.

## Ways to free space

| Option | What stays in the folder | How it comes back |
|---|---|---|
| Empty the folder, keep its git history | `.git`, a restore script and a note, on an empty branch | Taken from `.git`, plus what git did not have. No download |
| Archive to GitHub | A restore script and a note | Downloaded from the archive repo you chose |
| Archive on this PC | A restore script and a note | Unpacked from the local store |
| Remove rebuildable files only | All of your code | Rebuild packages |
| Delete completely | Nothing | It doesn't. You type the project name to confirm |

A project with uncommitted files can't be emptied or archived until they are committed. **Commit all changes** does that without pushing, and leaves out key files that git doesn't ignore. Removing rebuildable files and deleting stay available.

A blocked project can't be changed, archived or restored until you unblock it. Projects from gits that are not in **Settings > My git accounts** start blocked.

## Where things are kept

The local store is `_archive-store` inside your projects folder, unless you change it in Settings:

- `registry.json`: which project is stored where. **Back this up with the rest of the folder.**
- `archives/`: projects archived on this PC
- `extras/`: what a project's git history did not have (uncommitted and ignored files)
- `secrets/`: key files of projects archived to GitHub

These files exist only on this disk. Archives on this PC are never deleted automatically, also not after a restore. An archive on GitHub is deleted once its project has been restored and checked.

## Safety

- Nothing is deleted before the copy has been unpacked and every file compared.
- The original folder is only renamed until the registry is saved. After a crash, the next start finishes or undoes the work.
- "Empty the folder, keep its git history" adds a branch named `emptied-by-projects-manager` with no history. Its note names your previous branch. Your own branches get no commits, and nothing is pushed. Restoring removes that branch.

## Development

- `src/` is the engine (no Electron in it), `electron/` the window, `public/` the page.
- `public/index.html` opened in a browser shows a preview with sample data.
- `npm test` runs all tests on temporary folders. `npm run dist` builds the installer.
- Design and decisions: `docs/superpowers/specs/`.
