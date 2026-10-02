/**
 * The native file picker.
 *
 * `deno desktop` does not ship an open-dialog binding, so the dialog is the
 * platform's own: AppleScript on macOS, zenity or kdialog on Linux, and the
 * WinForms dialog on Windows. Each is the dialog the user already knows,
 * with their own file-type filters and their own recent folders.
 *
 * When no helper exists — a minimal Linux box with no zenity — this returns
 * `ok: false` with a reason rather than pretending. The caller then falls
 * back to the webview's own `<input type="file">`, which opens the same OS
 * picker, so the user is never blocked by a missing helper.
 */

const STATEMENT_FILTER = [
  ["csv", "Extractos y datos"],
  ["pdf", "PDF"],
  ["xlsx", "Hojas de cálculo"],
  ["xls", "Excel 97-2003"],
  ["ods", "OpenDocument"],
  ["tsv", "Valores separados por tabulador"],
  ["txt", "Texto"],
  ["json", "JSON"],
];

const os = () => Deno.build.os;

/** @returns {string[]} the argv for a zenity filter pair */
function zenityFilters() {
  return STATEMENT_FILTER.flatMap(([ext, label]) => [`--file-filter=${label} (*.${ext}) | *.*.${ext}`, `--file-filter=${label} | *.${ext}`]);
}

/**
 * Run a file-chooser command and read back the chosen paths.
 *
 * @param {string} cmd
 * @param {string[]} args
 * @returns {Promise<string[]>}
 */
async function run(cmd, args) {
  const p = new Deno.Command(cmd, { args, stdout: "piped", stderr: "null" });
  const out = await p.output();
  // A user who cancels is a normal outcome, not a failure: zenity and
  // osascript both exit non-zero on cancel, and so does kdialog.
  if (!out.success) return [];
  return new TextDecoder().decode(out.stdout).split("\n").map((s) => s.trim()).filter(Boolean);
}

/**
 * @returns {Promise<{ok: boolean, paths: string[], reason?: string}>}
 */
export async function openStatements() {
  try {
    if (os() === "darwin") {
      const script = `choose file with prompt "Elegí tus extractos" of type {"com.microsoft.excel","public.comma-separated-values-text","public.plain-text","public.pdf"} with multiple selections allowed`;
      const paths = await run("osascript", ["-e", script]);
      return { ok: true, paths };
    }
    if (os() === "windows") {
      const ps = [
        "Add-Type -AssemblyName System.Windows.Forms;",
        "$d = New-Object System.Windows.Forms.OpenFileDialog;",
        "$d.Multiselect = $true;",
        "$d.Filter = 'Extractos|*.csv;*.pdf;*.xlsx;*.xls;*.ods;*.tsv;*.txt;*.json|Todos|*.*';",
        "if ($d.ShowDialog() -eq 'OK') { $d.FileNames -join \"`n\" }",
      ].join(" ");
      const paths = await run("powershell", ["-NoProfile", "-Command", ps]);
      return { ok: true, paths };
    }
    // Linux: zenity first, then kdialog.
    const zenity = await run("zenity", [
      "--file-selection",
      "--multiple",
      "--separator=\n",
      ...zenityFilters(),
    ]);
    if (zenity.length) return { ok: true, paths: zenity };
    /* An empty zenity result is ambiguous: it is either cancel or "zenity is
       not installed", and the difference decides whether to try kdialog or
       give up. Running it with a probe distinguishes them without a second
       dialog. */
    const probe = await new Deno.Command("zenity", {
      args: ["--version"],
      stdout: "null",
      stderr: "null",
    }).output().catch(() => ({ success: false }));
    if (!probe.success) {
      const kdialog = await run("kdialog", ["--getopenfilename", ".", "Extractos|*.csv *.pdf *.xlsx *.xls *.ods *.tsv *.txt *.json|Todos|*"]);
      if (kdialog.length) return { ok: true, paths: kdialog };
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

export { basename, STATEMENT_FILTER };
