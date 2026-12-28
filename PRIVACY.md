# Privacy Policy for Projects Manager

Effective date: 28 December 2026
Publisher: VladStack

## Summary

Projects Manager is a Windows desktop program that helps you free disk space from projects you are not using. It works on your own computer. VladStack does not collect, receive, store, sell or share any of your data.

## What the program reads on your computer

When you choose a work folder, the program reads the folders and files inside it to find your projects. It looks at file names, sizes, last-changed dates and the git information of each project, such as its remote address, uncommitted files and unpushed commits. This information is shown only to you in the program's window. It is not sent to VladStack or to anyone else.

## What the program stores on your computer

The program saves its own files on your computer:

- **Settings:** your chosen work folder, default archive repository, your git accounts and folders you marked as never uploaded.
- **Registry:** a list of which projects are archived or emptied and where they are kept.
- **Local store:** archives, extra files and key files kept on this PC, in a folder called `_archive-store` inside your work folder, unless you choose another folder.

These files stay on your disk. You can delete them at any time. The program never deletes an archive made on this PC by itself.

## Internet connections

The program has no accounts, analytics, advertising or crash reporting, and it does not contact any server run by VladStack.

It connects to the internet only when you choose to use GitHub. In that case it uses the GitHub command-line tool (`gh`) that you have signed in to on your computer:

- It asks GitHub for your user name and the list of your repositories.
- When you choose "Archive to GitHub", it uploads the archive of that project to a repository you pick in your own GitHub account. It downloads the archive again when you restore the project, and deletes it from GitHub after the restore has been checked.
- Key files, such as `.env` files, are never uploaded. They stay on your computer.

The program does not read or store your GitHub password or token. Sign-in is handled by the GitHub tool. What GitHub does with data you upload is described in GitHub's own privacy statement.

## Data shared with third parties

VladStack does not share any data with third parties, because it does not receive any.

## Children

The program is a developer tool and is not directed at children.

## Your control

You decide which folder the program reads and what it archives, empties or deletes. You can remove all data the program has saved by deleting its settings folder in `%AppData%` and its `_archive-store` folder, and by uninstalling it.

## Changes to this policy

If the program's behaviour changes, this policy will be updated and the effective date changed.

## Contact

VladStack, [CONTACT EMAIL]
