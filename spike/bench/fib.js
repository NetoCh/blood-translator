function fib(n) { return n < 2 ? n : fib(n - 1) + fib(n - 2) }
console.log(fib(Number(globalThis.process ? process.argv[2] : N)))
