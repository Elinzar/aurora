# Production desktop build

`master` remains the development build. The `app:dev` task pins the headless
server to development mode, `app:prod` starts the same server in production
mode, and `build:prod` creates a native Deno Desktop package:

```sh
deno task app:dev
deno task app:prod
deno task build:prod
```

The desktop output is written to `prod/aurora-veil/`. The production builder
first makes a temporary source snapshot containing only `host/`, `src/`,
`vendor/`, `shared/`, `index.html`, and the Deno config and lock files. It pins
`BUILD_MODE` to production and replaces the statically imported demo generator
with an empty implementation. That preserves the import contract while
excluding generated sample transactions, root-level CSVs, browser tests,
screenshots, and other test fixtures from the packaged app. The normal
development source tree is never rewritten.

All UI code and static assets are embedded in the package; the app does not
fetch remote scripts, styles, fonts, or images at runtime. The build may need
network access once to download Deno Desktop's prebuilt runtime and rendering
backend. The app still uses network access for its user-requested sign-in and
agent requests.

To cross-build, pass one of Deno Desktop's supported target triples:

```sh
deno task build:prod --target x86_64-pc-windows-msvc
deno task build:prod --target x86_64-unknown-linux-gnu
deno task build:prod --target aarch64-unknown-linux-gnu
```

Cross-target output goes to `prod/aurora-veil-<target>/`. Deno Desktop 2.9
supports Windows x86_64 and Linux x86_64 or arm64, among its other targets.
The current default WebView backend uses Windows WebView2 or Linux WebKitGTK,
so the target machine needs the corresponding system webview. Choosing the CEF
backend bundles Chromium for consistent rendering across platforms, with a
substantially larger package. Windows packages are unsigned; signing is a
separate release step. See the [Deno Desktop distribution guide](https://docs.deno.com/runtime/desktop/distribution/)
and [backend comparison](https://docs.deno.com/runtime/desktop/backends/) for
current target and backend details.

Production starts with no transactions and opens the import flow. Loading a
real statement is the only way to add data; the development sample and its
button are absent from production startup.

The production source branch also removes the development sample CSV and bank
statement fixtures. Run fixture-based development checks on master.

The branch name is optional: the production environment/build task is the release boundary. Build a Windows installer with `deno task build:windows`. See [Windows releases](windows-release.md) for installation, distribution, signing and updates, [storage migrations](storage-migrations.md) for schema/backups, and the root [agent handoff](../agent.md). The builder audits the production snapshot before embedding it; no user credentials or fixture directories belong in release inputs.
