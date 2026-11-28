# Petal

The terminal stays. The reply becomes a page.

Petal is a reader for Claude Code: Claude runs in a normal terminal, and each reply opens as a page you can read. Electron + TypeScript, macOS.

## Follow from your own terminal

Keep Claude in Ghostty, iTerm or tmux and let Petal render it. From the folder Claude runs in:

```sh
open "petal://follow?cwd=$PWD"                  # follow this folder's live session, read-only
open "petal://follow?cwd=$PWD&terminal=hide"    # same, with Petal's terminal pane hidden while you follow
```

Stop following puts the terminal pane back. Needs the installed app (the link is registered by the packaged build) and reading your Claude folder turned on.

## Build

Use Node 22 (`.nvmrc`); electron-builder fails under Node 18.

```sh
npm install
npm run dev            # run from source
npm run package        # unsigned universal .app in dist.noindex/mac-universal
npm run dist           # adds the .dmg and .zip
```

### Signed local build

`package:local` signs with your own Apple Development certificate, named through electron-builder's `CSC_NAME`:

```sh
CSC_NAME="Apple Development: <you> (<id>)" npm run package:local
```

It stops with an error if `CSC_NAME` is unset, so it never produces an unsigned build by accident. List your identities with `security find-identity -v -p codesigning`.

## Checks

```sh
npm run typecheck
npm run lint
npm test
```

Before handing a branch over, run the whole snapshot sequence under a scratch HOME with a stand-in `claude` (exit 0 only on fail=0): `scripts/snapshot-full-fake-home.sh [scratch-dir]`.
