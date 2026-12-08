import { useEffect, useState } from "react";

// Desktop = wide screen with a mouse. Everything else uses the mobile layout.
export const DESKTOP_QUERY = "(min-width: 900px) and (pointer: fine)";

const check = () =>
  typeof window === "undefined" || !window.matchMedia
    ? false
    : !window.matchMedia(DESKTOP_QUERY).matches;

export default function useIsMobile() {
  const [mobile, setMobile] = useState(check());
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const onChange = () => setMobile(!mq.matches);
    mq.addEventListener ? mq.addEventListener("change", onChange) : mq.addListener(onChange);
    return () =>
      mq.removeEventListener ? mq.removeEventListener("change", onChange) : mq.removeListener(onChange);
  }, []);
  return mobile;
}
