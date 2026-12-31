// Decorators and `accessor` are newer than Node 18.
const mark = (f, c) => { c.addInitializer(function () { this.marked = c.name; }); return f; };
export class Lowered { accessor size = 2; @mark go() { return this.size * 2; } }
