// Dates: the computer's clock, and arithmetic that doesn't depend on when the test runs.
const t = Date.now(), d = new Date();
console.log(t > Date.UTC(2025, 0, 1), Math.abs(d.getTime() - t) < 1000, Number.isInteger(t));
let turns = 0; for (const from = Date.now(); Date.now() - from < 5;) turns++; console.log(turns > 0);
await new Promise<void>((r) => setTimeout(r, 20)); console.log(Date.now() - t >= 20);
const day = new Date(Date.UTC(2024, 1, 29, 12, 30, 5, 7)); console.log(day.toISOString(), day.toJSON(), day.getTime(), JSON.stringify({ day }));
day.setUTCFullYear(2025); console.log(day.toISOString(), new Date("2024-03-10T01:02:03Z").getUTCDay(), new Date(NaN).getTime(), Date.parse("2020-01-01"));
console.log([new Date(0)], new Date(86400000) > new Date(0), typeof Date());
