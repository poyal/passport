export function isNativeKoreanComposition(event) {
  if (!event.isTrusted || typeof event.data !== "string" || !/[가-힣]/u.test(event.data)) return false;
  if (event.type === "compositionend" || event.type === "compositionupdate") return true;
  return event.type === "beforeinput" && (event.isComposing ||
    event.inputType === "insertCompositionText" || event.inputType === "insertReplacementText");
}
