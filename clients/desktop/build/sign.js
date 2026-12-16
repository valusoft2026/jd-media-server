// Windows: sign every .exe electron-builder makes (the app and the installer) with your own certificate.
// Signs with your Certum (SimplySign) certificate by its thumbprint — SimplySign Desktop must be connected.
// Set JD_CERT to use a different certificate thumbprint.
// Set SIGNTOOL to override the path, or JD_SIGN=0 to skip signing for a test build.
const { execFileSync } = require('child_process');
const fs = require('fs');
const CERT = process.env.JD_CERT || 'D587945F9F45F2BC897647FFB5B2D89154872688';
const SIGNTOOL = process.env.SIGNTOOL || 'C:\\Program Files (x86)\\Windows Kits\\10\\bin\\10.0.26100.0\\x64\\signtool.exe';
exports.default = async function sign(config) {
  if (process.env.JD_SIGN === '0') return;
  if (!fs.existsSync(SIGNTOOL)) throw new Error(`signtool not found at ${SIGNTOOL} (set SIGNTOOL)`);
  execFileSync(SIGNTOOL, ['sign', '/sha1', CERT, '/fd', 'SHA256', '/tr', 'http://time.certum.pl', '/td', 'SHA256', '/d', 'JD Media Server', config.path], { stdio: 'inherit' });
};
