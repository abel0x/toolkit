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
