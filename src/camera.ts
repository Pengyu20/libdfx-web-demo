export const CAMERA_WIDTH = 640;
export const CAMERA_HEIGHT = 480;
export const CAMERA_FPS = 30;

/**
 * Start the webcam stream and attach it to a video element.
 */
export async function startCamera(videoEl: HTMLVideoElement): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: CAMERA_WIDTH },
      height: { ideal: CAMERA_HEIGHT },
      frameRate: { ideal: CAMERA_FPS },
      facingMode: 'user',
    },
    audio: false,
  });
  videoEl.srcObject = stream;
  await new Promise<void>((resolve, reject) => {
    videoEl.onloadedmetadata = () => resolve();
    videoEl.onerror = reject;
  });
  await videoEl.play();
}

/**
 * Stop all tracks of the video stream.
 */
export function stopCamera(videoEl: HTMLVideoElement): void {
  const stream = videoEl.srcObject as MediaStream | null;
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    videoEl.srcObject = null;
  }
}

/**
 * Draw the current video frame onto a canvas and return the RGBA ImageData.
 */
export function captureFrame(
  videoEl: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D
): ImageData | null {
  if (videoEl.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null;
  ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}
