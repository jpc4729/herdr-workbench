// What this window shows now: its space and its tab.
import { spaces } from "herdr";

export const activeSpace = () => spaces().find((space) => space.active);
export const activeTab = () => activeSpace()?.tabs.find((tab) => tab.active);
/** The space and the tab, to see that the user went elsewhere. */
export const shownPlace = () => `${activeSpace()?.id}/${activeTab()?.id}`;
