const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const APP_ID = 'com.discbase.studio';
const LINUX_DESKTOP_BASENAME = 'discbase-studio';
const LINUX_DESKTOP_ID = `${LINUX_DESKTOP_BASENAME}.desktop`;

function resolveBundledResource(appRoot, ...segments) {
  const baseRoot = appRoot || process.env.APP_ROOT_DIR || '';
  const unpackedRoot = baseRoot.endsWith('app.asar')
    ? baseRoot.replace(/app\.asar$/, 'app.asar.unpacked')
    : '';
  const candidates = [
    unpackedRoot ? path.resolve(unpackedRoot, ...segments) : '',
    baseRoot ? path.resolve(baseRoot, ...segments) : '',
    path.resolve(__dirname, '..', ...segments),
    path.resolve(process.cwd(), ...segments),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolveWindowIconPath(platform = process.platform, appRoot = '') {
  if (platform === 'win32') {
    return (
      resolveBundledResource(appRoot, 'build-resources', 'icon.ico') ||
      resolveBundledResource(appRoot, 'build-resources', 'icon.png')
    );
  }
  if (platform === 'linux') {
    return (
      resolveBundledResource(appRoot, 'build-resources', 'icons', '256x256.png') ||
      resolveBundledResource(appRoot, 'build-resources', 'icons', '512x512.png') ||
      resolveBundledResource(appRoot, 'build-resources', 'icon.png')
    );
  }
  return resolveBundledResource(appRoot, 'build-resources', 'icon.png');
}

function escapeDesktopExecArg(filePath) {
  return `"${String(filePath).replace(/(["\\$`])/g, '\\$1')}"`;
}

function buildLinuxDesktopEntry({
  execPath = LINUX_DESKTOP_BASENAME,
  iconName = LINUX_DESKTOP_BASENAME,
} = {}) {
  const safeExec = escapeDesktopExecArg(execPath || LINUX_DESKTOP_BASENAME);
  return [
    '[Desktop Entry]',
    'Version=1.0',
    'Type=Application',
    'Name=DiscBase Studio',
    'GenericName=Music Catalog Workstation',
    'Comment=Album & Song Catalog Workstation for SQLite & MySQL',
    `Exec=${safeExec} %U`,
    `Icon=${iconName}`,
    'Terminal=false',
    'Categories=AudioVideo;Audio;Music;',
    'StartupNotify=true',
    `StartupWMClass=${LINUX_DESKTOP_BASENAME}`,
    '',
  ].join('\n');
}

function ensureLinuxAppImageIntegration(options = {}) {
  const appImagePath = options.appImagePath ?? process.env.APPIMAGE;
  if (!appImagePath || !fs.existsSync(appImagePath)) {
    return { installed: false, reason: 'not-appimage' };
  }

  const homeDir = options.homeDir || process.env.HOME || '';
  const xdgDataHome =
    options.xdgDataHome ||
    process.env.XDG_DATA_HOME ||
    (homeDir ? path.join(homeDir, '.local', 'share') : '');

  if (!xdgDataHome) {
    return { installed: false, reason: 'no-xdg-data-home' };
  }

  const appRoot = options.appRoot || '';
  const iconSizes = ['16x16', '24x24', '32x32', '48x48', '64x64', '128x128', '256x256', '512x512'];
  let copiedIcons = 0;

  for (const size of iconSizes) {
    const src = resolveBundledResource(appRoot, 'build-resources', 'icons', `${size}.png`);
    if (!src) continue;
    const destDir = path.join(xdgDataHome, 'icons', 'hicolor', size, 'apps');
    fs.mkdirSync(destDir, { recursive: true });
    const destFile = path.join(destDir, `${LINUX_DESKTOP_BASENAME}.png`);
    fs.copyFileSync(src, destFile);
    copiedIcons++;
  }

  const fallbackIcon = resolveWindowIconPath('linux', appRoot);
  if (copiedIcons === 0 && fallbackIcon) {
    const destDir = path.join(xdgDataHome, 'icons', 'hicolor', '256x256', 'apps');
    fs.mkdirSync(destDir, { recursive: true });
    fs.copyFileSync(fallbackIcon, path.join(destDir, `${LINUX_DESKTOP_BASENAME}.png`));
    copiedIcons++;
  }
  if (fallbackIcon) {
    const legacyIconsDir = path.join(xdgDataHome, 'icons');
    fs.mkdirSync(legacyIconsDir, { recursive: true });
    fs.copyFileSync(fallbackIcon, path.join(legacyIconsDir, `${LINUX_DESKTOP_BASENAME}.png`));
  }

  const appsDir = path.join(xdgDataHome, 'applications');
  fs.mkdirSync(appsDir, { recursive: true });
  const desktopPath = path.join(appsDir, LINUX_DESKTOP_ID);
  const nextContent = buildLinuxDesktopEntry({ execPath: appImagePath });

  let changed = true;
  if (fs.existsSync(desktopPath)) {
    try {
      changed = fs.readFileSync(desktopPath, 'utf-8') !== nextContent;
    } catch {
      changed = true;
    }
  }

  if (changed) {
    fs.writeFileSync(desktopPath, nextContent, { encoding: 'utf-8', mode: 0o644 });
  }

  if (!options.skipCacheRefresh && changed) {
    try {
      execFile('update-desktop-database', [appsDir], () => {});
    } catch {
      // optional system tool
    }
    try {
      execFile('gtk-update-icon-cache', ['-f', '-t', path.join(xdgDataHome, 'icons', 'hicolor')], () => {});
    } catch {
      // optional system tool
    }
  }

  return {
    installed: true,
    desktopPath,
    copiedIcons,
    updatedDesktopFile: changed,
  };
}

module.exports = {
  APP_ID,
  LINUX_DESKTOP_BASENAME,
  LINUX_DESKTOP_ID,
  resolveBundledResource,
  resolveWindowIconPath,
  buildLinuxDesktopEntry,
  ensureLinuxAppImageIntegration,
};
