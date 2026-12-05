/** The element property that records where an element lives in the code: a
 *  repo-relative directory (`.` for the repository root). Written by the
 *  repository scan (TEA-165) and read back by later scans to match elements;
 *  drift watch (TEA-87) will use it too. Namespaced like `c4hero.icon` and
 *  `c4hero.status`, so Structurizr tooling carries it as an ordinary property. */
export const CODE_PATH_PROPERTY = 'c4hero.path'
