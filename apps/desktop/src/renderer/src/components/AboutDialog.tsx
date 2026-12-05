import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import pkg from "../../../../package.json";
import type { CoreAboutEvent } from "../api/types";
import { BrandMark } from "./BrandMark";
import { NavIcon } from "./NavIcon";

export interface AboutDialogProps {
  open: boolean;
  info?: CoreAboutEvent | null;
  schemaVersion?: number;
  onClose: () => void;
}

const GITHUB_REPO_URL = "https://github.com/CamelDev/in-the-loop";
const MIT_LICENSE_URL = "https://mit-license.org";

function formatAboutDetails(info: CoreAboutEvent): string {
  const lines = [`InTheLoop ${info.appVersion}`, `Data schema: v${info.schemaVersion}`];
  if (info.electronVersion) {
    lines.push(`Electron: ${info.electronVersion}`);
  }
  return lines.join("\n");
}

/** In-app About modal styled in the UltraGIT manner, showing app version and details. */
export function AboutDialog({ open, info, schemaVersion, onClose }: AboutDialogProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) {
      setCopied(false);
      return;
    }
    closeButtonRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  if (!open) return null;

  const resolvedInfo: CoreAboutEvent = {
    appVersion: info?.appVersion ?? pkg.version,
    schemaVersion: info?.schemaVersion ?? schemaVersion ?? 1,
    ...(info?.electronVersion ? { electronVersion: info.electronVersion } : {}),
    ...(info?.platform ? { platform: info.platform } : {}),
  };

  const handleCopy = async () => {
    const text = formatAboutDetails(resolvedInfo);
    if (window.intheloop?.meta?.copyText) {
      await window.intheloop.meta.copyText(text);
    }
    setCopied(true);
  };

  return createPortal(
    <div
      className="about-modal-overlay"
      data-testid="about-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="about-modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-heading"
        data-testid="about-modal"
      >
        <div className="about-modal-header">
          <div className="about-header-title">
            <NavIcon name="info" size={16} />
            <h3>About InTheLoop</h3>
          </div>
          <button
            type="button"
            className="about-close-btn"
            aria-label="Close about dialog"
            data-testid="about-close-btn"
            onClick={onClose}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="about-modal-body">
          <div className="about-brand">
            <div className="about-logo-wrapper">
              <BrandMark size={48} className="about-mark" />
            </div>
            <h2 id="about-heading" className="about-app-name">
              InTheLoop
            </h2>
            <p className="about-version mono">Version {resolvedInfo.appVersion}</p>
          </div>

          <div className="about-description">
            <p>
              A local-first desktop app for <strong>daily tasks</strong>, focus blocks, day logs,
              and your end-of-day shutdown ritual.
            </p>
          </div>

          <div className="about-info-grid">
            <div className="about-info-card">
              <h4>License</h4>
              <p>
                <a
                  className="about-link-accent"
                  href={MIT_LICENSE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  MIT License
                </a>
              </p>
            </div>
            <div className="about-info-card">
              <h4>Platform</h4>
              <p>Mac / Win / Linux</p>
            </div>
            <div className="about-info-card">
              <h4>Author</h4>
              <p>InTheLoop.pro</p>
            </div>
          </div>

          <div className="about-links">
            <a
              className="about-link-btn"
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="about-github-link"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55 0-.27-.01-1.17-.02-2.12-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.05 11.05 0 0 1 5.79 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.26 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.66.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
              </svg>
              <span>GitHub Repository</span>
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3" />
              </svg>
            </a>
          </div>

          <dl className="about-details">
            <div className="about-detail-row">
              <dt>Version</dt>
              <dd className="mono">{resolvedInfo.appVersion}</dd>
            </div>
            <div className="about-detail-row">
              <dt>Data schema</dt>
              <dd className="mono">v{resolvedInfo.schemaVersion}</dd>
            </div>
            {resolvedInfo.electronVersion && (
              <div className="about-detail-row">
                <dt>Electron</dt>
                <dd className="mono">{resolvedInfo.electronVersion}</dd>
              </div>
            )}
          </dl>
        </div>

        <div className="about-modal-footer">
          <div className="about-made-with">
            <span>Made with</span>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="#ef4444"
              stroke="#ef4444"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
            </svg>
            <span>for focused work</span>
          </div>
          <div className="about-footer-actions">
            <button type="button" className="btn sm" onClick={() => void handleCopy()}>
              {copied ? "Copied" : "Copy details"}
            </button>
            <button
              ref={closeButtonRef}
              type="button"
              className="btn sm pri-b"
              data-testid="about-footer-close-btn"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
