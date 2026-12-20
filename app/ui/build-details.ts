// 视图 → 显示建造细节：轨头的借用方块列表和「原版 25 档」开关默认收起。
// 只是本机的查看偏好，不写进工程。
const key = 'rsnote.buildDetails';
let shown = (() => {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
})();

export function buildDetailsShown() {
  return shown;
}

export function toggleBuildDetails() {
  shown = !shown;
  try {
    localStorage.setItem(key, shown ? '1' : '0');
  } catch {
    /* 存不了时只在本次生效。 */
  }
}
