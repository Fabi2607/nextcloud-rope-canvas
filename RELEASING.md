# Releasing

A tag starts a release. Forgejo builds the package and makes the release; one command on your computer signs it and enters it in the [Nextcloud app store](https://apps.nextcloud.com/apps/ropecanvas).

| Step | Where | Result |
|---|---|---|
| 1. Prepare | your computer | the new version on `main` |
| 2. Tag | your computer, or Forgejo's page | – |
| 3. Build | Forgejo, by itself | a release with `ropecanvas-unsigned.tar.gz` |
| 4. Sign and publish | your computer | `ropecanvas.tar.gz` in the release, and the version in the store |

## Each release

1. **Prepare.** Raise the version in `appinfo/info.xml` and `package.json` (`npm install` brings it into the lock file). Describe it in `CHANGELOG.md` under a heading such as `## 0.1.1 – 2027-01-15`: that text becomes the release's. Run `./start.sh` and `npm test`: Forgejo does not run the browser tests. Merge into `main` and push.
2. **Tag** that commit:

   ```sh
   git tag v0.1.1 && git push origin v0.1.1
   ```

   Or make a release with a new tag on `main` on Forgejo, under Releases → New release, with a text of your own.
3. **Wait for the build** under Actions. `scripts/attach.mjs` checks that the tag, `info.xml` and `package.json` have the same version, makes the release where there is none, and attaches the package.
4. **Sign and publish**, with the test Nextcloud running (`./start.sh`):

   ```sh
   npm run release              # the newest release
   npm run release -- v0.1.1    # this one
   ```

   `scripts/release.mjs` downloads the package and builds the same tag here. If any file differs, it stops: do not sign such a package before you know why. Then it shows the text and asks for the version number. Only after that does it sign the files, attach the signed package to the release, and send the store its address and signature. The store checks both.

The signed package has the files that Forgejo built and `appinfo/signature.json`, which Nextcloud wants in every app from the store. So it is another file than the unsigned one.

## Set up once

- The app is registered in the store. Its key and certificate are `ropecanvas.key` and `ropecanvas.crt` in `~/.nextcloud/certificates`. Keep a copy of the key in a safe place, and never commit it or put it on Forgejo: whoever has it can send code to every server with the app. The certificate is valid until April 2037.
- Two tokens in the same folder, each as the only text in its file, which only you can read (`chmod 600`):
  - `forgejo.token`: from Settings → Applications on Forgejo, with write access to repositories
  - `store.token`: from https://apps.nextcloud.com/account/token
- Protect the tags `v*` in the repository's settings on Forgejo, so that nobody else can start a release.

## When something goes wrong

- **The build on Forgejo fails:** if the cause was temporary, run it again there: it goes on with the same release. If the files need a change, delete the release, if there is one, and the tag (`git push origin :v0.1.1 && git tag -d v0.1.1`), merge the change and tag again. Only do that before step 4.
- **`npm run release` breaks off:** run it again. A signed package that is attached already is checked and used, not replaced.
- **The version is in the store and has a mistake:** make a new version. Servers may have installed the old one.
- **The key is lost or somebody else has it:** ask for a new certificate, as described in [Nextcloud's documentation](https://nextcloudappstore.readthedocs.io/en/latest/developer.html). The store deletes all earlier releases when an app gets a new one.

`npm run test:scripts` tests the scripts against stand-ins for Forgejo and the store. The screenshots in the store come from `screenshots/` on `main`.
