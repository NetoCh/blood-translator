// npm packages in plain JavaScript: old ones that use `require`, and new ones with an `exports` map.
import legacy, { twice, label } from "legacy"; import * as whole from "legacy"; import make from "@scope/fn";
import { which, sub } from "modern"; import { deep } from "modern/sub/deep";
console.log(twice(4), label, legacy.twice === twice, whole.default === legacy, Object.keys(whole).join());
console.log(legacy.where, legacy.data.list.length, legacy.circle, legacy.selfIsExports, legacy.missing);
console.log(make(3)(), make.version, which, sub(2), deep); console.log(legacy.counter(), legacy.counter(), (await import("legacy")).default === legacy);
