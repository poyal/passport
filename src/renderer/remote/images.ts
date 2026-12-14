import {
  pasteImageLimit,
  pasteImagePixelMessage,
  pasteImageSizeMessage,
  pastePixelLimit,
} from "../../shared/paste";
import { imageBlockSize } from "../../shared/remote";
import type { Client } from "./client";

async function clipboardPNG(file: File) {
  // A screenshot is already PNG. Other clipboard formats need conversion.
  if (file.type === "image/png") return file;
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error(pasteImagePixelMessage);
  });
  try {
    if (bitmap.width * bitmap.height > pastePixelLimit)
      throw Error(pasteImagePixelMessage);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error(pasteImagePixelMessage);
    ctx.drawImage(bitmap, 0, 0);
    const png = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!png?.size) throw Error(pasteImagePixelMessage);
    if (png.size > pasteImageLimit) throw Error(pasteImageSizeMessage);
    return png;
  } finally {
    bitmap.close();
  }
}

function encode(block: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(Error("이미지를 읽을 수 없습니다."));
    reader.readAsDataURL(block);
  });
}

export async function pasteImage(
  client: Client,
  target: { id: string; stream: string; lease: string },
  file: File,
  bracketedPaste: boolean,
  current: () => boolean,
) {
  const png = await clipboardPNG(file);
  if (!current()) return;
  const token = await client.call<string>("image.start", {
    ...target,
    size: png.size,
  });
  let sent = false;
  try {
    for (let offset = 0; offset < png.size; offset += imageBlockSize) {
      if (!current()) return;
      const data = await encode(png.slice(offset, offset + imageBlockSize));
      if (!current()) return;
      await client.call("image.part", { ...target, token, offset, data });
    }
    if (!current()) return;
    await client.call("image.end", { ...target, token, bracketedPaste });
    sent = true;
  } finally {
    if (!sent && client.listeners.has(target.stream))
      void client.call("image.abort", { ...target, token }).catch(() => {});
  }
}
