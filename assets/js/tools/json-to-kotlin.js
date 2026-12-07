/* Toolkit: assets/js/tools/json-to-kotlin.js
   JSON to Kotlin; the work happens in core/json-code.js. */
(function initJsonToKotlin() {
  'use strict';
  if (!window.ToolkitJsonCode) return;
  window.ToolkitJsonCode.mount({
    language: "kotlin",
    prefix: "j2c",
    options: {"annotations": "j2cAnnotations"}
  });
}());
