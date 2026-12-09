import { encode } from 'uqr';

/**
 * A QR code as crisp inline SVG (one path, dark modules on white, a 4-module quiet zone), so a phone can
 * scan it off the screen at any size. Always black on white, whatever the theme: scanners need contrast.
 */
export function QrCode(props: { value: string; label: string; className?: string }) {
  const qr = encode(props.value, { ecc: 'M', border: 4 });
  let path = '';
  qr.data.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) {
      path += `M${x} ${y}h1v1h-1z`;
    }
  }));
  return (
    <svg
      role="img"
      aria-label={props.label}
      viewBox={`0 0 ${qr.size} ${qr.size}`}
      shapeRendering="crispEdges"
      className={props.className}
    >
      <rect width={qr.size} height={qr.size} className="fill-white" />
      <path d={path} className="fill-black" />
    </svg>
  );
}
