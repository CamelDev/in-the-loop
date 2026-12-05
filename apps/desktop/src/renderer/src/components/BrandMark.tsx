import brandIconUrl from "../assets/brand-icon.png";

interface BrandMarkProps {
  size?: number;
  className?: string;
}

/** App icon matching the desktop icon for the sidebar, welcome screen, and About dialog. */
export function BrandMark({ size = 28, className }: BrandMarkProps) {
  return (
    <img
      className={className ? `brand-mark ${className}` : "brand-mark"}
      src={brandIconUrl}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
