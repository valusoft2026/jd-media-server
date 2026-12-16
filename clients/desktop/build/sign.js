// Windows: sign every .exe electron-builder makes (the app and the installer) with your own certificate.
// Uses signtool with /a (picks your code-signing certificate from the Windows certificate store automatically).
// Set SIGNTOOL to override the path, or JD_SIGN=0 to skip signing for a test build.
const { execFileSync } = require('child_process');
const fs = require('fs');
const SIGNTOOL = process.env.SIGNTOOL || 'C:\\Program Files (x86)\\Windows Kits\\10\\bin\\10.0.26100.0\\x64\\signtool.exe';
exports.default = async function sign(config) {
  if (process.env.JD_SIGN === '0') return;
  if (!fs.existsSync(SIGNTOOL)) throw new Error(`signtool not found at ${SIGNTOOL} (set SIGNTOOL)`);
  execFileSync(SIGNTOOL, ['sign', '/a', '/fd', 'SHA256', '/tr', 'http://timestamp.digicert.com', '/td', 'SHA256', '/d', 'JD Media Server', config.path], { stdio: 'inherit' });
};
