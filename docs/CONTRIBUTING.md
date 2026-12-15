# Contributing, support and security

Keep changes focused, add tests for behavior changes and explain both the problem
and the chosen solution. Run the relevant checks before opening a pull request:

```sh
# Back Office, from back-office/
npm run check:standalone
npm run typecheck
npm test
npm run test:console

# Wallet, from holder-wallet/
yarn verify
```

CI holds each part's unit tests to a coverage threshold and fails below it: at least
90% of lines for the Wallet (`yarn test:ci`, also 80% of branches), the staff
console (`npm run test:console`, also 80% of branches) and the Back Office server
(`npm run test:coverage`). New code comes with the tests that keep these.

Use the component-specific validation described in
[back-office validation](../back-office/docs/validation.md) and
[Wallet build and release](WALLET_BUILD.md) when changing providers, contracts or
native dependencies. Contributions to the Wallet are provided under its
[MIT License](../holder-wallet/LICENSE.md).

When a change adds, removes or updates a dependency, a vendored file, a native
library or a container image, run `node sbom/generate.mjs` from the repository
root, with that part's dependencies installed, and commit the updated
[third-party component lists](../sbom/README.md). CI checks that they are
current. When the generator reports a component without a licence, or the review
table in `sbom/README.md` shows a licence that is not in SPDX form, add the
component to `licenseOverrides` in `sbom/components.json` with the reason.

## Releases

The repository is released as a whole, from a `main` whose CI is green. A release
sets one version in every part that carries it:

- `version` in `back-office/package.json` and `contracts/package.json`: run
  `npm version <version> --no-git-tag-version` in each, so its lockfile follows;
- the Wallet's `version` in `holder-wallet/package.json` and `holder-wallet/app.json`,
  `versionName` in `holder-wallet/android/app/build.gradle` and `MARKETING_VERSION`
  in `holder-wallet/ios/atestwallet.xcodeproj/project.pbxproj`. Raise Android's
  `versionCode` and iOS's `CURRENT_PROJECT_VERSION` by one each, since an update
  must carry a higher build number than the build it replaces.

Then run `node sbom/generate.mjs`, add the release to [CHANGELOG.md](../CHANGELOG.md),
and once the change is merged, tag the merge commit `v<version>` and publish a GitHub
release with the changelog entry as its notes.

## Support and security

For support, include the platform, toolchain versions, command or user action,
expected result, actual result and a minimal reproduction. Remove account
passwords, bearer tokens, recovery phrases, private keys and credential contents
from logs and screenshots.

Do not report security vulnerabilities in public issues or discussions. Use the
repository's private vulnerability-reporting channel or contact the maintainers
directly. Include only the minimum data needed to reproduce the problem and never
send production secrets or personal credential data.
