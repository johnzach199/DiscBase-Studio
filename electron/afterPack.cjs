const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function pathDepth(p) {
  return p.split(path.sep).length;
}

function isMachOBinary(filePath) {
  let fd;
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 4) {
      return false;
    }
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(4);
    fs.readSync(fd, buf, 0, 4, 0);
    const magic = buf.readUInt32BE(0);
    // Mach-O 32/64 little & big endian + Universal FAT binary magics
    return (
      magic === 0xfeedface ||
      magic === 0xcefaedfe ||
      magic === 0xfeedfacf ||
      magic === 0xcffaedfe ||
      magic === 0xcafebabe ||
      magic === 0xbebafeca
    );
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function collectSigningTargets(appPath) {
  const contentsDir = path.join(appPath, 'Contents');
  const binaries = [];
  const frameworks = [];
  const nestedApps = [];

  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        if (entry.name.endsWith('.framework')) {
          frameworks.push(fullPath);
        } else if (entry.name.endsWith('.app')) {
          nestedApps.push(fullPath);
        }
      } else if (entry.isFile()) {
        if (
          entry.name.endsWith('.dylib') ||
          entry.name.endsWith('.so') ||
          entry.name.endsWith('.node') ||
          isMachOBinary(fullPath)
        ) {
          binaries.push(fullPath);
        }
      }
    }
  };

  if (fs.existsSync(contentsDir)) {
    walk(contentsDir);
  }

  // Exclude main bundle executable (Contents/MacOS/<Product>) because signing outer .app signs it cleanly
  const mainMacOsDir = path.join(contentsDir, 'MacOS');
  const innerBinaries = binaries
    .filter((p) => path.dirname(p) !== mainMacOsDir)
    .sort((a, b) => pathDepth(b) - pathDepth(a));

  frameworks.sort((a, b) => pathDepth(b) - pathDepth(a));
  nestedApps.sort((a, b) => pathDepth(b) - pathDepth(a));

  return { innerBinaries, frameworks, nestedApps };
}

function buildCodesignArgs(targetPath, entitlementsPath) {
  const args = ['--force', '--sign', '-', '--timestamp=none', '--options', 'runtime'];
  if (entitlementsPath && fs.existsSync(entitlementsPath)) {
    args.push('--entitlements', entitlementsPath);
  }
  args.push(targetPath);
  return args;
}

function codesignTarget(targetPath, entitlementsPath) {
  const args = buildCodesignArgs(targetPath, entitlementsPath);
  execFileSync('codesign', args, { stdio: 'inherit' });
}

function signMacAppInsideOut(appPath, entitlementsPath) {
  if (!fs.existsSync(appPath)) {
    throw new Error(`App bundle does not exist: ${appPath}`);
  }

  const resolvedEntitlements =
    entitlementsPath || path.resolve(__dirname, '..', 'build-resources', 'entitlements.mac.plist');

  console.log(`[afterPack] Clearing extended attributes and applying inside-out ad-hoc signature: ${appPath}`);
  execFileSync('xattr', ['-cr', appPath], { stdio: 'inherit' });

  const { innerBinaries, frameworks, nestedApps } = collectSigningTargets(appPath);

  // 1. Sign all nested Mach-O binaries, dylibs, .so, and .node addons deepest-first
  for (const binPath of innerBinaries) {
    codesignTarget(binPath, null);
  }

  // 2. Sign all .framework bundles deepest-first
  for (const fwPath of frameworks) {
    codesignTarget(fwPath, null);
  }

  // 3. Ensure helper executables are executable and sign all nested Helper .app bundles with Electron entitlements
  for (const helperApp of nestedApps) {
    const helperMacOs = path.join(helperApp, 'Contents', 'MacOS');
    if (fs.existsSync(helperMacOs)) {
      for (const name of fs.readdirSync(helperMacOs)) {
        const full = path.join(helperMacOs, name);
        if (isMachOBinary(full)) {
          fs.chmodSync(full, 0o755);
        }
      }
    }
    codesignTarget(helperApp, resolvedEntitlements);
  }

  // 4. Sign any auxiliary executables inside Contents/MacOS besides the bundle's CFBundleExecutable
  const macOsDir = path.join(appPath, 'Contents', 'MacOS');
  if (fs.existsSync(macOsDir)) {
    for (const name of fs.readdirSync(macOsDir)) {
      const full = path.join(macOsDir, name);
      if (isMachOBinary(full)) {
        fs.chmodSync(full, 0o755);
        codesignTarget(full, resolvedEntitlements);
      }
    }
  }

  // 5. Sign the outer .app bundle last with entitlements
  codesignTarget(appPath, resolvedEntitlements);

  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], {
    stdio: 'inherit',
  });
}

async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') {
    return;
  }

  // Skip intermediate universal temp directories; final universal app is signed post-merge.
  if (context.appOutDir.endsWith('-temp') || context.appOutDir.includes(`${path.sep}mac-universal-`)) {
    return;
  }

  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);
  if (!fs.existsSync(appPath)) {
    return;
  }

  if (process.env.CSC_LINK) {
    return;
  }

  signMacAppInsideOut(appPath);
}

exports.default = afterPack;
exports.collectSigningTargets = collectSigningTargets;
exports.buildCodesignArgs = buildCodesignArgs;
exports.signMacAppInsideOut = signMacAppInsideOut;

if (require.main === module && process.argv[2]) {
  signMacAppInsideOut(path.resolve(process.argv[2]), process.argv[3] ? path.resolve(process.argv[3]) : undefined);
}
