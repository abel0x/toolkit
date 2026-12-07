/* Toolkit: assets/js/tools/json-to-rust.js
   JSON to Rust; the work happens in core/json-code.js. */
(function initJsonToRust() {
  'use strict';
  if (!window.ToolkitJsonCode) return;
  window.ToolkitJsonCode.mount({
    language: "rust",
    prefix: "j2c",
    options: {"style": "j2cStyle", "skipNone": "j2cSkipNone"}
  });
}());
