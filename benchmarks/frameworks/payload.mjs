export const pasteBytes = 4 * 1024 ** 2;
export function pastePayload() {
  const unit = "한글🙂e\u0301",
    n = new TextEncoder().encode(unit).length;
  return unit.repeat(Math.floor(pasteBytes / n)) + "a".repeat(pasteBytes % n);
}
