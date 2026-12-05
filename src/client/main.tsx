import { render } from "preact";
import { App } from "./app";
import { boot } from "./store";
import { announceUpdate, showToast } from "./ui";
import "./styles.css";

// Saves are fire-and-forget from the UI, so a failed one (storage full, or closed by the browser)
// lands here. Without this, it would just look like the screen didn't update.
addEventListener("unhandledrejection", (e) => {
  console.error(e.reason);
  showToast("Couldn't save that change. Try again, or close and reopen the app.", { tone: "danger", ms: 8000 });
});

render(<App />, document.getElementById("app")!);
announceUpdate();
boot().catch((err) => {
  console.error(err);
  showToast("Couldn't open this device's storage. Close and reopen the app.", { tone: "danger", ms: 3_600_000 });
});

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register("/sw.js").catch((err) => console.warn("Service worker not registered", err));
}

if (import.meta.env.DEV) {
  // Lets local end-to-end tests seed historical data.
  (window as unknown as { __store: unknown }).__store = await import("./store");
}
