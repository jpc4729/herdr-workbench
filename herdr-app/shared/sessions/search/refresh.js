// Reads what is new in the files of a machine into its search index.
import { request } from "../request.js";

/** Calls `done` after each of the two stages, because the exports can take longer. @param {string} machine @param {() => boolean} wanted whether somebody still waits @param {(warnings: string[]) => void} done */
export async function refreshIndex(machine, wanted, done) {
  for (const stage of ["main", "exports"]) {
    if (!wanted()) return;
    const { warnings = [], more } = await request(machine, { op: "refresh", stage });
    if (!wanted()) return;
    done(warnings);
    if (!more) return;
  }
}
