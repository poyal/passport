const args = {
  config: [],
  open: ["id", "kind"],
  read: ["id"],
  write: ["id", "text"],
  resize: ["id", "cols", "rows"],
  close: ["id"],
  report: ["line"],
  quit: [],
};
export async function call(name, ...values) {
  if (window.benchCall) return window.benchCall(name, ...values);
  if (window.go?.main?.Bench) {
    const method = name[0].toUpperCase() + name.slice(1);
    return window.go.main.Bench[method](...values);
  }
  if (window.__TAURI__?.core)
    return window.__TAURI__.core.invoke(
      name,
      Object.fromEntries(args[name].map((k, i) => [k, values[i]])),
    );
  throw Error("Desktop bridge not ready");
}
