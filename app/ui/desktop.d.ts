import type { Sample, SampleInput, SamplePack } from '../domain/samples.ts';
import type { community } from '../native/community.ts';
declare global {
  interface Window {
    desktop: {
      skill(
        target: string,
        action: 'install' | 'status',
        name?: string,
      ): Promise<{
        path: string;
        status: 'installed' | 'missing' | 'conflict';
      }>;
      sample(
        action: 'cue',
        value: import('../domain/cues.ts').CueInput,
      ): Promise<import('../domain/cues.ts').Cue>;
      sample(action: 'add', value: SampleInput): Promise<Sample>;
      sample(
        action: 'cache',
        key: string,
      ): Promise<import('../native/sample-cache.ts').DownloadStatus>;
      sample(
        action: 'status',
        value?: import('../native/sample-cache.ts').LegacySound[],
      ): ReturnType<typeof import('../native/sample-cache.ts').sampleStatus>;
      sample(action: 'import', value: Uint8Array): Promise<Sample[]>;
      sample(action: 'export', value: SamplePack): Promise<Uint8Array>;
      sample(action: 'install', value: SamplePack): Promise<string | false>;
      assets(action: 'cache' | 'refresh', version: string): Promise<{ version: string }>;
      textures(game: string, ids: string[]): Promise<Record<string, [string, string, string]>>;
      zip(files: Record<string, Uint8Array>): Promise<Uint8Array>;
      community: typeof community;
      save(envelope: unknown, as: boolean): Promise<boolean>;
    };
  }
}
