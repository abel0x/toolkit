/* Toolkit: assets/js/tools/json-to-typescript.js
   JSON to TypeScript; the work happens in core/json-code.js. */
(function initJsonToTypeScript() {
  'use strict';
  if (!window.ToolkitJsonCode) return;
  window.ToolkitJsonCode.mount({
    language: "typescript",
    prefix: "ts",
    options: {"style": "tsStyle", "exported": "tsExport"}
  });
}());
