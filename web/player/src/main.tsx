import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@aa40/shared/styles.css";
import "./app.css";
import "./display.css";
import App from "./App";
import Display from "./Display";

// /display is the monitor view; everything else is the player view.
const Page = location.pathname.replace(/\/+$/, "") === "/display" ? Display : App;
if (Page === Display) document.title = "Global 1940: table display";
createRoot(document.getElementById("root")!).render(<StrictMode><Page /></StrictMode>);
