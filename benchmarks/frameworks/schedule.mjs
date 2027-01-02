export const BLOCK = 10 * 1024;
// A whole block ends in CRLF. Emit saturation markers between blocks to
// preserve UTF-8 and terminal escape sequences in the measured payload.
export function probeSchedule(total, rate) {
  if (rate) {
    const duration = (total * 1000) / rate,
      count = Math.max(1, Math.ceil(duration / 2000));
    return Array.from({ length: count }, (_, i) =>
      Math.floor((duration * (i + 0.5)) / count),
    );
  }
  const blocks = Math.floor(total / BLOCK);
  if (blocks < 2) return [0];
  const count = Math.min(
    blocks - 1,
    32,
    Math.max(4, Math.ceil(total / (4 * 1024 ** 2))),
  );
  return Array.from(
    { length: count },
    (_, i) =>
      BLOCK *
      Math.min(
        blocks - 1,
        Math.max(1, Math.round((blocks * (i + 0.5)) / count)),
      ),
  );
}
