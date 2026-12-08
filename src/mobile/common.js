import { useState } from "react";
import { format, isToday, isYesterday, differenceInCalendarDays } from "date-fns";
import { useNavigate } from "react-router-dom";
import { IoArrowBack, IoPeople } from "react-icons/io5";

const COLORS = ["#0e9f6e", "#3b82f6", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#64748b"];
export const colorFor = (s = "") => COLORS[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

export function Avatar({ name, src, size = 48, group = false }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, minWidth: size, fontSize: size * 0.42 };
  if (src && !broken) {
    return <img className="m-avatar" style={style} src={src} alt="" onError={() => setBroken(true)} />;
  }
  if (group) {
    return (
      <div className="m-avatar m-avatar-letter m-avatar-group" style={style}>
        <IoPeople size={size * 0.55} />
      </div>
    );
  }
  return (
    <div className="m-avatar m-avatar-letter" style={{ ...style, background: colorFor(name) }}>
      {(name || "?").trim().charAt(0).toUpperCase()}
    </div>
  );
}

// Chat list / call list time label
export function listTime(value) {
  if (!value) return "";
  const d = new Date(value);
  if (isNaN(d)) return "";
  if (isToday(d)) return format(d, "h:mm a");
  if (isYesterday(d)) return "Yesterday";
  if (differenceInCalendarDays(new Date(), d) < 7) return format(d, "EEEE");
  return format(d, "MMM d");
}

export function callTime(value) {
  const d = new Date(value);
  if (isNaN(d)) return "";
  if (isToday(d)) return `Today, ${format(d, "h:mm a")}`;
  if (isYesterday(d)) return `Yesterday, ${format(d, "h:mm a")}`;
  return format(d, "MMM d, h:mm a");
}

export const bubbleTime = (value) => {
  const d = new Date(value);
  return isNaN(d) ? "" : format(d, "h:mm a");
};

export function dayLabel(value) {
  const d = new Date(value);
  if (isNaN(d)) return "";
  if (isToday(d)) return "Today";
  if (isYesterday(d)) return "Yesterday";
  return format(d, "MMMM d, yyyy");
}

// Green top bar with optional back button
export function TopBar({ title, subtitle, back, children, onBack }) {
  const navigate = useNavigate();
  return (
    <header className="m-topbar">
      {back && (
        <button className="m-icon-btn" aria-label="Back" onClick={onBack || (() => navigate(-1))}>
          <IoArrowBack size={24} />
        </button>
      )}
      <div className="m-topbar-title">
        <span>{title}</span>
        {subtitle && <small>{subtitle}</small>}
      </div>
      <div className="m-topbar-actions">{children}</div>
    </header>
  );
}

export const fileKind = (url = "") => {
  const u = url.toLowerCase().split("?")[0];
  if (/\.(png|jpe?g|gif|webp|bmp|svg)$/.test(u) || u.startsWith("blob:")) return "image";
  if (/\.(mp4|webm|mov|m4v|3gp)$/.test(u)) return "video";
  if (/\.(mp3|wav|ogg|m4a|aac)$/.test(u)) return "audio";
  return "file";
};
