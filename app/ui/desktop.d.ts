import type { Sample, SampleInput, SamplePack } from '../domain/samples.ts';
import type { community } from '../native/community.ts';
declare global {
  interface Window {
    desktop: {
      cliVersion(id: string, since: number, session?: string): Promise<{project: any; file:string; at:number; session?:string} | undefined>;
      cliActivity(id: string): Promise<import('../domain/cli-activity.ts').CliActivity[]>;
      onProjects(fn: (open?: string) => void): void;
      onDesktopRequest(fn: () => void): void;
      recent(removed?: boolean): Promise<Array<{ id: string; draft?: boolean }>>;
      platform: NodeJS.Platform;
      feedback(action: 'record', value: { where: string; message: string }): Promise<void>;
      feedback(
        action: 'report',
        value: { kind?: import('../domain/feedback.ts').FeedbackKind; log?: boolean },
      ): Promise<import('../domain/feedback.ts').FeedbackReport & { errors: number }>;
      feedback(
        action: 'open',
        value: { kind?: import('../domain/feedback.ts').FeedbackKind; log?: boolean },
      ): Promise<void>;
      desktopSession(reply?: unknown): Promise<{id:string;deadline:number;request:{action:string;revision?:string;options:any}}|undefined>;
      preferences(action:'get'|'configure',patch?:unknown):Promise<{directory:string;auto:boolean;buildDetails?:boolean;railWidth?:number|null;velocityHeight?:number;velocityShown?:boolean;update:{phase:string;current:string}}>;
      layoutLibrary(request: import('../native/layout-library.ts').Request): Promise<ReturnType<typeof import('../native/layout-library.ts').layoutLibrary>>;
      skill(
        target: string,
        action: 'install' | 'status',
        name?: string,
      ): Promise<{
        path: string;
        status: 'installed' | 'missing' | 'outdated' | 'conflict';
      }>;
      sample(
        action: 'cue',
        value: import('../domain/cues.ts').CueInput,
      ): Promise<import('../domain/cues.ts').Cue>;
      sample(action: 'add', value: SampleInput): Promise<Sample>;
      sample(action: 'instrument', value: SampleInput & import('../domain/recorded-public-sound.ts').PublicSelection): Promise<Sample[]>;
      sample(
        action: 'cache',
        key: string | import('../domain/recorded-public-sound.ts').PublicDownloadRequest,
      ): Promise<import('../native/sample-cache.ts').DownloadStatus>;
      sample(
        action: 'status',
        value?: import('../native/sample-cache.ts').LegacySound[],
      ): ReturnType<typeof import('../native/sample-cache.ts').sampleStatus>;
      sample(action: 'import', value: Uint8Array): Promise<Sample[]>;
      sample(action: 'export', value: SamplePack): Promise<Uint8Array>;
      sample(action: 'install', value: SamplePack): Promise<string | false>;
      assets(
        action: 'cache' | 'refresh',
        version: string,
        request?: string,
      ): Promise<{ version: string }>;
      onAssetProgress(
        fn: (
          request: string,
          progress: import('../native/asset-transfer.ts').AssetProgress,
        ) => void,
      ): void;
      textures(game: string, ids: string[]): Promise<Record<string, [string, string, string]>>;
      zip(files: Record<string, Uint8Array>): Promise<Uint8Array>;
      circuitPack(plan: import('../domain/circuit.ts').CircuitPlan, pack: SamplePack): Promise<Uint8Array>;
      media(game?: string): Promise<{ bank?: Record<string,string> }>;
      community: typeof community;
      save(envelope: unknown, as: boolean): Promise<boolean>;
      read(id: string): Promise<any>;
      accept(id: string, digest: string): Promise<void>;
      discard(id: string): Promise<{ project: any }>;
      history(action: 'list', id: string): Promise<import('../native/project-history.ts').VersionEntry[]>;
      history(action: 'read', id: string, entry: string): Promise<{ project: any }>;
      history(action: 'copy', id: string, entry: string): Promise<boolean>;
    };
  }
}
