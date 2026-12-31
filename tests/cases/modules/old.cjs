var loaded = 0; loaded++;
module.exports = { join: function () { return Array.prototype.join.call(arguments, "/"); }, loaded: loaded };
