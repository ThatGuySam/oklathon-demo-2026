const OPTION = "ozone-platform";

/**
 * Words to start this program again with, so that it uses X11, or null when nothing needs to change.
 * Wayland does not let an app choose which display its window is on. XWayland does. Electron picks the window system
 * before it runs our code, so an option added from inside the running app comes too late.
 */
export function x11Restart(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
): string[] | null {
  if (platform !== "linux" || !env.DISPLAY) return null;
  if (!env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE !== "wayland") return null;
  const end = argv.indexOf("--cli");
  const own = end < 0 ? argv : argv.slice(0, end);
  // A choice made by the person who starts the app is kept. It also stops this from restarting for ever.
  if (own.some((word) => word === `--${OPTION}` || word.startsWith(`--${OPTION}=`))) return null;
  const [program = "", ...rest] = argv;
  return [program, `--${OPTION}=x11`, ...rest];
}
