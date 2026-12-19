/**
 * Puts the test VS Code window on a monitor OTHER than the one you are using
 * (macOS), so a local run never covers where you type. VS Code restores the
 * dev-host window from the profile's saved window state, so the fresh test
 * profile is seeded with a position on the largest other monitor. A single
 * monitor or a non-mac host leaves placement to VS Code.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

/** Lists the screens (Cocoa frames, bottom-left origin) and marks the one holding the key window. */
const SCREENS_JXA = [
  'ObjC.import("AppKit");',
  'var s = $.NSScreen.screens, m = $.NSScreen.mainScreen.frame, out = [];',
  'for (var i = 0; i < s.count; i++) { var f = s.objectAtIndex(i).frame;',
  'out.push({ x: f.origin.x, y: f.origin.y, w: f.size.width, h: f.size.height,',
  'inUse: f.origin.x === m.origin.x && f.origin.y === m.origin.y }); }',
  'JSON.stringify(out);',
].join(' ');

/** Window size as a share of the target screen, and VS Code's "normal" window mode. */
const SCREEN_SHARE = 0.8;
const WINDOW_MODE_NORMAL = 1;

function listScreens() {
  if (process.platform !== 'darwin') { return []; }
  try {
    return JSON.parse(execFileSync('osascript', ['-l', 'JavaScript', '-e', SCREENS_JXA], { encoding: 'utf8' }));
  } catch {
    return [];
  }
}

/** Window state centred on the largest screen not in use, in VS Code's top-left coordinates; null if none. */
function otherScreenWindowState(screens) {
  const primary = screens[0];
  const target = screens
    .filter((screen) => !screen.inUse)
    .sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (primary === undefined || target === undefined) { return null; }
  const width = Math.round(target.w * SCREEN_SHARE);
  const height = Math.round(target.h * SCREEN_SHARE);
  const top = primary.h - (target.y + target.h);
  return {
    mode: WINDOW_MODE_NORMAL,
    x: Math.round(target.x + (target.w - width) / 2),
    y: Math.round(top + (target.h - height) / 2),
    width,
    height,
  };
}

/** Seed `userDataDir` so the test window opens on another monitor. Returns the state used, or null. */
function placeTestWindow(userDataDir) {
  const uiState = otherScreenWindowState(listScreens());
  if (uiState === null) { return null; }
  const dir = path.join(userDataDir, 'User', 'globalStorage');
  fs.mkdirSync(dir, { recursive: true });
  const windowsState = { lastActiveWindow: { uiState }, lastPluginDevelopmentHostWindow: { uiState }, openedWindows: [] };
  fs.writeFileSync(path.join(dir, 'storage.json'), JSON.stringify({ windowsState }));
  return uiState;
}

module.exports = { placeTestWindow };
