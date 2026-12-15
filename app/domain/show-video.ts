import type { XYZ } from './show.ts';

export type ScreenVideo = {
  width: number;
  height: number;
  start: number;
  step: number;
  rgb: string;
};
export type ScreenCrop = [left: number, top: number, width: number, height: number];

export const maxVideoBytes = 2_700_000;
export const maxVideoFrames = 600;

export function videoDimensions(width: number, height: number) {
  if (![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 480))
    throw Error('视频宽高须为 1–480 像素');
}

// Each RGB pixel occupies exactly four base64 characters, so frames can be decoded independently.
export const frameChars = (video: ScreenVideo) => video.width * video.height * 4;
export const videoFrames = (video: ScreenVideo) => video.rgb.length / frameChars(video);
export const videoEnd = (video: ScreenVideo) => video.start + video.step * videoFrames(video);

export function checkVideo(video: ScreenVideo) {
  if (
    !video ||
    typeof video !== 'object' ||
    Array.isArray(video) ||
    !Object.keys(video).every((k) => ['width', 'height', 'start', 'step', 'rgb'].includes(k))
  )
    throw Error('视频字段无效');
  videoDimensions(video.width, video.height);
  if (
    typeof video.rgb !== 'string' ||
    video.rgb.length > (maxVideoBytes * 4) / 3 ||
    !video.rgb.length ||
    /[^A-Za-z0-9+/]/.test(video.rgb) ||
    !Number.isInteger(videoFrames(video)) ||
    videoFrames(video) > maxVideoFrames
  )
    throw Error('RGB24 视频帧数、数据大小或编码无效');
  if (
    !Number.isInteger(video.start) ||
    video.start < 0 ||
    !Number.isInteger(video.step) ||
    video.step < 1 ||
    videoEnd(video) > 720000
  )
    throw Error('视频起始刻或帧间隔超出范围');
}

export function screenAxes(rotate: XYZ = [0, 0, 0]) {
  const radians = rotate.map((angle) => (angle * Math.PI) / 180);
  const [cx, cy, cz] = radians.map(Math.cos);
  const [sx, sy, sz] = radians.map(Math.sin);
  const right: XYZ = [cy * cz, cy * sz, -sy];
  const up: XYZ = [sx * sy * cz - cx * sz, sx * sy * sz + cx * cz, sx * cy];
  return { right, up };
}

export function videoSample(video: ScreenVideo | undefined, tick: number) {
  if (!video || tick < video.start || tick >= videoEnd(video)) return null;
  const index = Math.floor((tick - video.start) / video.step);
  const chars = frameChars(video);
  return {
    index,
    tick: video.start + index * video.step,
    rgb: atob(video.rgb.slice(index * chars, (index + 1) * chars)),
  };
}
