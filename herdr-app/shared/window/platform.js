// The words that depend on the system of this computer.
import { window } from "herdr";

export const onMac = () => window()?.platform === "macos";

/** What a menu calls the command that shows a file outside Herdr. */
export const revealLabel = () => onMac() ? "Reveal in Finder" : "Open the folder";
