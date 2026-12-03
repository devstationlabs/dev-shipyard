import { useMemo } from "react";
import { encodeQr, qrPath } from "@/lib/wallet/qr";

/** A scannable QR code: dark modules on white, whatever the theme, because
 *  phone cameras read dark-on-light far more reliably. */
export function QrCode({
  text,
  size = 200,
  label,
}: {
  text: string;
  size?: number;
  label: string;
}) {
  const svg = useMemo(() => {
    const qr = encodeQr(text);
    return qr ? qrPath(qr) : null;
  }, [text]);
  if (!svg) return null;
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${svg.viewBox} ${svg.viewBox}`}
      shapeRendering="crispEdges"
      className="rounded bg-white"
    >
      <rect width={svg.viewBox} height={svg.viewBox} fill="#fff" />
      <path d={svg.d} fill="#000" />
    </svg>
  );
}
