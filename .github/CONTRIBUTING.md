# Contributing to Atlas

A focused change with a small, reproducible example is easy to review. [Check existing issues](https://github.com/naavdm/atlas-dashboard/issues), then describe the workflow and expected result. For suspected security issues, [report privately](SECURITY.md).

## Work locally

Use a fresh checkout, Node.js 22.16 or later and npm. Keep personal profiles, provider credentials and production services out of development. Use a disposable workspace and synthetic fixtures.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm test
```

Read [development](../docs/development.md) for workspace boundaries and packaging, [testing](../docs/testing.md) for browser checks and [widgets](../docs/widgets.md) for the simplest extension path. The [root manual](../README.md) is shipped with Atlas. This directory contains the GitHub presentation.

## Before opening a pull request

- Explain the problem, change and checks you ran. State the platform, any skipped tests and whether external services were simulated.
- Cover saved layouts and older data when behavior changes. For interface work, check the keyboard, narrow windows and both built-in themes.
- Review every file for real data, local paths, credentials and identifying images. Leave out build output, exports and personal logs. Add new runtime files to the distribution allowlist where required.
- Keep documentation accurate. The [MIT license](../LICENSE) covers code and documentation. Respect the separate [branding terms](../BRANDING.md) and [third-party notices](../THIRD_PARTY.md).
