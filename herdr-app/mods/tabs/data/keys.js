// Reads and writes the keys.json of Herdr.
import { appHome, readTextFile, writeTextFile } from "herdr";

const path = () => `${appHome()}/keys.json`;

export async function readKeys() {
  const text = await readTextFile(path());
  if (text === null) throw Error("There is no keys.json yet.");
  return text;
}

/** The name of a copy that does not exist yet. @param {string} start */
export async function freeCopy(start) {
  for (let i = 1; ; i++) {
    const name = `${start}${i > 1 ? `-${i}` : ""}`;
    if (await readTextFile(`${appHome()}/${name}`) === null) return name;
  }
}

/** Writes the keys, after a copy of the file as it was. @param {string} old @param {string} next @param {string} start the name of the copy */
export async function saveKeys(old, next, start) {
  await writeTextFile(`${appHome()}/${await freeCopy(start)}`, old, null);
  await writeTextFile(path(), next, old);
}
