// What the commands of the mod write, for its tests.

// Shortened macOS output for a 12-core, 18 GB Mac.
export const SAMPLE = `12
19327352832
--
Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages wired down:                             235650.
Pages purgeable:                                   2.
Anonymous pages:                              281635.
Pages stored in compressor:                   933482.
Pages occupied by compressor:                 462547.
--
142.3
120.9
 96.8
--
Filesystem   1024-blocks      Used Available Capacity iused      ifree %iused  Mounted on
/dev/disk3s5   971350180 460728756 480781124    49% 6474379 4807811240    0%   /System/Volumes/Data
`;

/** One line of `ps`. */
export const ps = (pid, parent, comm, { uid = 501, state = "S", cpu = "1.5", kb = 2048, start = "Mon Dec 28 10:00:00 2026" } = {}) => `${pid} ${parent} ${uid} ${state} ${cpu} ${kb} ${start} ${comm}`;
export const PS = [
  ps(1, 0, "/sbin/launchd", { uid: 0 }), ps(20, 1, "/Applications/Herdr.app/Contents/MacOS/herdr-app"), ps(21, 1, "/Users/me/.local/bin/herdr-core"), ps(22, 1, "/opt/my core"),
  ps(30, 20, "login"), ps(31, 30, "/bin/sh"), ps(32, 31, "ps"), ps(40, 1, "/usr/sbin/loginwindow"), ps(41, 1, "/usr/bin/root-tool", { uid: 0 }), ps(42, 1, "gone", { state: "Z" }),
  ps(50, 1, "/Apps/Slow Tool.app/Slow Tool", { cpu: "250.0", kb: 1024 }), ps(51, 1, "node", { cpu: "3.0", kb: 3 * 1024 * 1024, start: "Mon Dec  7 09:00:00 2026" }), "a line that ps never writes",
];
/** The output of the list with these processes. */
export const listed = (lines) => ["501", "31", ...lines, ""].join("\n");
