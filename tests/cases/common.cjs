// A CommonJS program, as older Node programs are written.
const path = require("./modules/old.cjs"), legacy = require("legacy");
console.log(path.join("a", "b"), typeof legacy, this === exports, this === module.exports, typeof require, typeof __filename);
exports.x = 1; console.log(module.exports, require("./modules/old.cjs") === path, path.loaded);
try { require("not-installed"); } catch (e) { console.log(e.code); }
if (path) return console.log("a file may return");
console.log("never");
