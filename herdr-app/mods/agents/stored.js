// What the list keeps in localStorage. Several windows share it, so each change starts from what it has now.

/** The object that is saved under a key, or an empty one. @param {string} key */
export function storedObject(key) {
  const raw = localStorage.getItem(key);
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
