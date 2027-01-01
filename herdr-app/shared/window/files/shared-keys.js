// The keys in the shared memory of Herdr by which mods tell each other of the open files and their tabs.

/** @typedef {{ key: string, line: number, column: number, id: string }} Goto */

// File key to true for each file with unsaved edits, open or closed.
export const DIRTY = "workbench-editor.dirty";
// File key to what is wrong with an open file: "unsaved" after a failed save, "deleted", or "pending" while a file of all spaces has edits that no draft has yet.
export const TROUBLE = "workbench-editor.trouble";
// Space ID to the file key of its preview, the one tab that the next preview replaces.
export const PREVIEW = "workbench-editor.preview";
// File key to the tab name that its note gave, so that a restart does
// not take the note's own name for one that the person chose.
export const TITLES = "workbench-editor.titles";
// Space ID to what its tab for diffs shows, with the name of that tab.
export const DIFFS = "workbench-changes.diff";
// The place that a file's editor must go to. The editor clears it.
export const GOTO = "workbench-editor.goto";
// File key to true for each file that moves to another space while its Markdown shows as it reads. Its next editor clears it.
export const RENDERED = "workbench-editor.rendered";
// A new value asks each open editor to save.
export const SAVE_ALL = "workbench-editor.save-all";
// True when edits of files save by themselves.
export const AUTOSAVE = "workbench-editor.autosave";
// The ID of each pinned tab to true. The closes of many tabs skip them.
export const PINNED = "workbench-tabs.pinned";
