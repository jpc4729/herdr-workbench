// The command that reads CPU, RAM and disk, what its output says, and how the numbers show.

// One cheap command for all three: the cores and RAM size, the page counts,
// each process's recent CPU share, and the Data volume's space, in sections
// split by `--`. `top -l` would take a second. C numbers, so `ps` never prints 0,5.
export const SCRIPT = [
  "export LC_ALL=C",
  "/usr/sbin/sysctl -n hw.ncpu hw.memsize",
  "echo --",
  "/usr/bin/vm_stat",
  "echo --",
  "/bin/ps -A -o %cpu=",
  "echo --",
  "/bin/df -k /System/Volumes/Data",
].join("; ");

/** @param {string | undefined} s */
const num = (s) => (/^\d+(\.\d+)?$/.test(s ?? "") ? Number(s) : NaN);

// vm_stat's counts by name ("Pages wired down": 235650) and its page size.
/** @param {string} text */
function pages(text) {
  /** @type {Record<string, number>} */
  const count = {};
  for (const m of text.matchAll(/^"?([^":\n]+)"?:\s+(\d+)\.$/gm)) count[m[1]] = Number(m[2]);
  return { size: num(text.match(/page size of (\d+) bytes/)?.[1]), count };
}

// The output of SCRIPT as { cores, cpu, ram: { used, total }, disk: { free, total } }:
// cpu in percent, the rest in bytes; null when a section is missing or odd.
// CPU is the sum of the processes' shares over the cores, at most 100. RAM used
// is what Activity Monitor counts: app memory (anonymous less purgeable), wired
// and compressed pages.
/** @param {string} stdout */
export function parse(stdout) {
  const [sizes, vm, ps, df] = stdout.split(/^--$/m).map((s) => s.trim());
  if (df === undefined) return null;
  const [cores, memsize] = sizes.split("\n").map(num);
  const { size, count } = pages(vm);
  const shares = ps.split("\n").map((l) => num(l.trim()));
  const [, blocks, , available] = df.split("\n").at(-1).trim().split(/\s+/).map(num);
  const v = {
    cores,
    cpu: Math.min(100, shares.reduce((a, b) => a + b, 0) / cores),
    ram: {
      used: (count["Anonymous pages"] - count["Pages purgeable"] + count["Pages wired down"] + count["Pages occupied by compressor"]) * size,
      total: memsize,
    },
    disk: { free: available * 1024, total: blocks * 1024 },
  };
  const all = [cores, v.cpu, v.ram.used, v.ram.total, v.disk.free, v.disk.total];
  return all.every(Number.isFinite) && cores > 0 && memsize > 0 && blocks > 0 ? v : null;
}

// RAM in GB as Activity Monitor gives it (2^30 bytes), disk in GB as Finder
// gives it (10^9 bytes).
const GiB = 2 ** 30;
const GB = 1e9;
/** @param {number} bytes */
const diskGB = (bytes) => (bytes < 10 * GB ? (bytes / GB).toFixed(1) : String(Math.round(bytes / GB)));

/** @typedef {NonNullable<ReturnType<typeof parse>>} Reading */

/** The parts in their order, also when nobody can read them. */
export const LABELS = ["CPU", "RAM", "Disk"];

/** @param {number} x */
const pct = (x) => `${Math.round(x * 100)}%`;

// What the bar shows: the use of CPU and RAM, and the free disk space. `warn` at high use: CPU or
// RAM at 90% and up, disk with less than 10% or 20 GB free.
/** @param {Reading} v @returns {{ key: "cpu" | "ram" | "disk", label: string, value: string, warn: boolean }[]} */
export function parts(v) {
  const ram = v.ram.used / v.ram.total;
  return [
    { key: "cpu", label: "CPU", value: `${Math.round(v.cpu)}%`, warn: v.cpu >= 90 },
    { key: "ram", label: "RAM", value: pct(ram), warn: ram >= 0.9 },
    { key: "disk", label: "Disk", value: `${diskGB(v.disk.free)}G`, warn: v.disk.free / v.disk.total < 0.1 || v.disk.free < 20 * GB },
  ];
}

// The exact numbers, for the dialog: each value and what it is a part of.
/** @param {Reading} v */
export function details(v) {
  const exact = {
    cpu: { value: `${v.cpu.toFixed(1)}%`, of: `of ${v.cores} cores` },
    ram: { value: `${(v.ram.used / GiB).toFixed(2)} GB used`, of: `of ${(v.ram.total / GiB).toFixed(2)} GB (${pct(v.ram.used / v.ram.total)})` },
    disk: { value: `${(v.disk.free / GB).toFixed(2)} GB free`, of: `of ${(v.disk.total / GB).toFixed(2)} GB (${pct(v.disk.free / v.disk.total)})` },
  };
  return parts(v).map(({ key, label, warn }) => ({ key, label, warn, ...exact[key] }));
}

// The same for the tooltip, one line each.
/** @param {Reading} v */
export const tip = (v) => details(v).map(({ label, value, of }) => `${label} ${value} ${of}`).join("\n");

/** Whether both have the same numbers. @param {Reading | null} a @param {Reading | null} b */
export const sameReading = (a, b) => a === b || Boolean(a && b && a.cpu === b.cpu && a.cores === b.cores
  && a.ram.used === b.ram.used && a.ram.total === b.ram.total && a.disk.free === b.disk.free && a.disk.total === b.disk.total);
