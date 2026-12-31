// A promise that fails with nobody listening ends the program with status 1; one that is heard later doesn't.
const late = Promise.reject(new Error("heard in time")); late.catch((e) => console.log("heard", e.message));
async function quiet() { try { await Promise.reject(1); } catch { console.log("caught"); } } await quiet();
setTimeout(() => console.log("never printed"), 50);
setTimeout(() => { console.log("before"); void Promise.reject(new TypeError("unheard")); Promise.resolve().then(() => console.log("jobs still run")); }, 1);
