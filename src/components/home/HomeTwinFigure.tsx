import { useEffect, useId, useRef, useState } from "react";

export const TWIN_POSES = [
  { id: "confident", label: "Confident" },
  { id: "casual", label: "Casual" },
  { id: "arms-crossed", label: "Arms crossed" },
] as const;
export type TwinPose = (typeof TWIN_POSES)[number]["id"];
function releaseVideo(video: HTMLVideoElement) {
  video.onplaying = null;
  video.onpause = null;
  video.onerror = null;
  video.onloadedmetadata = null;
  video.onloadeddata = null;
  video.onseeked = null;
  video.oncanplay = null;
  video.pause();
  video.removeAttribute("src");
  video.load();
  video.remove();
}

// Some engines accept VP9 yet discard the WebM alpha track. Check the two
// known regions of the first frame once per page. Never sample in a frame
// loop. Restore the original artwork's soft alpha if decoding is opaque.
let nativeAlpha: boolean | undefined;
function preservesAlpha(video: HTMLVideoElement) {
  if (nativeAlpha !== undefined) return nativeAlpha;
  try {
    const sample = document.createElement("canvas");
    sample.width = 2;
    sample.height = 1;
    const context = sample.getContext("2d");
    if (!context) return false;
    context.drawImage(video, 0, 0, 1, 1, 0, 0, 1, 1);
    context.drawImage(
      video,
      Math.floor(video.videoWidth / 2),
      Math.floor(video.videoHeight / 3),
      1,
      1,
      1,
      0,
      1,
      1,
    );
    const pixels = context.getImageData(0, 0, 2, 1).data;
    // Some decoders return a blank frame while the first frame is queued.
    if (pixels[7] > 128) nativeAlpha = pixels[3] < 16;
    return nativeAlpha === true;
  } catch {
    return false;
  }
}

// The original 20-second motion is baked into the video.
export function HomeTwinFigure({ running, pose = "confident" }: { running: boolean; pose?: TwinPose }) {
  const selected = TWIN_POSES.find((item) => item.id === pose) ?? TWIN_POSES[0];
  const holder = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLVideoElement | null>(null);
  const shouldRun = useRef(running);
  shouldRun.current = running;
  const [activated, activate] = useState(running);
  useEffect(() => {
    if (running) activate(true);
  }, [running]);
  const [displayed, setDisplayed] = useState(selected);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [retry, tryAgain] = useState(0);
  const id = `floor-${useId().replace(/[^a-zA-Z0-9-]/g, "")}`;

  useEffect(() => {
    if (!activated) {
      setDisplayed(selected);
      return;
    }
    let cancelled = false,
      committed = false,
      failed = false;
    let frame: number | undefined;
    let metadataReady = false;
    const video = document.createElement("video");
    const still = new Image();
    still.src = `/atlas/home-twin-${selected.id}-breath-v1.png`;
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = "auto";
    video.setAttribute("aria-hidden", "true");
    video.tabIndex = -1;
    video.onplaying = () => {
      if (active.current === video) setPlaying(true);
    };
    video.onpause = () => {
      if (active.current === video) setPlaying(false);
    };
    const commit = () => {
      frame = undefined;
      if (
        cancelled ||
        committed ||
        failed ||
        !metadataReady ||
        video.seeking ||
        video.readyState < 2 ||
        !holder.current
      )
        return;
      if (!preservesAlpha(video)) {
        if (!still.complete) return;
        if (!still.naturalWidth) return unavailable();
        video.style.mask = `url("${still.src}") no-repeat center / contain`;
      }
      committed = true;
      const previous = active.current;
      active.current = video;
      video.style.opacity = "1";
      if (previous) releaseVideo(previous);
      setDisplayed(selected);
      setReady(true);
      setPlaying(false);
      if (shouldRun.current && document.visibilityState === "visible") {
        void video.play().catch(() => {
          /* Retain the decoded frame if autoplay is blocked. */
        });
      }
    };
    video.onloadedmetadata = () => {
      // Seek before reveal: no neutral-pose flash while the previous pose exits.
      metadataReady = true;
      const phase = active.current?.currentTime ?? 0;
      if (phase > 0 && Number.isFinite(video.duration) && video.duration > 0)
        video.currentTime = phase % video.duration;
    };
    // Keep both nodes in place until the requested pose has decoded.
    // Moving a detached video into the document from inside loadeddata can
    // stall WebKit’s media pipeline on startup and subsequent reloads.
    function schedule() {
      if (!committed && !cancelled && !failed && frame === undefined)
        frame = window.requestAnimationFrame(commit);
    }
    function unavailable() {
      if (failed || (cancelled && active.current !== video)) return;
      failed = true;
      releaseVideo(video);
      if (active.current === video) {
        active.current = null;
        setPlaying(false);
        setReady(false);
        return;
      }
      const showStill = () => {
        if (cancelled || !still.naturalWidth) return;
        if (active.current && active.current !== video) releaseVideo(active.current);
        active.current = null;
        setDisplayed(selected);
        setReady(false);
        setPlaying(false);
      };
      if (still.complete) showStill();
      else still.onload = showStill;
    }
    const reconnect = () => {
      if (failed && !cancelled) tryAgain((value) => value + 1);
    };
    window.addEventListener("online", reconnect);
    still.onload = schedule;
    still.onerror = schedule;
    video.onloadeddata = schedule;
    video.onseeked = schedule;
    video.oncanplay = schedule;
    video.onerror = unavailable;
    video.style.opacity = "0";
    holder.current?.append(video);
    video.src = `/atlas/home-twin-${selected.id}-breath-v1.webm`;
    return () => {
      cancelled = true;
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      window.removeEventListener("online", reconnect);
      still.onload = null;
      still.onerror = null;
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.onseeked = null;
      video.oncanplay = null;
      if (!committed && !failed) releaseVideo(video);
    };
  }, [selected, activated, retry]);

  useEffect(() => {
    const sync = () => {
      const video = active.current;
      if (!video) return;
      if (running && document.visibilityState === "visible") void video.play().catch(() => {});
      else video.pause();
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [running, ready]);
  useEffect(
    () => () => {
      const video = active.current;
      active.current = null;
      if (video) {
        video.onplaying = null;
        video.onpause = null;
        video.onerror = null;
        releaseVideo(video);
      }
    },
    [],
  );

  return (
    <div
      className="home-twin-figure"
      role="img"
      aria-label="Cyan holographic figure"
      data-breathing={playing}
      data-breath-cycle="20s"
      data-pose={displayed.id}
      data-requested-pose={pose}
      data-renderer={ready ? "transparent-video" : "still"}
    >
      <div className="home-twin-layers">
        <svg viewBox="0 0 1122 1402" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
          <defs>
            <filter id={id} x="-20%" y="-100%" width="140%" height="300%">
              <feGaussianBlur stdDeviation="6" />
            </filter>
          </defs>
          <g fill="none" stroke="#25ccff">
            <ellipse
              cx="561"
              cy="1287"
              rx="345"
              ry="76"
              strokeWidth="8"
              opacity=".16"
              filter={`url(#${id})`}
            />
            <ellipse cx="561" cy="1287" rx="345" ry="76" strokeWidth="2" opacity=".35" />
            <ellipse cx="561" cy="1287" rx="295" ry="60" strokeWidth="3" opacity=".48" />
            <ellipse cx="561" cy="1287" rx="385" ry="90" strokeWidth="1" opacity=".14" />
          </g>
          <image
            href={`/atlas/home-twin-${displayed.id}-breath-v1.png`}
            width="1122"
            height="1402"
            opacity={ready ? 0 : 1}
          />
        </svg>
        <div ref={holder} className="home-twin-video" style={{ opacity: ready ? 1 : 0 }} />
      </div>
    </div>
  );
}
