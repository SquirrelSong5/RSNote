// 视图 → 显示建造细节：轨头的借用方块列表和「原版 25 档」开关，默认显示。
// 用户设置里存过 false 才收起。
// 记在用户设置（配置目录的 preferences.json）里，所有工程通用，不写进工程。
let shown = true;

export function buildDetailsShown() {
  return shown;
}

export async function setBuildDetails(value: boolean) {
  const previous = shown;
  shown = value;
  try {
    await window.desktop.preferences('configure', { buildDetails: value });
  } catch (error) {
    shown = previous;
    throw error;
  }
}

export function toggleBuildDetails() {
  return setBuildDetails(!shown);
}

// 启动时读一次设置；读到后重画一次，让轨头跟上。
export const buildDetailsReady = (async () => {
  try {
    shown = (await window.desktop?.preferences('get'))?.buildDetails !== false;
  } catch {
    shown = true;
  }
})();
