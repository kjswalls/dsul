/**
 * A page that cannot start reloads itself, once.
 *
 * A phone drops a tab it left in the background and, on return, may open it
 * from its own HTTP cache without asking the server, whatever the headers say.
 * WebKit does not ask the service worker either (measured in WebKitGTK). After
 * a deploy, once the new worker has dropped the old build's files, that HTML
 * names scripts and stylesheets that are 404: nothing drew and nothing said so,
 * a blank page until a refresh (Kirby, 2026-12-31). `location.reload()` does
 * ask the server.
 *
 * Two signs, both only until the app has started (BootMark):
 * - one of the build's own files failed to load;
 * - BOOT_GRACE_MS after `load` the app has still not started. A file can fail
 *   before this script is parsed, and that failure is never heard.
 *
 * At most one reload per BOOT_RETRY_MS for a tab, so a file that is really
 * missing cannot loop, and none when that cannot be remembered.
 * After the start nothing here acts: a reload then could cost typed text, and
 * the error boundaries (app/error.tsx) already say what happened.
 *
 * ES5 and self-contained: it runs before React, from app/layout.tsx.
 */
export const BOOTED_ATTR = 'data-booted';
export const BOOT_RETRY_KEY = 'dsul-boot-retry';
export const BOOT_GRACE_MS = 10_000;
export const BOOT_RETRY_MS = 5 * 60_000;

export const BOOT_RECOVERY =
  '(function(){try{' +
  'var r=document.documentElement,going=false;' +
  `function up(){return r.hasAttribute(${JSON.stringify(BOOTED_ATTR)})}` +
  'function again(){if(going||up())return;try{' +
  `var k=${JSON.stringify(BOOT_RETRY_KEY)},n=Date.now(),t=Number(sessionStorage.getItem(k));` +
  `if(t&&n-t<${BOOT_RETRY_MS})return;` +
  'sessionStorage.setItem(k,String(n));going=true;location.reload()}catch(e){}}' +
  "window.addEventListener('error',function(e){" +
  "var el=e.target,u=el&&(el.tagName==='SCRIPT'?el.src:el.tagName==='LINK'&&el.rel==='stylesheet'?el.href:'');" +
  "if(u&&u.indexOf(location.origin+'/_next/static/')===0)again()},true);" +
  `window.addEventListener('load',function(){setTimeout(again,${BOOT_GRACE_MS})})` +
  '}catch(e){}})()';

/** The app has started: from here a failed file is an error boundary's to report. */
export function markBooted(): void {
  document.documentElement.setAttribute(BOOTED_ATTR, '');
}
