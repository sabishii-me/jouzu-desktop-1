## Issue

macOS packages are ad-hoc signed. A downloaded app is stopped by Gatekeeper and opens only after `xattr -cr "/Applications/Jouzu Desktop.app"`. The Developer ID Application certificate and an App Store Connect API key are now in the `desktop-release` environment.

## Change

**Signing (`packaging/desktop/macos-signing.sh`)**, a new step on the macOS runner before the build, in `desktop-release.yml` and `desktop-stable.yml`:
- It fails the job if any of `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_API_KEY`, `APPLE_API_ISSUER` or `APPLE_API_PRIVATE_KEY` is empty. A release never falls back to an ad-hoc signature.
- It imports the certificate into a temporary keychain with a random password, adds Apple's Developer ID G2 intermediate (the .p12 carries the leaf only), and requires `find-identity -v` to list the identity as valid.
- It writes the .p8 key to a 600 file under `RUNNER_TEMP` and sets `APPLE_API_KEY_PATH`.

**Build.** The build step passes `APPLE_SIGNING_IDENTITY`, `APPLE_API_KEY` and `APPLE_API_ISSUER` to `tauri build` on macOS only. Tauri signs with that identity instead of `"-"`, covering the bundled host, then notarizes and staples the app. `tauri.conf.json` keeps `"-"` for local and pull request builds.

**Verification (`packaging/desktop/verify-macos-signature.sh`)** replaces `codesign --verify` and checks both the built app and the app inside the dmg:
- `codesign --verify --deep --strict`;
- the authority is the Developer ID identity;
- the hardened runtime flag is set;
- `stapler validate` passes;
- `spctl` reports `source=Notarized Developer ID`.

**Docs.** `RELEASE-CHANNELS.md` and the workflow comments drop the `xattr` instruction. The CHANGELOG line about `xattr` goes in the release's own changelog entry.

## Testing

- `bash -n` on both scripts. Both workflows parse as YAML.
- The signing path can only run on a macOS runner with the `desktop-release` secrets. The check is a `desktop-release` dispatch with `publish: false` on this branch:
  - "Prepare macOS signing" lists the identity as valid;
  - the build notarizes;
  - "Name and verify the packages" prints `source=Notarized Developer ID` for the app and the dmg's app.
- After that, a downloaded dmg opens on a Mac with no `xattr`.

- [x] Base branch is `develop`
- [ ] A test covers the change (the release dispatch above is the test)
- [x] `npm test` and `npm run build` pass in `apps/desktop` (no app code changed)

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_018W38Nueg4oauAwcwrdazqD
