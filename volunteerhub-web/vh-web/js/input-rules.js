"use strict";

// All entry points use the same contact and text rules. These patterns check
// structure only. Firebase Auth verifies ownership of the sign-in address.
const InputRules = {
  email: /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/,
  emailLimit: 254,
  // A single-line field rejects all controls. Notes may include tabs and newlines.
  lineControls: /[\x00-\x1f\x7f]/,
  bodyControls: /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/,
  phoneDigits: value => value.replace(/[\s\-().]/g, ""),
};

if (typeof module !== "undefined") module.exports = InputRules;
