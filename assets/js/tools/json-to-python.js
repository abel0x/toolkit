/* Toolkit: assets/js/tools/json-to-python.js
   JSON to Python; the work happens in core/json-code.js. */
(function initJsonToPython() {
  'use strict';
  if (!window.ToolkitJsonCode) return;
  window.ToolkitJsonCode.mount({
    language: "python",
    prefix: "j2c",
    options: {"style": "j2cStyle"}
  });
}());
