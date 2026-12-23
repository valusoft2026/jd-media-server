# JD Media Server apps

All three apps do the same thing: find the JD server on the home network (or take a typed address), remember it, and open it full screen with remote/controller support. Streaming services open in their own app (Fire TV) or the browser (Mac/Windows).

## Mac (Apple Silicon) — signed + notarized

```sh
cd clients/desktop && npm install && npm run dist:mac && cd dist && xcrun notarytool submit JD-Media-Server-App-1.4.0-arm64.dmg --keychain-profile valu-notary --wait && xcrun stapler staple JD-Media-Server-App-1.4.0-arm64.dmg
```
electron-builder signs with the Developer ID Application certificate in your keychain.

## Windows — signed

```powershell
cd clients\desktop; .\build.bat
```
`build/sign.js` signs the app and the installer with `signtool /a` (your code-signing certificate in the Windows store). `JD_SIGN=0` skips signing for a test build; `SIGNTOOL` overrides signtool's path.

## Fire TV / Android

Built by GitHub Actions: **Actions → Android / Fire TV app → Run workflow** (version, and a release tag to attach the APK to).
Signing: add repository secrets `ANDROID_KEYSTORE_B64` (base64 of a keystore), `ANDROID_KEYSTORE_PASS` and `ANDROID_KEY_ALIAS`. Without them the APK is signed with a throw-away test key (fine for trying it; later updates then need an uninstall first).

## Publishing

Mac and Windows, one command in `clients/desktop` (builds, signs, notarizes on the Mac, uploads, removes the older version):

```sh
npm install && npm run release
```

By hand:

```sh
gh release upload app-v1.0.0 <file> -R valusoft2026/jd-media-server
```
The desktop apps check Releases for a newer `JD-Media-Server-App-*` file and offer it.
