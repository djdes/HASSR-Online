// html5-qrcode downsamples the scan region to its CSS dimensions. Decode
// the whole viewfinder so small labels and long barcodes keep more detail.
export function webScannerConfig() {
  const videoConstraints: MediaTrackConstraints = {
    facingMode: { ideal: "environment" },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
    // Optional on fixed-focus tablets and browsers without Image Capture.
    advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet],
  };
  return { fps: 10, videoConstraints };
}
