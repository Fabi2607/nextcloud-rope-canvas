# RopeCanvas for Nextcloud

A Nextcloud app that contains [RopeCanvas](https://git.tsaro.io/RopeCanvas/rope-canvas). Drawings and documents open from Files with a click, “New rope drawing” is in the New menu, and “Save to Nextcloud” writes them back. A drawing is one file; a document is a folder with a file for each chapter, drawing and picture ([its format](https://git.tsaro.io/RopeCanvas/rope-canvas/src/branch/main/docs/folder-format.md)), so several people can work on the chapters of one handbook. Sharing, permissions and earlier versions are Nextcloud's.

```sh
npm install         # also fetches RopeCanvas
npm run build       # builds the app into build/ropecanvas
./start.sh          # a Nextcloud with it, at http://localhost:8088 (Docker)
npm test            # browser tests against that Nextcloud
npm run package     # build/ropecanvas.tar.gz
docker rm -f ropecanvas-nextcloud && docker volume rm ropecanvas-nextcloud   # removes it with all its files
```

`start.sh` creates the users admin/admin, anna/rope-canvas-anna and ben/rope-canvas-ben. After another build, reload the page: the container shows `build/ropecanvas` as it is.

## Content packs for a team

Content packs (`*.ropecanvas-pack.json`) are ordinary files. Put them into a folder and share it with the team, to read only. Each user chooses it once under Designs → Content → “Use packs from Nextcloud…”. From then on:

- All packs in the folder are in use, and replace imported ones of the same id. Each can be turned off, but changed only in the folder.
- To update a pack, replace its file. The app looks for changes whenever it opens. If the new file cannot be read, the version from before stays in use and the Content tab says why.
- If the folder is gone or no longer shared, its packs are no longer in use. Drawings then show generic symbols.
- Whoever may write to the folder decides what the team gets. Packs hold data only, and RopeCanvas checks them.
- An approved document keeps its drawings as they were, but not its packs. Give a device whose drawing or figures change a new id.

A click on a pack in Files installs only that one, as an import does: it does not follow changes.

## Installing on a server

For Nextcloud 33 to 35 (tested with 35). Unpack `ropecanvas.tar.gz` into `custom_apps` (or `apps`), then enable “RopeCanvas” under Apps, or with `occ app:enable ropecanvas`.

Every push to `main` and every tag `v…` is built on Forgejo (`.forgejo/workflows/build.yml`); the package is under Actions, in the run's artifacts, as a zip file with `ropecanvas.tar.gz` in it.

## A newer RopeCanvas

RopeCanvas is built from its source at the commit in `package-lock.json`, and this app uses parts of its inside: storage, importing, folders and the editor's state. So a newer one may need changes here.

1. `npm update rope-canvas`
2. `npm run build` checks the types, `npm test` the rest.
3. Raise `<version>` in `appinfo/info.xml`: browsers then load the new scripts.

## Bugs and changes

Please report bugs [on GitHub](https://github.com/Fabi2607/nextcloud-rope-canvas/issues). The repository there is a copy of [the one on Forgejo](https://git.tsaro.io/RopeCanvas/nextcloud-rope-canvas), which overwrites it: changes are merged on Forgejo.

## Publishing

In the [Nextcloud app store](https://nextcloudappstore.readthedocs.io/en/latest/developer.html). Once, and by a person, not a program:

1. An account at https://apps.nextcloud.com with a verified address. The name and address of the account become public with the next step.
2. “Submit app for review”: the app ID `ropecanvas`, this repository, and “Generate key and CSR”. Put the key into `~/.nextcloud/certificates/ropecanvas.key`, keep a copy in a safe place, and never commit it: with a new key, all earlier releases are deleted from the store.
3. When the certificate is approved, put it into `~/.nextcloud/certificates/ropecanvas.crt`, and register the app in the store.

For each release:

1. Raise the version in `appinfo/info.xml` and `package.json` (`npm install` brings it into the lock file) and describe it in `CHANGELOG.md`. Run `./start.sh` and `npm test`.
2. Merge it into `main`, then tag it there: `git tag v0.1.1 && git push origin v0.1.1`. Forgejo builds the package and makes the release, with the text from `CHANGELOG.md` and the package as `ropecanvas-unsigned.tar.gz`. If the tag is not the version in `appinfo/info.xml`, it stops. Without a tag, nothing is released.
3. `npm run release` signs it, in the test Nextcloud of `./start.sh`. It downloads the package, checks that a build of the tag on this computer gives the same files, and asks. Then it attaches the signed `ropecanvas.tar.gz` to the release and enters it in the store. If it breaks off, run it again.

It needs two tokens beside the key, in `~/.nextcloud/certificates`, each in a file that only you can read (`chmod 600`):

- `forgejo.token`: from Settings → Applications on Forgejo, with write access to repositories
- `store.token`: from https://apps.nextcloud.com/account/token

The key is not on Forgejo on purpose: whoever has it can send code to every server with the app. `npm run test:scripts` tests the scripts against stand-ins for Forgejo and the store.

The screenshots in the store come from `screenshots/` on `main`.

## How it works

- `lib/` and `templates/` are the PHP side: one page, and a listener that adds `src/files.ts` to Files. It stores nothing.
- `src/main.tsx` starts the app with a bar above it (`host` of `App`). RopeCanvas itself makes no network requests; those are all in `src/dav.ts`.
- The copy in the browser stays the one that is worked on, in a database for each user.
- `src/dav.ts` makes a folder in Nextcloud an `OpenFolder` (`src/storage/folders.ts` in RopeCanvas), so documents are saved by the same code as in a folder on the computer (`saveInFolder`): it brings in what others changed, asks where both changed the same chapter or drawing, and writes only what differs. Project files that did not change since are not fetched again while the page is open.
- Every file is written only while it is in the state it was last seen in (`If-Match` with its ETag). If somebody else was faster, everything is read and brought together again.
- `src/sync.ts` knows what is saved where: the path, Nextcloud's file ID, which finds a file or folder again when it was moved or renamed, and the state it was last seen in. These links are kept in the browser, for each user. The lists in the Designs dialog show them (`setPlaces` in RopeCanvas).
- When something with a link is opened, the app compares that state with Nextcloud. What only others changed is brought in at once; if it was changed here as well, the bar says so and offers to bring it in. A click on a chapter's or drawing's file in a document's folder opens it as part of that document. A version of a single drawing that is kept beside ours gets a file of its own.
- Once a document is written, the files of chapters, drawings and pictures that it no longer uses are removed. They were brought into the library before, and Nextcloud keeps them under deleted files.
- `src/packs.tsx` supplies the packs of the chosen folder (`supplyPacks` in RopeCanvas) and shows the choice in the Content tab. It keeps a copy in the browser, in a database for each user, and fetches only files with a new ETag.
- A whole document in one file, as the app exports it, opens too, and gets a folder of its own when it is saved.

## Not done

- Opening the app without a network. Once open, drawing goes on without one, and saving waits.
- Saving to Nextcloud by itself, and noticing changes of others while something is open: it looks when something is opened, and when it is saved.
- Saving a handbook's drawing that was opened from “My designs” with its handbook: open it from the handbook.
- A folder of content packs that an administrator sets for a group: each user chooses it once, in each browser.
- A preview picture or an icon of its own in Files, and translations.

## Licence

[AGPL-3.0-or-later](LICENSE), as the app contains parts of Nextcloud’s own packages. RopeCanvas itself is under the MIT licence.
