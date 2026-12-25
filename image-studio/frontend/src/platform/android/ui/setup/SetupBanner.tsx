import { Link2 } from "lucide-react";
import { useStudioStore } from "../../../../state/studioStore";
import { openImageServiceSetup } from "../agent/ImageServiceSetup";
import { isImageServiceConfigured, UNCONFIGURED_BANNER_TEXT } from "./setupState";
import "./setup.css";

export function SetupBanner({ variant = "composer" }: { variant?: "composer" | "bench" }) {
  const configured = useStudioStore(isImageServiceConfigured);
  if (configured) return null;
  return (
    <div className="isc-setup-banner" data-variant={variant} role="status">
      <span className="isc-setup-banner-text">
        <Link2 size={16} strokeWidth={1.9} aria-hidden="true" />
        <span>{UNCONFIGURED_BANNER_TEXT}</span>
      </span>
      <button
        type="button"
        className="isc-setup-banner-btn"
        onClick={() => openImageServiceSetup()}
      >
        去连接
      </button>
    </div>
  );
}
