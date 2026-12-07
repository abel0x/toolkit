/* Toolkit: assets/js/tools/json-to-java.js
   JSON to Java; the work happens in core/json-code.js. */
(function initJsonToJava() {
  'use strict';
  if (!window.ToolkitJsonCode) return;
  window.ToolkitJsonCode.mount({
    language: "java",
    prefix: "j2c",
    options: {"style": "j2cStyle", "annotations": "j2cAnnotations"}
  });
}());
