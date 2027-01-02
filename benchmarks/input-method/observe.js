// Passive evidence from this test's terminal, including native composition events.
const observedInput = [];
let pasteAfterDeletion = false;
for (const name of ["keydown", "compositionstart", "compositionupdate", "compositionend", "beforeinput", "input"]) {
  document.addEventListener(name, (event) => {
    observedInput.push([name, event.key ?? event.data, event.isTrusted, event.inputType, event.isComposing]);
    if (event.key === "Backspace" || event.data === "🙂") {
      sendInputEvidence();
      setTimeout(sendInputEvidence, 20);
    }
    if (pasteAfterDeletion && name === "keydown" && event.isTrusted && event.key === "Backspace" &&
        observedInput.filter(([kind, key, trusted]) => kind === "keydown" && trusted && key === "Backspace").length === 2) {
      pasteAfterDeletion = false;
      setTimeout(() => {
        const field = document.activeElement;
        if (field?.id === "ime-control") {
          document.execCommand("insertText", false, "🙂");
        } else if (field?.classList.contains("xterm-helper-textarea")) {
          const data = new DataTransfer();
          data.setData("text/plain", "🙂");
          field.dispatchEvent(new ClipboardEvent("paste", {bubbles:true, cancelable:true, clipboardData:data}));
        }
        report({event:"isolated-emoji-input"});
        setTimeout(sendInputEvidence, 50);
        setTimeout(async () => {
          await sendInputEvidence();
          await report({event:"ime-observation-complete"});
          if (window.benchCall) return window.benchCall("quit");
          if (window.go?.main?.Bench) return window.go.main.Bench.Quit();
          return window.__TAURI__.core.invoke("quit");
        }, 1200);
      }, 400);
    }
  }, true);
}
function sendInputEvidence() {
  return report({
    event: "native-input-evidence",
    input: observedInput.slice(),
    terminal: document.querySelector(".xterm-rows")?.textContent.slice(-700),
    control: document.querySelector("#ime-control")?.value,
    textarea: document.activeElement?.tagName,
    focus: document.hasFocus(),
  });
}
function report(value) {
  const line = JSON.stringify(value);
  if (window.benchCall) return window.benchCall("report", line);
  if (window.go?.main?.Bench) return window.go.main.Bench.Report(line);
  if (window.__TAURI__?.core) return window.__TAURI__.core.invoke("report", { line });
}
setTimeout(sendInputEvidence, 6000);
const rendered = new MutationObserver(() => {
  if (document.querySelector(".xterm-rows")?.textContent.trimEnd().endsWith("확인한글🙂")) {
    rendered.disconnect();
    sendInputEvidence();
  }
});
rendered.observe(document.body, {subtree: true, childList: true, characterData: true});
const controlSetup = setInterval(async () => {
  if (!document.querySelector("header")?.textContent.includes("한글 입력기로")) return;
  clearInterval(controlSetup);
  const raw = window.benchCall ? await window.benchCall("config") :
    window.go?.main?.Bench ? await window.go.main.Bench.Config() : await window.__TAURI__.core.invoke("config");
  const config = JSON.parse(raw);
  pasteAfterDeletion = !!config.imeTestPaste;
  if (!config.imeControl) {
    if (pasteAfterDeletion) await report({event:"terminal-observer-ready"});
    return;
  }
  const field = document.createElement("textarea");
  field.id = "ime-control";
  document.body.prepend(field);
  field.focus();
  await report({event: "control-ready"});
}, 60);
