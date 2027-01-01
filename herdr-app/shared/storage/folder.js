// Where Workbench saves each kind of its data: the artifacts, the checks and the recipes.
import { appHome } from "herdr";
import { dataHome } from "../paths.js";

/** @param {string} kind */
export const dataFolder = (kind) => `${dataHome(appHome())}/data/${kind}`;
