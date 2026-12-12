import { stat } from "node:fs/promises";
import path from "node:path";

// Only the optional interoperability tests need a guide. Never build or
// import a second checkout's source as part of the desktop app.
export async function guideArtifact() {
  const file = process.env.PASSPORT_GUIDE_PATH
    ? path.resolve(process.env.PASSPORT_GUIDE_PATH)
    : path.resolve(
        import.meta.dirname,
        "../../../../passport-server/release/passport-guide.cjs",
      );
  if (!(await stat(file).catch(() => null))?.isFile()) {
    throw Error(
      "안내 서버가 없습니다. passport-server에서 npm ci와 npm run build를 실행하거나 PASSPORT_GUIDE_PATH에 배포 파일 경로를 지정하세요.",
    );
  }
  return file;
}
