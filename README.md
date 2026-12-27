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

1. Raise the version in `appinfo/info.xml` and `package.json` (`npm install` brings it into the lock file), describe it in `CHANGELOG.md`, and commit.
2. `./start.sh`, then `npm test`.
3. `npm run release` builds, signs and packs `build/release/ropecanvas.tar.gz`. It uploads nothing, and says what to enter where.

The screenshots in the store come from `screenshots/` on `main`.

## How it works

- `lib/` and `templates/` are the PHP side: one page, and a listener that adds `src/files.ts` to Files. It stores nothing.
- `src/main.tsx` starts the app with a bar above it (`host` of `App`). RopeCanvas itself makes no network requests; those are all in `src/dav.ts`.
- The copy in the browser stays the one that is worked on, in a database for each user.
- `src/dav.ts` makes a folder in Nextcloud an `OpenFolder` (`src/storage/folders.ts` in RopeCanvas), so documents are saved by the same code as in a folder on the computer (`saveInFolder`): it brings in what others changed, asks where both changed the same chapter or drawing, and writes only what differs. Project files that did not change since are not fetched again while the page is open.
- Every file is written only while it is in the state it was last seen in (`If-Match` with its ETag). If somebody else was faster, everything is read and brought together again.
- `src/sync.ts` knows what is saved where. A click on a chapter's or drawing's file in a document's folder opens it as part of that document. A version of a single drawing that is kept beside ours gets a file of its own.
- A whole document in one file, as the app exports it, opens too, and gets a folder of its own when it is saved.

## Not done

- Showing how far a long save is: the first one of a large handbook with hundreds of pictures takes about a minute, later ones a few seconds.
- Removing files of chapters, drawings and pictures that a document no longer uses.
- Opening the app without a network. Once open, drawing goes on without one, and saving waits.
- Saving to Nextcloud by itself, and noticing changes of others before saving.
- Following a file that was moved or renamed: open it from its new place.
- Content packs for everybody; each user imports them in their browser.
- A preview picture or an icon of its own in Files, and translations.

## Licence

[AGPL-3.0-or-later](LICENSE), as the app contains parts of Nextcloud’s own packages. RopeCanvas itself is under the MIT licence.
