import { LayoutError, readLayoutRule } from '../domain/layout-rule.ts';
import { readSpatialLayout, type SpatialLayout } from '../domain/spatial-layout.ts';

export function readLayoutInput(value: unknown) {
  return value && typeof value === 'object' &&
    !('format' in value && value.format === 'rsnote-layout') &&
    ('version' in value || 'modules' in value || 'links' in value)
    ? readSpatialLayout(value)
    : readLayoutRule(value);
}

export function mapSpatialTracks(spatial: SpatialLayout, mapping: unknown) {
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping))
    throw new LayoutError('track', '$.mapping', '映射需要以音符模块 ID 为键的 JSON 对象');
  const tracks = new Map(Object.entries(mapping));
  const modules = spatial.modules.map((module) => {
    if (module.kind !== 'note' || !tracks.has(module.id)) return module;
    const { track, ...other } = module;
    const next: unknown = tracks.get(module.id);
    tracks.delete(module.id);
    return next === '*' ? other : { ...other, track: next };
  });
  if (tracks.size)
    throw new LayoutError('track', '$.mapping.' + tracks.keys().next().value, '映射需要音符模块 ID');
  return readSpatialLayout({ ...spatial, modules });
}
