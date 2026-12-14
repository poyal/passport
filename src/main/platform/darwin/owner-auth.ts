import { ownerAuthentication } from "../shared/owner-auth";

export const authenticateMacOwner = ownerAuthentication(
  "darwin",
  "Mac에서 본인 인증을 사용할 수 없습니다. 시스템 설정에서 로그인 암호 또는 Touch ID를 확인하세요.",
);
