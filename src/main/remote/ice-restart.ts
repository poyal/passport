// The guide authenticates the complete SDP. A restart is an offer/answer
// on an existing signed session, never a request to open another workspace.
const tag = "a=x-passport-ice-restart:";
const resumeTag = "a=x-passport-resume:";
// Only a fresh automatic offer refers to the previous link. This lets
// the host reject it before opening a workspace if a signed close was
// lost while the guide and the direct path were both unavailable.
export function resumeSdp(sdp: string, previous: string) {
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(previous) ||
    sdp.includes(tag) ||
    sdp.includes(resumeTag)
  )
    throw Error("잘못된 재연결 요청입니다.");
  return sdp.trimEnd() + "\r\n" + resumeTag + previous + "\r\n";
}
export function parseResume(sdp: string) {
  if (!sdp.includes(resumeTag)) return;
  const suffix = /\r\na=x-passport-resume:([A-Za-z0-9_-]{43})\r\n$/.exec(sdp);
  if (!suffix || sdp.includes(tag)) return null;
  const description = sdp.slice(0, suffix.index + 2);
  if (!description.startsWith("v=0") || description.includes(resumeTag))
    return null;
  return { previous: suffix[1], sdp: description };
}
export function restartSdp(sdp: string, generation: number) {
  if (
    !Number.isSafeInteger(generation) ||
    generation < 1 ||
    generation > 1_000_000 ||
    sdp.includes(tag) ||
    sdp.includes(resumeTag)
  )
    throw Error("잘못된 경로 복구 요청입니다.");
  return sdp.trimEnd() + "\r\n" + tag + generation + "\r\n";
}

export function parseRestart(sdp: string) {
  if (!sdp.includes(tag)) return;
  const header = /\r\na=x-passport-ice-restart:([1-9]\d{0,6})\r\n$/.exec(sdp);
  if (!header || Number(header[1]) > 1_000_000) return null;
  const description = sdp.slice(0, header.index + 2);
  if (
    !description.startsWith("v=0") ||
    description.includes(tag) ||
    description.includes(resumeTag)
  )
    return null;
  return { generation: Number(header[1]), sdp: description };
}

export class RestartSequence {
  private generation = 0;
  private pending = false;
  offer(generation: number) {
    if (this.pending || generation !== this.generation + 1) return false;
    this.generation = generation;
    this.pending = true;
    return true;
  }
  answer(generation: number) {
    if (!this.pending || generation !== this.generation) return false;
    this.pending = false;
    return true;
  }
}
