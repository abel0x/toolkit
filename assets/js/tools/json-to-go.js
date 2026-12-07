/* Toolkit: assets/js/tools/json-to-go.js
   JSON to Go; the work happens in core/json-code.js. */
(function initJsonToGo() {
  'use strict';
  if (!window.ToolkitJsonCode) return;
  window.ToolkitJsonCode.mount({
    language: "go",
    prefix: "j2c",
    options: {"omitempty": "j2cOmitEmpty", "pointers": "j2cPointers"}
  });
}());
