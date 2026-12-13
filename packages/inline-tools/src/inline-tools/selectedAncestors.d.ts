/** Change matching ancestors only around the selected text, never the rest
 * of a shared wrapper. Callers restore their logical bookmarks after editing.
 * Editing hosts and widget internals are not formatting ancestors.
 * @param {Range} range
 * @param {(element: HTMLElement) => boolean} matches
 * @param {(element: HTMLElement) => void} edit
 * @returns {void}
 */
export function editSelectedAncestors(range: Range, matches: (element: HTMLElement) => boolean, edit: (element: HTMLElement) => void): void;
