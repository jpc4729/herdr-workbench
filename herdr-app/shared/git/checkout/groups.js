// The changed files of a checkout in groups, and the rows of a list of them.

/** Each file with a conflict is only in the first group. A file with staged changes and later ones is in the other two. @typedef {"conflicts" | "staged" | "changes"} Group */
/** A title has the `count` of its group, and the row of a file has the `file`. @template F @typedef {{ group: Group, count?: number, file?: F }} Row */

/** The groups in their order. @type {Record<Group, string>} */
export const GROUPS = { conflicts: "Conflicts", staged: "Staged", changes: "Not staged" };

/**
 * The files of each group below its title. A review can have thousands, so call this once. `totals` is for a list that has only the first files.
 * @template F @param {Partial<Record<Group, F[]>>} groups @param {Partial<Record<Group, number>>} [totals] @returns {Row<F>[]}
 */
export const groupRows = (groups, totals = {}) => /** @type {Group[]} */ (Object.keys(GROUPS)).flatMap((group) => {
  const files = groups[group] ?? [];
  return files.length ? [{ group, count: totals[group] ?? files.length }, ...files.map((file) => ({ group, file }))] : [];
});

/** The key of a row in its list. A title has no path. @param {Group} group @param {string} [path] */
export const rowKey = (group, path = "") => path ? `${group}:${path}` : `#${group}`;
