/** Discover the editing hosts owned by a formatting walk. A false plugin
 * shell may contain real fields; a true host owns only its own text and
 * never transfers formatting rights to a nested editing host or control.
 * @param {Element} root
 * @returns {HTMLElement[]}
 */
export function authoredEditingHosts(root: Element): HTMLElement[];
/** Identify independently owned controls and editing hosts inside a subtree.
 * @param {Node} node
 * @returns {boolean}
 */
export function hasProtectedDomContent(node: Node): boolean;
/** Normalize only authored text leaves, without walking into independently
 * owned controls or modifying their text-node identities. Node.normalize() on
 * a whole editing host is recursive, so invoking it directly also normalizes
 * locked input/widget descendants.
 * @param {Node | null} root
 * @returns {void}
 */
export function normalizeAuthoredText(root: Node | null): void;
/** Author-created line breaks and images are content even without text.
 * @param {Node} node
 * @returns {boolean}
 */
export function hasInlineContent(node: Node): boolean;
/**
 * Remove empty inline wrapper tags and normalize text nodes.
 * Called after any DOM mutation that unwraps/removes inline formatting.
 * @param {Node | null} parent
 * @returns {void}
 */
export function removeEmptyInlineTags(parent: Node | null): void;
