// How Start and Spaces tell each other that the pinned repos changed.
import { setShared, shared } from "herdr";

/** The number of the changes. */
const CHANGES = "workbench-start.pinsChanged";

/** It differs after a change, and then the pins that somebody read before are old. */
export const pinsStamp = () => shared(CHANGES);

export const pinsChanged = () => { setShared(CHANGES, (Number(pinsStamp()) || 0) + 1); };
