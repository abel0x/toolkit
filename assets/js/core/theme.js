/*
   Toolkit: apply the chosen colour theme before the page paints
   Loaded synchronously in the <head> of every page, before the
   stylesheets. Graphite is the default and needs no attribute;
   Midnight sets data-theme="midnight" on <html>. The nav button
   (nav.js) switches the theme and stores the choice.
 */

(function applyTheme() {
  'use strict';

  try {
    if (localStorage.getItem('toolkit-theme') === 'midnight') {
      document.documentElement.dataset.theme = 'midnight';
    }
  } catch {
    // Storage is unavailable (private mode, blocked cookies): keep Graphite.
  }
}());

/* A page shown inside another site's frame can be covered with a decoy to
   trick clicks (clickjacking). GitHub Pages cannot send frame-ancestors and
   browsers ignore it in a meta CSP, so a page framed by another origin hides
   itself and offers a link that opens it in its own tab. */
(function refuseForeignFrames() {
  'use strict';

  let framed = false;
  try {
    framed = window.top !== window.self && window.top.location.origin !== window.location.origin;
  } catch {
    // Reading another origin's location throws: the frame is foreign.
    framed = true;
  }
  if (!framed) return;
  document.documentElement.classList.add('is-framed');
  document.addEventListener('DOMContentLoaded', () => {
    const link = document.createElement('a');
    link.className = 'framed-notice';
    link.href = window.location.href;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = document.documentElement.lang === 'tr'
      ? 'Toolkit başka bir sitenin içinde gösterilmez. Kendi sekmesinde açmak için tıklayın.'
      : 'Toolkit is not shown inside other sites. Click to open it in its own tab.';
    document.body.append(link);
  });
}());
