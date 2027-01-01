// What a recording says of itself, as scripts/listen.swift writes it.

/** `names` are those of the `languages`. @typedef {{ state: string, text: string, level: number, language: string, languages: string[], names: string[], error: string, note?: string }} Live */

/** Whether the recording ended, and the last words come. @param {Live} live */
export const isWriting = ({ state }) => ["finishing", "paste", "done"].includes(state);

/** @param {Live} live @param {string} id */
export const languageName = ({ names, languages }, id) => names?.[languages.indexOf(id)] || id;
