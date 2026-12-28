export function counted(n: number, one: string, many = one + "s") {
  return n.toLocaleString() + " " + (n === 1 ? one : many);
}
