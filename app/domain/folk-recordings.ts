// Folk instrument recordings that have no single-file public download.
// Each take names the archived source it comes from and how it was separated.
// Takes are whole independent performances; nothing here is resampled,
// time-stretched, looped, gain-adjusted or synthesized.
// See docs/民族乐器实录.md for evidence, pitch checks and exclusions.

export type FolkSource = {
  id: string;
  // file: whole file at url. zip: deflated/stored member at a byte range of url.
  // rar: member of a compressed RAR archive; must be extracted locally.
  kind: 'file' | 'zip' | 'rar';
  format: 'aac' | 'mp3' | 'wav';
  url: string;
  page: string;
  // SHA-256 and size of the downloaded file, or of the extracted archive member.
  sha256: string;
  bytes: number;
  // File name accepted in a --from directory.
  file: string;
  member?: string;
  // Byte offset of the member's compressed data and its ZIP CRC-32.
  zip?: { offset: number; csize: number; method: 0 | 8; crc32: number; archiveBytes: number };
};

export type FolkTake = {
  file: string;
  source: string;
  // Sample frames [start, end) taken from the decoded source, cut inside measured silence.
  frames?: [number, number];
  root: number;
  articulation: string;
  title: string;
  page: string;
  // Measured median f0 minus root, in cents.
  cents: number;
  sha256: string;
  // Earlier ffmpeg-built take with the same audio range, still accepted from --from.
  legacy?: string;
};

export type FolkArchive = {
  key: string;
  title: string;
  instrument: string;
  slot: string;
  license: string;
  licenseUrl: string;
  credit: string;
  range: [number, number];
  articulations: Record<string, string>;
  sources: FolkSource[];
  takes: FolkTake[];
  excluded: string[];
  notes: string[];
};

export type FolkGap = {
  key: string;
  title: string;
  slot: string;
  takes: number;
  covered: {
    roots: number[];
    articulations: Record<string, number[]>;
    velocities: [number, number][];
    durations: string[];
  };
  missing: string[];
};

const bisa = 'https://s3.amazonaws.com/bepress-streaming-outbox-production/article_files/';
const bisaPage = 'https://remix.berklee.edu/bisa-chinese-erhu-oneshots-';
function stream(id: string, path: string, page: string, sha256: string, bytes: number): FolkSource {
  return {
    id,
    kind: 'file',
    format: 'aac',
    url: `${bisa}${path}_160_00001.aac`,
    page: bisaPage + page + '/',
    sha256,
    bytes,
    file: id + '.aac',
  };
}

const cbf = 'https://zenodo.org/records/5744336/files/CBFdataset.zip';
const cbfBytes = 1571110267;
const pipaset = 'https://zenodo.org/records/6760047/files/Preview_pipaset_v1.rar';
function pipaMember(name: string, sha256: string, bytes: number): FolkSource {
  return {
    id: name,
    kind: 'rar',
    format: 'wav',
    url: pipaset,
    page: 'https://zenodo.org/records/6760047',
    sha256,
    bytes,
    file: name + '.wav',
    member: `Preview_pipaset_v1/Material/${name}.wav`,
  };
}

const noVelocity = '力度：来源没有同音同奏法的独立力度取次，只有 [0,1] 单层，未用增益模拟。';
const noDuration = '时值：只有自然尾音或整条演奏，未设 durationMs 短长分层，未裁短或循环。';

export const folkArchives: FolkArchive[] = [
  {
    key: 'folk-erhu',
    title: '二胡实录 · Berklee BISA',
    instrument: '二胡',
    slot: 'pling',
    // 二胡页只写「CC BY License」；BISA 合集页同一句链接到 CC BY 4.0（2026-12-21 核对）。
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    credit: 'Berklee Intersectional Soundbox Archive (BISA) · Yu Chun Chan（演奏）· Josefina Ugarte（录音）· Asher Deverna（编辑）',
    range: [62, 93],
    articulations: {
      accented: '重音',
      vibrato: '强揉弦',
      'vibrato-delayed': '后起揉弦',
      pizzicato: '拨弦',
      tremolo: '强弱抖弓',
      'tremolo-sustained': '持续抖弓',
      trill: '颤音',
      detache: '常规平弓长音',
      glissando: '滑音',
    },
    sources: [
      stream('erhu-accented-9', 'c6/c1/02/c6c10255035626c4fef3da9a94cd3750c193e1f17720490de7d93e2b19cdc935', 'accented/9', 'dd1e92b5954a8556520cd770653a89a31ee774c2b678da3377faa3e194d59a18', 13646),
      stream('erhu-accented-13', 'fd/65/80/fd6580a38d41ae760296b6aa17bf6232111cff3a31196b134b4aaa5182a50a2c', 'accented/13', '254f0139a0306b049d19f7fbefa5f543d0ed6c6311896dd15bfd293d847c2f80', 5849),
      stream('erhu-accented-15', 'c9/26/39/c926396207e947d69619b32dbd6a0127313261e5a640cf10f6bfa56a8ca52230', 'accented/15', 'ce7f66204a7dddecec2aa1ea9f3effe597dd74e035a2a2793de910633b83333b', 5828),
      stream('erhu-accented-12', '4a/c2/88/4ac288ad16ca6cf7552303bdf5558bb247ad9e4ac7646e5a0a51d54108467bb8', 'accented/12', 'f69cea806909217b8df9e224e75cdb08fd4ab27a57d387b7cafd3f1eecae57c7', 4796),
      stream('erhu-accented-14', '9d/76/d3/9d76d3d9b817d6f226646291c676b9edc442a79f52d384e90219f67a47734f01', 'accented/14', 'd58a44db966740f6b4cff4109b09e247c90647d97cc07bb1efdf4aa7d3c33492', 5801),
      stream('erhu-accented-16', '3a/2f/24/3a2f244932b853f2dcdbd1ffd0b53088f2c0936650b9a7ca93b3b3ef1b9194f4', 'accented/16', '1f1958292582ae1d7eacc1a8a6c095a89399c5857cd13085115ba129a9ebe1f3', 6204),
      stream('erhu-vibrato-3', '16/4f/b7/164fb7255a6647b270f45c7d2b39174811116368ce9303fbd07bd42500cb0f05', 'vibrato/3', '9fde2589b6f412936120fda43cdfd059bcbddac6705bac977795d9e5b6061f5d', 65601),
      stream('erhu-vibrato-1', 'f4/0b/01/f40b01c3013d10bea286f2e880896d2cc8a121f225d13a6339ca89894f6f93db', 'vibrato/1', '935f714b1d02d34ef81488abd5d89cf978a6f013cb67967656060abb7a18353f', 60211),
      stream('erhu-pizzicato-3', 'b0/c3/7c/b0c37c2a4d382886bd36a8808d3215c838683fc51ce467a7f2033b8f2725b292', 'pizzicato/3', '3e2b0826bcba97b6596e53b36fdae7525fdb50167906edfe551a873c68a23a2c', 7583),
      stream('erhu-tremolo-3', '47/12/55/471255cafad64a20ceb7414f16a8cd623f27da4d5694d6654818ed18764d4da4', 'tremolo/3', 'b72baac71f31bd33e04f28e865d3636bea28562b77f467519841b235241d8958', 50336),
      stream('erhu-tremolo-4', '14/0f/ad/140fad71233db96f33f01fb715bb0d48a3a75a681fdcee4be43bdd2de6b63ce7', 'tremolo/4', '76f1c0c84341480320637654612aedadc151dc009c32580bcd21fbf2d8d9a114', 53807),
      stream('erhu-trill-6', '94/e9/ef/94e9effc20225f14c373c99f9ed2f7b18c89f06edfb7ce70458130cf01296d54', 'trill/6', 'e2ca96322505cf882ce928204426077cb4987471dc8a826f6a1473a6437ecd2b', 52366),
      stream('erhu-trill-5', '37/53/c3/3753c35a4d17197863342168884714e3682eab687c96a082984546a8fa2623e8', 'trill/5', 'b025ee71ba1f217d273d41e9d5dd06bb49c699d30cf410ceb10ea71cd2327b3c', 58667),
    ],
    takes: [
      { file: 'erhu-d4-accented.wav', source: 'erhu-accented-13', root: 62, articulation: 'accented', title: 'Accented D4', page: bisaPage + 'accented/13/', cents: 3, sha256: 'c22c264305fff23e1bef4cff14afa647233e4544f84013bf84d760c430b5fcaa' },
      { file: 'erhu-f4-accented.wav', source: 'erhu-accented-15', root: 65, articulation: 'accented', title: 'Accented F4', page: bisaPage + 'accented/15/', cents: 8, sha256: 'ce4e2188b27626541709dc0889356ae79636b8d02448b81a4f5367576e044ff7' },
      { file: 'erhu-a4-accented.wav', source: 'erhu-accented-9', root: 69, articulation: 'accented', title: 'Accented A4', page: bisaPage + 'accented/9/', cents: 25, sha256: '8eeced291dddc73fab70c48d789cecb39407769ce1b1f29c178e3ae640307381', legacy: '3e3d16b66c724d890a15b67a9f6b09e03b2ad82b238e46a73c19870b26bd24cc' },
      { file: 'erhu-c5-accented.wav', source: 'erhu-accented-12', root: 72, articulation: 'accented', title: 'Accented C5', page: bisaPage + 'accented/12/', cents: 1, sha256: '7df9640fc84405bf103a5ea293402d20eee49efe8feaa00e430d5a4525762e35' },
      { file: 'erhu-eb5-accented.wav', source: 'erhu-accented-14', root: 75, articulation: 'accented', title: 'Accented Eb5', page: bisaPage + 'accented/14/', cents: -44, sha256: 'f08d30e5dadd774bc88489dfac2649c8a64ed949ddd230736a93f8ce1b195e3a' },
      { file: 'erhu-gb5-accented.wav', source: 'erhu-accented-16', root: 78, articulation: 'accented', title: 'Accented Gb5', page: bisaPage + 'accented/16/', cents: 2, sha256: 'c0edebcbda7fb6ff959c474bb1945a19aae91cc987ffe0bf6c7ed3ae6a555e5c' },
      { file: 'erhu-a4-vibrato.wav', source: 'erhu-vibrato-3', root: 69, articulation: 'vibrato', title: 'Vibrato Intensive (A4)', page: bisaPage + 'vibrato/3/', cents: 12, sha256: '61d838f4cc20f3f6ed611f890917d9c91b7554fbd0fc6f43673f7ba9a0097fed', legacy: '664c6ea3e1aed317ed09733300bad4c161f33fdef672a06077e778fad10a8f21' },
      { file: 'erhu-a4-vibrato-delayed.wav', source: 'erhu-vibrato-1', root: 69, articulation: 'vibrato-delayed', title: 'Vibrato Delayed (A4)', page: bisaPage + 'vibrato/1/', cents: 27, sha256: '1b0c4d7871d13fb8c78e4693be0e290eeb12dd1365a3d37c30ff8ce4e4fcadd2' },
      { file: 'erhu-e5-pizzicato.wav', source: 'erhu-pizzicato-3', root: 76, articulation: 'pizzicato', title: 'Pizzicatto (E5)', page: bisaPage + 'pizzicato/3/', cents: -20, sha256: '96ab399696b77fb2daa5da4845e35ffbd323c356e90ae1f15cb4ded937a6b07f', legacy: 'ea2ecf0e5fb80d693f610f7ac9258611cfc31e45aa52b05d97253b1379060464' },
      { file: 'erhu-e5-tremolo.wav', source: 'erhu-tremolo-3', root: 76, articulation: 'tremolo', title: 'Tremolo Fp (E5)', page: bisaPage + 'tremolo/3/', cents: 23, sha256: '09ef72e8431cfee204494519c7ce95595d4972b597e30cb48af09eae7159a70c', legacy: 'e9426f0a263b2cdcdfde35c776cb5ad66af0c9450459e8881e1e7d7a071c8568' },
      { file: 'erhu-e5-tremolo-sustained.wav', source: 'erhu-tremolo-4', root: 76, articulation: 'tremolo-sustained', title: 'Tremolo Sustained', page: bisaPage + 'tremolo/4/', cents: 27, sha256: '61251db5a9ffade06247c27ccc3d02c88565626613a5384eb3ab3c26f580cea9' },
      { file: 'erhu-e4-trill.wav', source: 'erhu-trill-6', root: 64, articulation: 'trill', title: 'Trill Regular (E4)', page: bisaPage + 'trill/6/', cents: -11, sha256: 'bbc8eff5223bb2a9ac0c60ab15021c0119b4324ce2057df23ea2515cc9987d6c' },
      { file: 'erhu-b4-trill.wav', source: 'erhu-trill-5', root: 71, articulation: 'trill', title: 'Trill Regular (B4)', page: bisaPage + 'trill/5/', cents: 29, sha256: 'f0bc03fe581a81b124fe521074a2e85f52d8f17e2e18a351aa91baa2a0107686' },
    ],
    excluded: [
      'Accented Ab4（accented/11）实测比 Ab4 高 48 音分，超出 ±45 音分验收线。',
      'Accented A5（accented/10）页面嵌入的是与 A4 相同的音频流，未入库。',
      'Vibrato Regular A4（+48）、Regular E5（+63）、Delayed E5（+46）、Pressurized A4（+62）、Pressurized E5（+104）实测偏离标注音高，未入库。',
      'Pizzicatto (A5)（pizzicato/1）实测接近 A4 偏高 51 音分，与标注不符，未入库。',
      '原始 WAV 下载经 Cloudflare 返回 403，只能取机构的公开 AAC 试听流，需 FFmpeg 解码。',
      'Freesound tarane468 的 Chinese Erhu 包自述采自免费虚拟乐器；同作者 Erhu Violin 包未说明是否实录，均未入库。',
    ],
    notes: [noVelocity, noDuration, '缺常规平弓长音（detache）与滑音的定音取次；Glissando 条目为音高滑动，没有单一根音。'],
  },
  {
    key: 'folk-dizi',
    title: '笛子实录 · CBFdataset v1.2',
    instrument: '笛子',
    slot: 'flute',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    credit: 'Changhong Wang, Emmanouil Benetos, Elaine Chew · CBFdataset v1.2（中国音乐学院专业竹笛演奏者）',
    range: [67, 93],
    articulations: { vibrato: '颤音（揉音）', flutter: '花舌', sustain: '普通长吹', tongued: '短吐' },
    sources: [
      {
        id: '9C_Iso_Vibrato',
        kind: 'zip',
        format: 'wav',
        url: cbf,
        page: 'https://zenodo.org/records/5744336',
        sha256: '58350b3ec9864048d1e35f8f260aa87a6b02eb6fb0dc0c528c5505c6df001b1b',
        bytes: 7946672,
        file: '9C_Iso_Vibrato.wav',
        member: 'Player9/Iso/9C_Iso_Vibrato.wav',
        zip: { offset: 1291612066, csize: 4848223, method: 8, crc32: 4119655399, archiveBytes: cbfBytes },
      },
      {
        id: '1C_Iso_FT',
        kind: 'zip',
        format: 'wav',
        url: cbf,
        page: 'https://zenodo.org/records/5744336',
        sha256: '67f8a8ea9ad4117e780bd47901968ab2f2f3bdf3a91ecd943a250e25acaacc16',
        bytes: 8704868,
        file: '1C_Iso_FT.wav',
        member: 'Player1/Iso/1C_Iso_FT.wav',
        zip: { offset: 2133287, csize: 4388153, method: 8, crc32: 388132349, archiveBytes: cbfBytes },
      },
    ],
    takes: [
      ...(
        [
          ['b4', 71, [0, 110250], -8, '13acf9c15d54cfc5ea09b24afe47551015bb108baa65b3e9ae961943f65bc57f', '4d7a5ce993395931538a11ec4bceb92718cea80bf9f92436d0e2c2709d24b485'],
          ['d5', 74, [227115, 335160], -22, '6e7f7358420a6230e8d7015bb8e120b802a798367eb7e5bace66c834df9ffa07', '642037b053f54f87ab2cea7e41dfb66b17e68189b8f5cf0d7cc4171d5813ba6d'],
          ['e5', 76, [335160, 462168], -17, 'dd1d55105a3dabf5b4d7563eaacfdf54201c8a155fa77dbda1ce8668c91f065e', 'c060c116e321c15af3d3651768511019a7afc6501d69aa4f13eb6f305a83f1e4'],
          ['d6', 86, [942858, 1062810], -20, 'ad860d0403f5b8a0d04a8f8974a51f10c6c6d426d794c4fa8e47d4a92c03b2ca', '5011e92c1b3db0670ffbf357eafce5436a766f91b0dfc9ac0b1abe1793272343'],
          ['e6', 88, [1062810, 1177470], -6, 'c20eb113b90d3b30c193316a5c64c6b05089ee2853a53d8ace953d976baa6535', 'afbd2e11b9d5d98c9372f0242b501122e1bed07f2e9dd4169d3f297a911f3c94'],
        ] as const
      ).map(([name, root, frames, cents, legacy, sha256]) => ({
        file: `dizi-${name}-vibrato.wav`,
        source: '9C_Iso_Vibrato',
        frames: [...frames] as [number, number],
        root,
        articulation: 'vibrato',
        title: `Player9 C 调笛 Vibrato ${name.toUpperCase()}`,
        page: 'https://zenodo.org/records/5744336',
        cents,
        sha256,
        legacy,
      })),
      ...(
        [
          ['g4', 67, [11346, 100704], -17, '87c0862f3d4fae53f7dc85fd4b86d4334759c91aec7603b1cbf2b4f1039d2a74'],
          ['a4', 69, [100704, 198496], -4, 'cac1e59b436b6dc0f94f0e2faf366dbfc092cd8aa562f84d46eec3590705aeb8'],
          ['b4', 71, [198496, 288832], -3, '233fedf789b5b2849568c8d38b889fc227cc397f51b490766cae72b8e82bdfe5'],
          ['c5', 72, [288832, 381312], 9, '46b8d2fad791bea52b97c762d3b16a7794dbfc5092b159f989cf2b86534ea20f'],
          ['d5', 74, [381312, 471072], 16, 'a1bb6f0a0b30074aa518ca6c5322302016e9721023d20c9dda70663dbcfa003b'],
          ['e5', 76, [471072, 562752], 22, '98d315f529f5639137695792ad8149bfd016cf30e9701067a2c39a61d39dfea5'],
          ['f5', 77, [562752, 654560], 38, 'b47806794fc4ecc29caad4c240e34a02d9ab96023a7a4b79240f9c64572d8462'],
          ['g5', 79, [654560, 746848], 13, 'a15570768752b9542bf53dc895927b3914f9156fbd61a4fb89e80d7996252175'],
          ['a5', 81, [746848, 838176], 7, '3234e3b80c98aca90cd3525e2249bb6e052c1ae4defe116786c4ab5878840dad'],
          ['b5', 83, [838176, 924224], 14, '99eec5b4145846e0c193e1ecd19f0006daf92b1d87f6f2d312f2360d42d34de3'],
          ['c6', 84, [924224, 1012608], 30, 'b316aee321cf175ffa88f06dcf12a51251b276e8b33f79407fa4a51c0fe52a71'],
          ['d6', 86, [1012608, 1098592], 32, '5bcd55d89912b0ac0e9025d7574d85d9ff9f4c9be70a82d9ef00d1985abd467f'],
          ['a6', 93, [1360384, 1450804], 40, '13973af06736eaf15d9b660dbdc2c5f1817cb00cbaae33950e4b114b401247fa'],
        ] as const
      ).map(([name, root, frames, cents, sha256]) => ({
        file: `dizi-${name}-flutter.wav`,
        source: '1C_Iso_FT',
        frames: [...frames] as [number, number],
        root,
        articulation: 'flutter',
        title: `Player1 C 调笛 FT ${name.toUpperCase()}`,
        page: 'https://zenodo.org/records/5744336',
        cents,
        sha256,
      })),
    ],
    excluded: [
      'Player1 花舌第 13–15 次（约 E6、F6、G6）实测偏高 46–73 音分，未入库。',
      'Player7、Player9 花舌候选含相邻连续音高，无法确认独立边界。',
      'Freesound Hypnotriod「Flute Dizi C」包许可为 CC0，但未声明是否实录，且自述半音为变调制作，未入库。',
      'CarlosCarty 五支均为多音乐句，不作单音。',
    ],
    notes: [noVelocity, noDuration, 'CBFdataset 的 Iso 目录只有技巧录音，没有普通长吹和短吐的独立单音。'],
  },
  {
    key: 'folk-guzheng',
    title: '古筝实录 · nanliu_music',
    instrument: '古筝',
    slot: 'guitar',
    license: 'CC0 1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    credit: 'nanliu_music · Freesound 847157',
    range: [38, 86],
    articulations: { pluck: '单拨', tremolo: '摇指', glissando: '刮奏', bend: '按滑音' },
    sources: [
      {
        id: 'guzheng-847157',
        kind: 'file',
        format: 'mp3',
        url: 'https://cdn.freesound.org/previews/847/847157_18537710-hq.mp3',
        page: 'https://freesound.org/people/nanliu_music/sounds/847157/',
        sha256: '5e0204e3f110922f9dc19b0f24d029406ec0bc0e0ae2eaa80e27682952eacacf',
        bytes: 253827,
        file: 'guzheng-847157.mp3',
      },
    ],
    takes: [
      { file: 'guzheng-a3.wav', source: 'guzheng-847157', frames: [0, 264600], root: 57, articulation: 'pluck', title: 'GUZHENG Single Note · 第一拨', page: 'https://freesound.org/people/nanliu_music/sounds/847157/', cents: -6, sha256: '3ba6fc6b290f942ccc98f4729a5dea8c10db1f2b5455b623d64cfa7c79c1d656', legacy: '9c9d17c65253b9a009092b2f87a57dfb277e60d57148f8148587274b07b5c500' },
      { file: 'guzheng-c3.wav', source: 'guzheng-847157', frames: [264600, -1], root: 48, articulation: 'pluck', title: 'GUZHENG Single Note · 第二拨', page: 'https://freesound.org/people/nanliu_music/sounds/847157/', cents: -5, sha256: '7cb48c17495483e904ce8a9ccaf57c7b735a6128a1b0e56b0c4c51eac92dead6', legacy: '4fa1aeba7a7b3f4949baf365fb5b2a062c7eceacf15ba06e8448e9d84cab35bd' },
    ],
    excluded: [
      'Freesound 原始 WAV 需登录，只能取 HQ MP3 试听流。',
      'Pufermufin D 调试奏为多音连续演奏，且下载曾中途超时，完整内容未核验。',
      'xserra GuZheng.wav（CC BY 4.0）为毕业音乐会片段，mmiron 苏州现场含人声和琵琶，均不能取独立单音。',
      'Guzheng Tech99、CTIS 为 CC BY-NC-ND 4.0；越南筝、伽倻琴、GarageBand 录音不是古筝实录。Wikimedia Commons 古筝分类无音频文件。',
    ],
    notes: [noVelocity, noDuration, '只有 C3、A3 两个音区，摇指、刮奏和按滑音没有可核验的独立录音。'],
  },
  {
    key: 'folk-pipa',
    title: '琵琶实录 · PipaSet',
    instrument: '琵琶',
    slot: 'harp',
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    credit: 'Yuancheng Wang, Yuyang Jing, Wei Wei, Dorian Cazau, Olivier Adam, Qiao Wang · PipaSet preview v1',
    range: [45, 86],
    articulations: { pluck: '单拨', tremolo: '轮指' },
    sources: [
      pipaMember('mono_str2_E5__0', 'b6181177ccb32214b8a37802c0083d4f52656b7feb1439778be433dbc0e6c54a', 1166232),
      pipaMember('mono_str2_F5#_p5', '6f9467c3c965cdaf0865f3f15d14e6a51888f09e8f6bec10c62c3a9919fba205', 1161384),
      pipaMember('mono_str2_G5__n5', '5222f067d835e3c260bd9632892e5434c9d72414085cd7f149b7af3c494b7236', 1365380),
      pipaMember('mono_str1_A5__0', 'c678f4d8476457a0169b55a7dddb443f87889a2c01eb9f96f16c3e5ae95900d6', 813946),
      pipaMember('mono_str1_B5__p5', '1085ba954629ce2c3fce3d841c5b4e1a50a2ed469a16e4f863914ffc4a7000e8', 316418),
      pipaMember('mono_str1_C6#_0', '8654ba7e22c1c18926516abb131b1b031166c33ba652287121ffc16798e5feb8', 499050),
      pipaMember('mono_str1_A6__p5', '246c877a3e834cdb8ef8b392a2e0c5cef311e97ce55e43825e9fd83d09f9f852', 758234),
      pipaMember('mono_str1_B6__n5', '3633d4810d57757f3a1de41445769e59739570df4af0eef375f4c77e4ad676f5', 756194),
    ],
    takes: (
      [
        ['e3', 52, 'mono_str2_E5__0', 2, 'b6181177ccb32214b8a37802c0083d4f52656b7feb1439778be433dbc0e6c54a'],
        ['fs3', 54, 'mono_str2_F5#_p5', 2, '6f9467c3c965cdaf0865f3f15d14e6a51888f09e8f6bec10c62c3a9919fba205'],
        ['g3', 55, 'mono_str2_G5__n5', -5, '5222f067d835e3c260bd9632892e5434c9d72414085cd7f149b7af3c494b7236'],
        ['a3', 57, 'mono_str1_A5__0', 1, 'c678f4d8476457a0169b55a7dddb443f87889a2c01eb9f96f16c3e5ae95900d6'],
        ['b3', 59, 'mono_str1_B5__p5', 7, '1085ba954629ce2c3fce3d841c5b4e1a50a2ed469a16e4f863914ffc4a7000e8'],
        ['cs4', 61, 'mono_str1_C6#_0', -1, '8654ba7e22c1c18926516abb131b1b031166c33ba652287121ffc16798e5feb8'],
        ['a4', 69, 'mono_str1_A6__p5', 7, '246c877a3e834cdb8ef8b392a2e0c5cef311e97ce55e43825e9fd83d09f9f852'],
        ['b4', 71, 'mono_str1_B6__n5', -3, '3633d4810d57757f3a1de41445769e59739570df4af0eef375f4c77e4ad676f5'],
      ] as const
    ).map(([name, root, source, cents, sha256]) => ({
      file: `pipa-${name}-pluck.wav`,
      source,
      root,
      articulation: 'pluck',
      title: `PipaSet Material ${source}`,
      page: 'https://zenodo.org/records/6760047',
      cents,
      sha256,
    })),
    excluded: [
      'PipaSet 原文件名的八度与实测基频相差两组，根音按实响基频定。',
      'mono_str1_C6__0 的衰减段出现与根音不一致的强分量，未入包。',
      'PipaSet 为 RAR 压缩存档，RSNote 不解压 RAR，需先用 tar 或 7-Zip 提取 Material 成员后以 --from 提供。',
      '《十面埋伏》等曲目分轨不切作样本；Freesound Pipa-A4 为 CC BY-NC 4.0；Pianobook EULA 限制再分发。',
    ],
    notes: [noVelocity, noDuration, '低于 E3 的音区和轮指尚缺可核验的独立录音。'],
  },
];

export function folkArchive(key: string) {
  const item = folkArchives.find((a) => a.key === key);
  if (!item) throw Error(`没有名为 ${key} 的民族乐器实录，可选：${folkArchives.map((a) => a.key).join('、')}`);
  return item;
}

function spans(list: number[]) {
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) {
    let j = i;
    while (list[j + 1] === list[j] + 1) j++;
    out.push(j > i ? `${list[i]}–${list[j]}` : String(list[i]));
    i = j;
  }
  return out.join(', ');
}

// Read-only coverage report: what each archive really holds and what is missing.
export function folkGaps(key?: string): FolkGap[] {
  return (key ? [folkArchive(key)] : folkArchives).map((a) => {
    const roots = [...new Set(a.takes.map((t) => t.root))].sort((x, y) => x - y);
    const articulations: Record<string, number[]> = {};
    for (const t of a.takes) (articulations[t.articulation] ??= []).push(t.root);
    for (const list of Object.values(articulations)) list.sort((x, y) => x - y);
    const missingRoots: number[] = [];
    for (let n = a.range[0]; n <= a.range[1]; n++) if (!roots.includes(n)) missingRoots.push(n);
    const missingArticulations = Object.keys(a.articulations).filter((k) => !articulations[k]);
    const missing = [
      `音区 MIDI ${a.range[0]}–${a.range[1]} 未实录：${spans(missingRoots) || '无'}`,
      ...(missingArticulations.length
        ? [`奏法未实录：${missingArticulations.map((k) => `${k}（${a.articulations[k]}）`).join('、')}`]
        : []),
      ...a.notes,
      ...a.excluded,
    ];
    return {
      key: a.key,
      title: a.title,
      slot: a.slot,
      takes: a.takes.length,
      covered: { roots, articulations, velocities: [[0, 1]], durations: ['natural'] },
      missing,
    };
  });
}
