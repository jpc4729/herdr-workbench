// The changes below a folder, one after the other.
import { watchFolder } from "herdr";

export class FolderChanges {
  /** @param {string} folder */
  constructor(folder) {
    this.folder = folder;
    this.next = watchFolder(folder);
    this.cancelled = false;
  }

  cancel() {
    this.cancelled = true;
    this.next.cancel();
  }

  /** Gives the paths of each change to `seen`, and ends when that gives false or when the watch fails. @param {(paths: string[]) => boolean} seen */
  async follow(seen) {
    try {
      for (;;) {
        const paths = await this.next;
        if (this.cancelled || !paths.length || !seen(paths)) return;
        this.next = watchFolder(this.folder);
      }
    } catch {}
  }
}
