// The signed-out page of either app, /signed-out/: initSignedOut (src/scripts/signed-out.ts) for this document, its window and its fetch.
import { initSignedOut } from '../signed-out.ts';

initSignedOut(document, window, window.fetch.bind(window));
