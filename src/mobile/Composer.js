import { useRef, useState } from "react";
import { IoAttach, IoCamera, IoSend, IoClose, IoDocumentText } from "react-icons/io5";
import { API_URL } from "../config";
import { useToast } from "../contexts/ToastContext";
import { fileKind } from "./common";

const MAX_FILE = 30 * 1024 * 1024;

export function Attachment({ url }) {
  const kind = fileKind(url);
  if (kind === "image")
    return (
      <a href={url} target="_blank" rel="noreferrer">
        <img className="m-bubble-media" src={url} alt="" />
      </a>
    );
  if (kind === "video") return <video className="m-bubble-media" src={url} controls />;
  if (kind === "audio") return <audio src={url} controls />;
  const name = decodeURIComponent(url.split("/").pop() || "file").replace(/^\d+-/, "");
  return (
    <a className="m-bubble-file" href={url} target="_blank" rel="noreferrer">
      <IoDocumentText size={28} />
      <span>{name}</span>
    </a>
  );
}

export async function uploadFile(file, senderId) {
  const form = new FormData();
  form.append("senderId", senderId);
  form.append("file", file);
  const res = await fetch(`${API_URL}/upload-file`, { method: "POST", body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Upload failed");
  return data.fileUrl;
}

// Text box + attach + camera + send. onSend(text, fileUrl) may throw.
export default function Composer({ senderId, onSend }) {
  const { notifyWarning, notifyError } = useToast();
  const [text, setText] = useState("");
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState("");
  const [sending, setSending] = useState(false);
  const fileRef = useRef(null);
  const camRef = useRef(null);

  const pickFile = (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!f) return;
    if (f.size > MAX_FILE) return notifyWarning("File is larger than 30 MB.");
    setFile(f);
    setPreview(URL.createObjectURL(f));
  };

  const clearFile = () => {
    setFile(null);
    setPreview("");
  };

  const send = async () => {
    if (sending || (!text.trim() && !file)) return;
    setSending(true);
    try {
      const fileUrl = file ? await uploadFile(file, senderId) : "";
      await onSend(text.trim(), fileUrl);
      setText("");
      clearFile();
    } catch (err) {
      notifyError(err.message || "Could not send");
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      {preview && (
        <div className="m-preview">
          {file && file.type.startsWith("image/") ? (
            <img src={preview} alt="" />
          ) : (
            <div className="m-preview-file">
              <IoDocumentText size={24} /> {file && file.name}
            </div>
          )}
          <button className="m-icon-btn dark" aria-label="Remove file" onClick={clearFile}>
            <IoClose size={22} />
          </button>
        </div>
      )}
      <footer className="m-composer">
        <div className="m-composer-box">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            placeholder="Message"
          />
          <button className="m-icon-btn dark" aria-label="Attach file" onClick={() => fileRef.current.click()}>
            <IoAttach size={22} />
          </button>
          {!text && (
            <button className="m-icon-btn dark" aria-label="Camera" onClick={() => camRef.current.click()}>
              <IoCamera size={22} />
            </button>
          )}
        </div>
        <button className="m-send" aria-label="Send" disabled={sending || (!text.trim() && !file)} onClick={send}>
          <IoSend size={20} />
        </button>
        <input ref={fileRef} type="file" hidden onChange={pickFile} />
        <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={pickFile} />
      </footer>
    </>
  );
}
