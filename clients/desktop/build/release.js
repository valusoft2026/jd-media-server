// npm run release — on a Mac: build, sign, notarize, upload. On Windows: build, sign, upload.
// The new installer goes on the GitHub release page and the older one for the same system comes off.
const { execSync, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const REPO = 'valusoft2026/jd-media-server', TAG = 'app-v1.0.0';
process.chdir(path.join(__dirname, '..'));
const v = require('../package.json').version, mac = process.platform === 'darwin';
const end = mac ? '-arm64.dmg' : '-x64.exe', name = `JD-Media-Server-App-${v}${end}`, file = path.join('dist', name);
const run = (c) => { console.log('\n> ' + c); execSync(c, { stdio: 'inherit' }); };
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8' });
const stop = (m) => { console.error('\n' + m); process.exit(1); };

// check the upload will work before spending time on the build
try { gh('--version'); } catch { stop(mac ? 'GitHub\'s tool is missing. Run:  brew install gh && gh auth login' : 'GitHub\'s tool is missing. Run:  winget install GitHub.cli   then open a new PowerShell and run:  gh auth login'); }
try { if (gh('api', `repos/${REPO}`, '--jq', '.permissions.push').trim() !== 'true') stop('gh is signed in to an account that can\'t upload to ' + REPO + '. Run:  gh auth login   and sign in as valusoft2026'); } catch { stop('Sign in to GitHub first:  gh auth login   (as valusoft2026)'); }

fs.rmSync(file, { force: true });
try {
  run(mac ? 'npm run dist:mac' : 'npm run dist:win');
  if (!fs.existsSync(file)) stop(`The build didn't make ${file}`);
  if (mac) {
    run(`xcrun notarytool submit "${file}" --keychain-profile valu-notary --wait`);
    run(`xcrun stapler staple "${file}"`);        // fails if Apple didn't accept it, so a rejected build is never uploaded
  }
  run(`gh release upload ${TAG} "${file}" --clobber -R ${REPO}`);
} catch { stop('Stopped: the step above didn\'t work, so nothing older was removed. Send me what it says.'); }
const old = gh('release', 'view', TAG, '-R', REPO, '--json', 'assets', '--jq', '.assets[].name').split(/\r?\n/).filter((n) => n.startsWith('JD-Media-Server-App-') && n.endsWith(end) && n !== name);
for (const n of old) { gh('release', 'delete-asset', TAG, n, '-R', REPO, '--yes'); console.log('Removed the old ' + n); }
console.log(`\nDone. ${name} is on https://github.com/${REPO}/releases/tag/${TAG}`);
