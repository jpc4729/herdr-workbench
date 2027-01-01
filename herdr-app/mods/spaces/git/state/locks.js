// The locks of the Git commands. All copies of the sidebar share them, so that two of them never write to one checkout at once.

/** @import { Operation } from "../model/commands.js" */
// Herdr shares the module across copies. A cancelled task can miss its finally block, so a lock keeps only the deadline
// of its owner, never the sidebar itself.
/** @typedef {{ expires: number }} Owner */
/** @template T @typedef {{ owner: Owner, value: T }} Lock */

/** By the common Git folder of a repo: its fetch, pull, push, sync, commit or removal. @type {Map<string, Lock<Operation>>} */
const network = new Map();
/** By the Git folder of a checkout: its stash, pop, abort or commit. @type {Map<string, Lock<string>>} */
const checkouts = new Map();
/** By the common Git folder: a stash or pop, because linked checkouts share refs/stash. @type {Map<string, Lock<Operation>>} */
const stashes = new Map();

/** The locks of one kind, as one owner takes them. A read sees those of all owners. @template T */
class GitLocks {
  /** @param {Map<string, Lock<T>>} locks @param {Owner} owner */
  constructor(locks, owner) {
    this.locks = locks;
    this.owner = owner;
  }

  /** @param {string} key */
  get(key) {
    const lock = this.locks.get(key);
    if (lock && lock.owner.expires <= Date.now()) {
      this.locks.delete(key);
      return;
    }
    return lock?.value;
  }

  /** @param {string} key */
  has(key) {
    return this.get(key) !== undefined;
  }

  get size() {
    for (const key of this.locks.keys()) this.get(key);
    return this.locks.size;
  }

  /** @param {string} key @param {T} value */
  set(key, value) {
    if (this.owner.expires === Infinity) this.locks.set(key, { owner: this.owner, value });
  }

  /** @param {string} key */
  delete(key) {
    if (this.locks.get(key)?.owner === this.owner) this.locks.delete(key);
  }
}

/** @param {Owner} owner */
export const locksOf = (owner) => ({ net: new GitLocks(network, owner), busy: new GitLocks(checkouts, owner), stashing: new GitLocks(stashes, owner) });
