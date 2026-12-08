import React from "react";
import ReactDOM from "react-dom/client";
import { SpikeApp } from "./spike/SpikeApp";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <SpikeApp />
  </React.StrictMode>,
);
