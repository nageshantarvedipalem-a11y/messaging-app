import { IoCheckmark, IoCheckmarkDone, IoTimeOutline } from "react-icons/io5";

// WhatsApp-style status for messages I sent:
// 🕓 waiting to send · ✓ sent · ✓✓ delivered · blue ✓✓ read
export default function MessageTicks({ msg, size = 16 }) {
  if (msg.pending) return <IoTimeOutline size={size - 2} className="msg-tick" title="Waiting to send" />;
  if (msg.seen) return <IoCheckmarkDone size={size} className="msg-tick seen" title="Read" />;
  if (msg.delivered) return <IoCheckmarkDone size={size} className="msg-tick" title="Delivered" />;
  return <IoCheckmark size={size} className="msg-tick" title="Sent" />;
}
