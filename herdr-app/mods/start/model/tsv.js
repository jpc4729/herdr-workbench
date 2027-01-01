// The rows of a tab-separated list, with blank lines dropped.
/** @param {string} tsv */
export const tsvRows = (tsv) => (tsv ?? "").split("\n").filter((l) => l.trim()).map((l) => l.split("\t"));
