import { type ReactElement, useEffect, useRef, useState } from "react";

interface ScannerProps {
  readonly onScan: (uri: string) => void;
}

/** Reads a pairing URI with the camera. */
export function Scanner({ onScan }: ScannerProps): ReactElement {
  const ref = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let isActive = true;

    const scan = async (video: HTMLVideoElement): Promise<void> => {
      const { QRCanvas, rearCamera } = await import("qr/dom.js");
      const camera = await rearCamera(video);
      const canvas = new QRCanvas();
      try {
        while (isActive) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          const text = await camera.readFrame(canvas, true);
          if (!isActive || typeof text !== "string") continue;
          if (text.startsWith("jabat:")) {
            onScan(text);
            return;
          }
          setProblem("That is a QR code, but not one from Jabat.");
        }
      } finally {
        camera.stop();
      }
    };

    if (ref.current) {
      scan(ref.current).catch(() => {
        if (isActive) setProblem("The camera is not available. Paste the link instead.");
      });
    }
    return () => {
      isActive = false;
    };
  }, [onScan]);

  return (
    <div className="scanner">
      {/* biome-ignore lint/a11y/useMediaCaption: A live picture of the camera has no sound. */}
      <video ref={ref} aria-label="Camera" playsInline />
      <p role="status">{problem ?? "Point the camera at the code in the app."}</p>
    </div>
  );
}
