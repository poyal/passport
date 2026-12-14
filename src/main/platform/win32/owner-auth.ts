import { ownerAuthentication } from "../shared/owner-auth";

export const authenticateWindowsOwner = ownerAuthentication(
  "win32",
  "Windows Hello를 사용할 수 없습니다. 설정 → 계정 → 로그인 옵션에서 PIN 또는 생체 인식을 설정하고 다시 시도하세요.",
);
