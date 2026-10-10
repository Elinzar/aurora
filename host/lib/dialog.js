/**
 * The native file picker.
 *
 * `deno desktop` does not ship an open-dialog binding, so the dialog is the
 * platform's own: AppleScript on macOS, zenity or kdialog on Linux. On
 * Windows the app's own window asks instead — see the `windows` branch —
 * which opens the same Windows dialog with no helper program behind it.
 *
 * When no helper exists — a minimal Linux box with no zenity — this returns
 * `ok: false` with a reason rather than pretending. The caller then falls
 * back to the webview's own `<input type="file">`, which opens the same OS
 * picker, so the user is never blocked by a missing helper.
 *
 * "No helper installed" and "there is no screen to show a dialog on" are the
 * same outcome and the same fallback, and conflating them is worse than it
 * sounds: `zenity` exits non-zero and prints nothing to stdout when it cannot
 * open a display, which is byte-identical to a user who closed the dialog. The
 * old code read that as a cancellation and returned `{ok:true, cancelled:true}`,
 * so `pick()` returned early, the `<input type="file">` fallback never ran, and
 * the agent told the person "cerraste el diálogo sin elegir nada" about a dialog
 * that was never on screen. Headless is the normal case for `deno task app`.
 */
import { FORMAT_FILTERS } from '../../shared/formats.js';

const os = () => Deno.build.os;

/** What "there is no screen" looks like on the way out. `ok:false` is the
 *  part that matters: it is what makes `pick()` fall back to the file input
 *  instead of reporting a cancellation the person never made. */
const NO_DISPLAY_RESULT = {
  ok: false,
  paths: [],
  reason: "no-display",
  reason_es: "Esta sesión no tiene pantalla propia, así que no puedo abrir el diálogo del sistema. Te abro el selector de archivos de la app.",
};

/** @returns {string[]} the argv for a zenity filter pair
 *
 *  GTK abre el diálogo con el **primer** filtro seleccionado. Ese primer
 *  filtro era `Extractos y datos (*.csv)`, así que la ventana abría
 *  mostrando sólo CSV — y el usuario con un Excel en la carpeta veía un
 *  diálogo vacío y concluía que el archivo no estaba. El primer filtro es
 *  ahora "todo lo que el producto lee", y "Todos los archivos" queda
 *  último: alcanzable, nunca por defecto.
 *
 *  Los globs tampoco distinguen mayúsculas, así que un `EXTRACTO.CSV` se ve
 *  igual que un `extracto.csv`. Antes no se veía.
 */
function zenityFilters() {
  return FORMAT_FILTERS.flatMap((f) => [
    `--file-filter=${f.label} | ${f.patterns.join(' ')}`,
    `--file-filter=${f.label} (*${f.patterns.map((p) => p.replace('*', '.*')).join(' ')}) | ${f.patterns.map((p) => p.replace('*', '*.*')).join(' ')}`,
  ]);
}

/**
 * Does this failure mean "there was no screen", rather than "the user
 * cancelled"? Both exit non-zero with empty stdout, so stdout cannot tell
 * them apart and only the helper's own diagnostic can.
 *
 * @param {string} stderr
 */
const NO_DISPLAY = /failed to open display|cannot open display|no display|gtk-warning \*?: .*display/i;

/**
 * Run a file-chooser command and read back the chosen paths.
 *
 * @param {string} cmd
 * @param {string[]} args
 * @returns {Promise<{paths: string[], noDisplay: boolean}>}
 */
async function run(cmd, args) {
  const p = new Deno.Command(cmd, { args, stdin: "null", stdout: "piped", stderr: "piped" });
  const out = await p.output();
  const stderr = new TextDecoder().decode(out.stderr || new Uint8Array());
  // A user who cancels is a normal outcome, not a failure: zenity and
  // osascript both exit non-zero on cancel, and so does kdialog.
  if (!out.success) return { paths: [], noDisplay: NO_DISPLAY.test(stderr) };
  return {
    paths: new TextDecoder().decode(out.stdout).split("\n").map((s) => s.trim()).filter(Boolean),
    noDisplay: NO_DISPLAY.test(stderr),
  };
}

/**
 * @returns {Promise<{ok: boolean, paths: string[], reason?: string, reason_es?: string}>}
 */
export async function openStatements() {
  try {
    /* No display is not a cancellation and not a missing helper: it is the
       known reason this run has no screen at all. Deciding it up front is what
       lets the caller fall back to the file input, which opens a real picker
       in a real browser window even when the host is headless. */
    if (os() === "linux" && !Deno.env.get("DISPLAY") && !Deno.env.get("WAYLAND_DISPLAY")) {
      return {
        ok: false,
        paths: [],
        reason: "no-display",
        reason_es: "Esta sesión no tiene pantalla propia, así que no puedo abrir el diálogo del sistema. Te abro el selector de archivos de la app.",
      };
    }
    if (os() === "darwin") {
      /* Sin filtro, porque `of type` no tiene un equivalente de "todos los
         archivos" y un UTType equivocado esconde el archivo igual que un
         glob equivocado en Linux. Y con `public.image` de más: una foto del
         estado de cuenta es un formato que el producto sabe leer. */
      const script = `choose file with prompt "Elegí tus extractos" of type {"public.comma-separated-values-text","public.tab-separated-values-text","public.plain-text","com.microsoft.excel","org.openxmlformats.spreadsheetml.sheet","org.opendocument.spreadsheet","com.adobe.pdf","public.png","public.jpeg","public.image"} with multiple selections allowed`;
      const { paths, noDisplay } = await run("osascript", ["-e", script]);
      if (noDisplay) return NO_DISPLAY_RESULT;
      return { ok: true, paths };
    }
    if (os() === "windows") {
      /* Windows had a PowerShell script that opened a WinForms dialog.
         PowerShell is a console program: launching it from a graphical app
         gives it a console window, and that window appears and disappears on
         screen. A person watching their own computer reads that as malware,
         and hiding the window does not answer the suspicion — not launching
         a program at all does. Windows has no chooser to call without a
         helper, so the app's own `<input type="file">` opens the same
         Windows dialog, from the window that is already on screen. */
      return {
        ok: false,
        paths: [],
        reason: "windows-web-input",
        reason_es: "Te abro el selector de archivos acá en la ventana: es el mismo diálogo de Windows.",
      };
    }
    // Linux: zenity first, then kdialog.
    const zenity = await run("zenity", [
      "--file-selection",
      "--multiple",
      "--separator=\n",
      ...zenityFilters(),
    ]);
    if (zenity.noDisplay) return NO_DISPLAY_RESULT;
    if (zenity.paths.length) return { ok: true, paths: zenity.paths };
    /* An empty zenity result is ambiguous: it is either cancel or "zenity is
       not installed", and the difference decides whether to try kdialog or
       give up. Running it with a probe distinguishes them without a second
       dialog. */
    const probe = await new Deno.Command("zenity", {
      args: ["--version"],
      stdin: "null",
      stdout: "null",
      stderr: "null",
    }).output().catch(() => ({ success: false }));
    if (!probe.success) {
      const kdialog = await run("kdialog", ["--getopenfilename", ".", zenityFilters().join("\n")]);
      if (kdialog.noDisplay) return NO_DISPLAY_RESULT;
      if (kdialog.paths.length) return { ok: true, paths: kdialog.paths };
      return {
        ok: false,
        paths: [],
        reason: "Este sistema no tiene zenity ni kdialog. Instalá uno, o arrastrá el archivo sobre la ventana.",
      };
    }
    return { ok: true, paths: [] };
  } catch (e) {
    return { ok: false, paths: [], reason: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Read picked files into memory. Size is capped because a statement is a few
 * hundred kilobytes and a 300 MB file is not a statement — refusing is kinder
 * than freezing the window on it.
 *
 * @param {string[]} paths
 * @param {number} [maxBytes]
 */
export async function readPicked(paths, maxBytes = 48 * 1024 * 1024) {
  const out = [];
  for (const path of paths) {
    try {
      const info = await Deno.stat(path);
      if (!info.isFile) continue;
      if (info.size > maxBytes) {
        out.push({ path, name: basename(path), ok: false, reason: `pesa ${Math.round(info.size / 1048576)} MB; demasiado grande para ser un extracto` });
        continue;
      }
      const bytes = await Deno.readFile(path);
      out.push({ path, name: basename(path), ok: true, size: info.size, bytes });
    } catch (e) {
      out.push({ path, name: basename(path), ok: false, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}

function basename(p) {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

export { basename, FORMAT_FILTERS };
