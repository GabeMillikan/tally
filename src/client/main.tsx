import { render } from "preact";
import { App } from "./app";
import { boot } from "./store";
import "./styles.css";

render(<App />, document.getElementById("app")!);
void boot();

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register("/sw.js");
}
