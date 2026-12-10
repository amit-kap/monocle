# Monocle

> A simple macOS markdown editor with a Notion-style block editor over plain .md files.

![Monocle: a Markdown editor for your agents' files](assets/banner.png)

## Run

```sh
npm run tauri dev
```

This starts the app with hot reload. For UI work in a plain browser, run `npm run dev` and open `localhost:1420`. There the native calls are answered from an in-memory copy of `demo/` (`src/dev/browserMock.ts`, dev only; edits vanish on reload).

Other commands: `npm run build` (`tsc && vite build`), `npm test` (`vitest run --environment jsdom`), `npm run preview` (`vite preview`).

The features, the stack and the old build notes: `docs/guide.md`.

## Install

```sh
npm install
```

## Deploy

```sh
npm run tauri build -- --bundles app
CI=true npm run tauri build -- --bundles dmg
```

The first makes `Monocle.app`, the second `Monocle_*.dmg`. Output is in `src-tauri/target/release/bundle/`.

To release, bump `version` in `package.json`, commit, then run `git tag v<version>` and `git push origin v<version>`. Tagged builds go to GitHub Releases through Actions. The site deploys from `main` on Cloudflare Pages to monocle.amitkap.com.
