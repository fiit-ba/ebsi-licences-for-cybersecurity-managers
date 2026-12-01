# Third-party software

Atest Wallet uses third-party packages. Every one of them, with its version and
licence, is listed in [`sbom/holder-wallet.md`](../sbom/holder-wallet.md), and in
CycloneDX form in [`sbom/holder-wallet.cdx.json`](../sbom/holder-wallet.cdx.json).
That list covers:

- the npm packages in `yarn.lock`;
- the CocoaPods in `ios/Podfile.lock`;
- the native libraries fetched at build time outside npm (OpenSSL, libsodium, and
  the C++ libraries React Native prebuilds for iOS);
- the vendored Inter font (SIL Open Font License 1.1, with its licence text in
  `src/assets/fonts/Inter-LICENSE.txt`).

The Android libraries Gradle resolves from Maven at build time are not in the list;
[`sbom/README.md`](../sbom/README.md) explains how to list them.

## How the wallet reaches licence holders

The wallet is released as source code in the project's public GitHub repository,
<https://github.com/fiit-ba/ebsi-licences-for-cybersecurity-managers>. Licence
holders who want to use it download the repository, build the app themselves as
[`docs/WALLET_BUILD.md`](../docs/WALLET_BUILD.md) describes, and install it on
their own phones. The project does not publish a built app: there is no listing
in Google Play or the App Store, and no APK, AAB or iOS archive to download.

What the project distributes is therefore source code. The repository carries
the wallet's [MIT licence](LICENSE.md), this notice and the component lists
above. Apart from the vendored Inter font and the small changes in `patches/`,
the third-party components are not in it: npm, CocoaPods, Gradle and the native
build fetch each one, with its own licence and notice files, while the app is
built. Whoever builds the app and gives the result to others, for example by
publishing it in an app store as `docs/WALLET_BUILD.md` also describes,
distributes a binary.

Each package's metadata and included notice files remain the source of truth for
its terms. Before distributing a binary, review the notices included by the exact
release build.
