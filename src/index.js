import React from "react";
import ReactDOM from "react-dom/client";
import reportWebVitals from "./reportWebVitals";

//styles
import "./index.css";

// app component
import App from "./App";


// contexts
import ChatContext from "./contexts/ChatContext";
import ToastService from "./contexts/ToastContext";
import { AuthProvider } from "./contexts/AuthContext";
import CallContext from "./contexts/CallContext";
import { CallLogsContext } from "./contexts/CallLogsContext";
import { installNetwork } from "./services/net";

// Retry reads quietly and track "Connecting…" before anything calls the API
installNetwork();

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <React.StrictMode>
      <ToastService>
        <AuthProvider>
          <ChatContext>
            <CallLogsContext>
              <CallContext>
                <App />
              </CallContext>
            </CallLogsContext>
          </ChatContext>
        </AuthProvider>
      </ToastService>
  </React.StrictMode>
);

reportWebVitals();
