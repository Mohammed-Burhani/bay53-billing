"use client";

import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { maxBillBytes } from "@/lib/bill-extraction";
import { Button } from "./ui/button";

export function BillCamera({ capture, back, fallback, browse }: {
  capture: (file: File) => Promise<void>; back: () => void; fallback: () => void; browse: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [captureError, setCaptureError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const player = video.current!;
    const stop = () => {
      const stream = player.srcObject;
      if (stream instanceof MediaStream) stream.getTracks().forEach(track => track.stop());
      player.srcObject = null;
    };
    const fail = (message: string) => {
      if (!signal.aborted) { setError(message); setReady(false); controller.abort(); }
    };
    const background = () => fail("The camera paused. Go back and scan again, or choose a photo.");
    const timer = window.setTimeout(() => fail("Camera access timed out. Try again or choose a photo."), 30_000);
    signal.addEventListener("abort", () => { window.clearTimeout(timer); stop(); }, { once: true });
    document.addEventListener("visibilitychange", () => { if (document.hidden) background(); }, { signal });
    window.addEventListener("pagehide", background, { signal });
    void Promise.resolve().then(async () => {
      if (signal.aborted) return;
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera unavailable.");
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 4096 }, height: { ideal: 4096 } },
        });
        if (signal.aborted) { stream.getTracks().forEach(track => track.stop()); return; }
        player.srcObject = stream;
        for (const track of stream.getVideoTracks()) track.addEventListener("ended", background, { signal });
        await player.play();
        if (!signal.aborted) { window.clearTimeout(timer); setReady(true); }
      } catch (cause) {
        fail(cause instanceof DOMException && cause.name === "NotAllowedError"
          ? "Camera access is blocked. Allow access in your browser or choose a photo."
          : "Could not start the camera. Choose a photo or check your camera connection.");
      }
    });
    return () => controller.abort();
  }, []);

  async function takePhoto() {
    const player = video.current;
    if (!player?.srcObject || !player.videoWidth || !player.videoHeight || busy) return;
    setBusy(true);
    setCaptureError("");
    try {
      const canvas = document.createElement("canvas");
      canvas.width = player.videoWidth;
      canvas.height = player.videoHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This browser could not capture the frame.");
      context.drawImage(player, 0, 0);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.94));
      if (!blob || !blob.size || blob.size > maxBillBytes)
        throw new Error("This photo could not be saved within 10 MB. Retake it or choose a smaller file.");
      if (video.current === player && player.srcObject)
        await capture(new File([blob], "Bill " + Date.now() + ".jpg", { type: "image/jpeg" }));
    } catch (cause) {
      if (video.current === player) setCaptureError(cause instanceof Error ? cause.message : "Could not capture this photo.");
    } finally {
      if (video.current === player) setBusy(false);
    }
  }

  return <section className="bill-camera">
    <video hidden={!!error} ref={video} muted playsInline aria-label="Live bill preview" />
    {!error && <p role="status">{ready ? "Fit all four corners of the bill in the frame." : "Starting camera…"}</p>}
    {error || captureError ? <p role="alert" className="form-error">{error || captureError}</p> : null}
    <div className="bill-actions">
      <Button type="button" variant="outline" onClick={back}>Back</Button>
      {error ? <><Button type="button" variant="outline" onClick={browse}>Choose file</Button>
        <Button type="button" onClick={fallback}>Use device camera</Button></> :
        <Button type="button" disabled={!ready || busy} onClick={() => void takePhoto()}><Camera size={17} /> Take photo</Button>}
    </div>
  </section>;
}
