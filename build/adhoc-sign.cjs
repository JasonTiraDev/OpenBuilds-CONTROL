// Without the signing secrets there is no Apple certificate. A Mac with an Apple chip refuses to start an app without any signature
// ("is damaged"), so sign it without a certificate. macOS then only warns that the developer is unknown.
const {
  execFileSync
} = require('node:child_process');
const path = require('node:path');

exports.default = async function(context) {
  if (context.electronPlatformName !== 'darwin' || process.env.GUIDED_SIGNED) return;
  const app = path.join(context.appOutDir, context.packager.appInfo.productFilename + '.app');
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], {
    stdio: 'inherit'
  });
};
