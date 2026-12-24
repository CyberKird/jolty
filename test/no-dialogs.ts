// Import this first in every test that runs inside Electron: whatever goes wrong is written to the console and ends the run. Electron's
// own answer to an error in the main process is a dialog on the user's desktop, which then waits there for a click.
import { app, dialog } from 'electron'

const end = (what: string, e: unknown): void => {
  console.error(`${what}:`, e)
  app.exit(1)
}
process.on('uncaughtException', (e) => end('uncaught exception', e))
process.on('unhandledRejection', (e) => end('unhandled rejection', e))
dialog.showErrorBox = (title, content) => end(title, content)
// a run that hangs ends as well
setTimeout(() => end('timeout', `still running after ${process.env.TEST_LIMIT_S || 240} s`), Number(process.env.TEST_LIMIT_S || 240) * 1000).unref()
