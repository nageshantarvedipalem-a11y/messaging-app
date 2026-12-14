import { useEffect, useState } from "react";
import { onConnectionChange } from "../services/net";

// Thin bar at the top while the server can't be reached.
// Waits 1.5s before showing so quick blips don't flash it.
export default function ConnectionBar() {
  const [down, setDown] = useState(false);
  const [show, setShow] = useState(false);

  useEffect(() => onConnectionChange(setDown), []);

  useEffect(() => {
    if (!down) {
      setShow(false);
      return;
    }
    const t = setTimeout(() => setShow(true), 1500);
    return () => clearTimeout(t);
  }, [down]);

  if (!show) return null;
  return (
    <div className="connection-bar" role="status" aria-live="polite">
      <span className="connection-bar__dot" />
      Connecting…
    </div>
  );
}
