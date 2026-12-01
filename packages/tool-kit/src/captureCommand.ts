import { captureDir, captureStatus, setCaptureEnabled } from "./callCapture";
import { captureReport } from "./callCaptureMatch";
import { tidyHomePath } from "./hookRunner";

/**
 * `<hook binary> capture on|off|status|report`, shared by every adapter that
 * captures. The switch is one file for the whole machine
 * (`~/.ascenda/capture/enabled`), so turning it on from any agent's CLI turns
 * it on for all of them, and `off` deletes every agent's records.
 */
const usage = (binaryName: string) => `Usage: ${binaryName} capture <on|off|status|report>

  on       Start recording, around each tool call, which lines of which files
           changed in the working tree. Kept on this machine only, as keyed
           hashes: no file contents, no paths in clear. Nothing is sent.
  off      Stop, and delete every capture record and the capture salt.
  status   Say whether capture is on and how much it holds.
  report   --repo <dir> [--repo <dir> ...] --since <date> [--until <date>]
           [--author <email> ...] [--hunks <file>]
           Count, for commits on each repository's default branch, how many
           hunks an agent's call wrote, how many were written outside the
           captured calls, and how many cannot be told. Prints counts only.`;

function takeAll(argv: string[], flag: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === flag && argv[i + 1]) out.push(argv[++i]);
  return out;
}

export async function runCaptureCommand(argv: string[], binaryName: string, write: (text: string) => void = (t) => process.stdout.write(t)): Promise<number> {
  const sub = argv[0];
  if (sub === "on") {
    setCaptureEnabled(true);
    write(`Capture is on. Records stay in ${tidyHomePath(captureDir())} and are never sent.\n`);
    return 0;
  }
  if (sub === "off") {
    setCaptureEnabled(false);
    write("Capture is off. Every capture record and the capture salt were deleted.\n");
    return 0;
  }
  if (sub === "status") {
    const s = captureStatus();
    const lines = [
      `capture: ${s.enabled ? "on" : "off"}${s.forcedBy ? " (set by ASCENDA_CALL_CAPTURE)" : ""}`,
      ...(s.enabledSince ? [`on since: ${s.enabledSince}`] : []),
      `records: ${s.records} in ${s.dayFiles} day file(s), ${Math.round(s.bytes / 1024)} KB`,
      ...(s.firstDay ? [`days: ${s.firstDay} to ${s.lastDay}`] : []),
      `pruned day files: ${s.pruned}`
    ];
    write(`${lines.join("\n")}\n`);
    return 0;
  }
  if (sub === "report") {
    const repos = takeAll(argv, "--repo");
    const since = takeAll(argv, "--since")[0];
    if (!repos.length || !since) {
      write(`${usage(binaryName)}\n`);
      return 2;
    }
    const report = await captureReport({
      repos,
      since,
      until: takeAll(argv, "--until")[0],
      authors: takeAll(argv, "--author"),
      hunksFile: takeAll(argv, "--hunks")[0]
    });
    write(`${JSON.stringify(report, null, 2)}\n`);
    return 0;
  }
  write(`${usage(binaryName)}\n`);
  return sub === "-h" || sub === "--help" ? 0 : 2;
}
