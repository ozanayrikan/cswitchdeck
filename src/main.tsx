import React from "react";
import ReactDOM from "react-dom/client";
import * as api from "./api";
import { App } from "./App";
import { copyWithoutLook } from "./copying";
import { onLanguage, startLanguage } from "./i18n";
import { translateOutside } from "./native";
import { applyLook, subscribeSettings } from "./settings";
import "./styles.css";

// A file dropped outside a drop target would otherwise replace the app.
for (const type of ["dragover", "drop"]) {
  window.addEventListener(type, (event) => event.preventDefault());
}
document.addEventListener("copy", copyWithoutLook);

await api.pageLoaded();

applyLook();
subscribeSettings(applyLook);
const translate = () => void translateOutside().catch(console.error);
onLanguage(translate);
// Without its texts the app is still usable, in the language it is written in.
await startLanguage().catch(console.error);
translate();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
