import type { IPty } from "node-pty";
import { loadWindowBinding } from "../shared/owner-auth";

// The Unix backend exposes its master descriptor outside the shared IPty API.
// Never guess from output when a different backend or an older module is used.
export function hiddenInputReader(pty: IPty) {
  try {
    const fd = (pty as IPty & { fd?: number }).fd;
    if (fd === undefined || !Number.isSafeInteger(fd) || fd < 0) return;
    const read = loadWindowBinding("darwin").hiddenInput;
    if (read) return () => read(fd);
  } catch {
    return;
  }
}
