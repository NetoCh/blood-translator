export let counter = 0; export function bump() { counter++; }
export interface Shape { side: number }
export enum Kind { A, B = "b" }
export const { x: picked, ...others } = { x: 1, y: 2, z: 3 };
export class Thing { static label = "thing"; }
export default "the default";
