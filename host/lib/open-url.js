/*
 * Ask the desktop to open a URL in whatever the system uses for it.
 * ---------------------------------------------------------------
 * One owner for this fact. The sign-in page and the application's browser
 * fallback must not each invent their own way to ask Windows for a browser.
 *
 * Windows, and why each command is on this list:
 *
 *  · `rundll32 url.dll,FileProtocolHandler <url>` is the shell's own handler.
 *    It receives the URL as one process argument and never parses it as a
 *    command line.
 *
 *  · `cmd /c start "" <url>` is NOT on this list. cmd.exe parses its command
 *    line a second time, and `&` separates one command from the next. An
 *    authorization URL carries one `&` per parameter, so the browser got the
 *    request cut at the first one. Measured against a local server: a
 *    three-parameter URL arrived complete through rundll32 and as a single
 *    parameter through cmd. That truncation was the `invalid_authorize_request`
 *    answer from OpenAI.
 *
 *  · `explorer <url>` stays last. Explorer is a file manager: it sometimes
 *    opens the default browser and sometimes opens nothing at all, silently.
 *
 * Every attempt passes `windowsHide`. A console program started from a GUI
 * process on Windows gets a console window of its own unless the process is
 * created with CREATE_NO_WINDOW. A PowerShell window that flashes open and
 * shut looks like malware to the person using the computer, and `-WindowStyle
 * hidden` does not prevent it: the window exists before PowerShell reads that
 * argument.
 *
 * The result names the command and never the URL. A returning sign-in carries
 * `id_token_hint` in that address, and that is a token: it must not reach a
 * log.
 *
 * @param {string} url
 * @returns {{ started:boolean, command?:string, refused:string[] }}
 */
export function openUrl(url) {
  /** @type {[string, string[]][]} */
  const candidates = [];
  if (Deno.build.os === "windows") {
    candidates.push(["rundll32", ["url.dll,FileProtocolHandler", url]], ["explorer", [url]]);
  } else if (Deno.build.os === "darwin") {
    candidates.push(["open", [url]]);
  } else {
    candidates.push(["xdg-open", [url]]);
  }
  /** @type {string[]} */
  const refused = [];
  for (const entry of candidates) {
    const command = entry[0], args = entry[1];
    try {
      const process = new Deno.Command(command, {
        args,
        stdin: "null",
        stdout: "null",
        stderr: "null",
      }).spawn();
      /* Do not wait for the handler: a browser stays alive until its window
         closes, and the app has nothing to do with that lifetime. */
      void process.status.catch(() => {});
      return { started: true, command, refused };
    } catch (error) {
      refused.push(command + ": " + (error instanceof Error ? error.message : String(error)));
    }
  }
  return { started: false, refused };
}
