import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { App } from "./App";
import { Viewer } from "./remote/Viewer";
import { LockedViewer } from "./remote/LockedViewer";
import { listenForSessions } from "./remote/host";
import "./remote/styles.css";
const locked = location.hash === "#remote-locked";
const viewer = locked || location.hash === "#remote";
if (!viewer) listenForSessions();
createRoot(document.getElementById("root")!).render(
  locked ? <LockedViewer /> : viewer ? <Viewer /> : <App />,
);
