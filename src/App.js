import React, { useEffect, useState } from "react";
import { BrowserRouter as Router, Route, Routes } from "react-router-dom";

// css styles
import "./App.css";

// components
import Login from "./auth/login";
import LinkDevice from "./auth/linkDevice";
import Chat from "./components/chat/chat";
import Call from "./components/call/call";
import ScrollToTop from "./ScrollToTop";
import ChatWrapper from "./components/ChatWrapper/ChatWrapper";
import Loader from "./components/loader/loader";
import Setting from "./components/setting/setting";
import useIsMobile from "./hooks/useIsMobile";
import MobileApp from "./mobile/MobileApp";
import MobileSplash from "./mobile/MobileSplash";

// toast
import "react-toastify/dist/ReactToastify.css";
import { ToastContainer } from "react-toastify";
import ConnectionBar from "./components/ConnectionBar";

function App() {
  const isMobile = useIsMobile();
  const [isAppLoading, setIsAppLoading] = useState(true);

  useEffect(() => {
    setTimeout(() => {
      setIsAppLoading(false);
    }, 1200);
  }, []);

  return (
    <Router>
      <div className="App">
        {isAppLoading ? (
          isMobile ? <MobileSplash /> : <Loader />
        ) : (
          <>
            <ScrollToTop />
            <ToastContainer />
            <ConnectionBar />
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/link" element={<LinkDevice />} />
              {isMobile ? (
                <Route path="/*" element={<MobileApp />} />
              ) : (
                <Route path="/" element={<ChatWrapper />}>
                  <Route path="/" element={<Chat />} />
                  <Route path="/call" element={<Call />} />
                  <Route path="/setting" element={<Setting />} />
                </Route>
              )}
            </Routes>
          </>
        )}
      </div>
    </Router>
  );
}

export default App;
