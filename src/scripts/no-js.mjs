/**
 * The one inline classic script of every page: it swaps the no-js class for
 * js before the first paint. The layouts write this text with
 * <script is:inline set:html={noJsScript} />, and astro.config.mjs adds its
 * SHA-256 to the Content Security Policy's script-src, because Astro does not
 * hash is:inline scripts itself. One text, so the hash always matches.
 */
export const noJsScript = "document.documentElement.classList.replace('no-js', 'js');";
