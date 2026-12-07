/* Toolkit: assets/js/tools/json-to-csharp.js
   JSON to C#; the work happens in core/json-code.js. */
(function initJsonToCsharp() {
  'use strict';
  if (!window.ToolkitJsonCode) return;
  window.ToolkitJsonCode.mount({
    language: "csharp",
    prefix: "j2c",
    options: {"style": "j2cStyle", "annotations": "j2cAnnotations"}
  });
}());
