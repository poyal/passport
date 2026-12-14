import { windowsDeviceName } from "./share";

export function safeName(name: string) {
  if (
    typeof name !== "string" ||
    !name ||
    name.length > 220 ||
    /[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|[. ]$/.test(name) ||
    windowsDeviceName(name)
  )
    throw Error("기기 간 전송할 파일 이름을 확인하세요.");
  return name;
}
