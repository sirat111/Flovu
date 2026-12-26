/**
 * Wie dieses Werkzeug pnpm wieder aufruft: pnpm nennt sich selbst in `npm_execpath`, als Skript für Node oder als
 * eigenständiges Programm. Ohne Shell, denn unter Windows wäre `pnpm.cmd` nur über eine aufrufbar.
 * @param {NodeJS.ProcessEnv} env
 * @param {string[]} args
 */
export function pnpmCommand(env, args) {
  const execPath = env.npm_execpath;
  if (typeof execPath !== 'string' || execPath === '') {
    throw new Error('npm_execpath fehlt, nur über pnpm starten.');
  }
  return /\.[cm]?js$/i.test(execPath)
    ? { command: process.execPath, args: [execPath, ...args] }
    : { command: execPath, args };
}
