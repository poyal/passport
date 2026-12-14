import { randomUUID } from "node:crypto";
import { imageBlockSize } from "../../shared/remote";
import {
  pasteImageLimit,
  pasteImagePixelMessage,
  pasteImageSizeMessage,
  pastePixelLimit,
} from "../../shared/paste";

type Upload = {
  token: string;
  bytes: Buffer;
  offset: number;
  timer?: NodeJS.Timeout;
  cancelled?: boolean;
};

// Check the dimensions before handing any peer-provided data to the decoder.
const pngHeader = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
function checkPNG(bytes: Buffer) {
  if (bytes.length < 33 || !bytes.subarray(0, 16).equals(pngHeader))
    throw Error(pasteImagePixelMessage);
  const pixels = bytes.readUInt32BE(16) * bytes.readUInt32BE(20);
  if (!pixels || pixels > pastePixelLimit) throw Error(pasteImagePixelMessage);
}

// Shared across links. Only a complete PNG can reach the file writer.
export class ImagePastes {
  private uploads = new Map<string, Upload>();
  cancel(id: string) {
    const upload = this.uploads.get(id);
    if (!upload) return;
    // During a save keep the reservation until the file has been cleaned up.
    if (!upload.timer) {
      upload.cancelled = true;
      return;
    }
    clearTimeout(upload.timer);
    this.uploads.delete(id);
  }
  async receive(
    id: string,
    op: "image.start" | "image.part" | "image.end" | "image.abort",
    input: { size?: number; token?: string; offset?: number; data?: string },
    finish: (bytes: Buffer, check: () => void) => Promise<void>,
  ) {
    const upload = this.uploads.get(id);
    if (op === "image.start") {
      const { size } = input;
      if (
        !size ||
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > pasteImageLimit
      )
        throw Error(pasteImageSizeMessage);
      if (upload || this.uploads.size >= 2)
        throw Error("다른 이미지 전송이 끝난 뒤 다시 시도하세요.");
      const token = randomUUID();
      this.uploads.set(id, {
        token,
        bytes: Buffer.alloc(size),
        offset: 0,
        timer: setTimeout(() => this.cancel(id), 60_000).unref(),
      });
      return token;
    }
    if (!upload || upload.token !== input.token)
      throw Error("이미지 전송이 만료되었습니다. 다시 붙여넣으세요.");
    if (op === "image.abort") {
      this.cancel(id);
      return;
    }
    if (!upload.timer) throw Error("이미지를 저장하고 있습니다.");
    const { bytes, offset } = upload;
    if (op === "image.part") {
      const count = Math.min(imageBlockSize, bytes.length - offset);
      const block =
        count > 0 &&
        input.offset === offset &&
        typeof input.data === "string" &&
        input.data.length === 4 * Math.ceil(count / 3)
          ? Buffer.from(input.data, "base64")
          : undefined;
      if (!block || block.length !== count) {
        this.cancel(id);
        throw Error("이미지 데이터가 올바르지 않습니다.");
      }
      block.copy(bytes, offset);
      upload.offset += count;
      upload.timer.refresh();
      return;
    }
    clearTimeout(upload.timer);
    upload.timer = undefined;
    try {
      if (offset !== bytes.length)
        throw Error("이미지 전송이 완료되지 않았습니다.");
      checkPNG(bytes);
      await finish(bytes, () => {
        if (upload.cancelled) throw Error("이미지 전송이 취소되었습니다.");
      });
    } finally {
      this.uploads.delete(id);
    }
  }
}
