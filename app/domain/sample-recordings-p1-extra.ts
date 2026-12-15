import type { RecordedPublicSound } from './recorded-public-sound.ts';

// P1 follow-up batch. Each zone is one complete published single-note file;
// nothing is trimmed, looped, retuned or re-levelled before hashing.
const iowaHornPage = 'https://theremin.music.uiowa.edu/MIS-Pitches-2012/MISHorn2012.html';
const iowaHornBase =
  'https://theremin.music.uiowa.edu/sound%20files/MIS%20Pitches%20-%202014/Brass/Horn/';

// MIDI root, Iowa note name, bytes, decoded duration (ms), SHA-256. The first row is the default.
// prettier-ignore
const hornRows: [number, string, number, number, string][] = [
  [67,"G4",629080,2375,"3cf06b3ad316cbff3c1b1949ac9e98c7c9a03f9890c664b6d189a955391c64b0"],
  [34,"Bb1",670450,2531,"ee8ef3115ca7b3e3accb6eb2b07bee071f2c5a9da923eff22376b3e46e7be3eb"],
  [35,"B1",750754,2835,"fb6fd034ce9b8ea3392e940c368afbc1ccfb3f870b13c49935d4f98d91f18eda"],
  [36,"C2",708100,2674,"5c2b772f6586fddc3ed0c51833a495d8fcc3a5a45e6b3d5883a1720434bff548"],
  [37,"Db2",753706,2846,"c61b825393e04a619e679118779b0d07fb112490660b3483fd02792682e924ae"],
  [38,"D2",756892,2858,"449251c0c6c44d86d076793152bb50369c6a20e2614622d3d686114d7172e6b3"],
  [39,"Eb2",732496,2766,"dd3a5b975776f9245fb035ff22edcacc0b5e63c30063795e2160e701958c6913"],
  [40,"E2",739918,2794,"a2e02b0c705823887e31b649fe9d304173053b70ade817a3ac50318c6cd81502"],
  [41,"F2",718708,2714,"653af2e372b8992d2b0dbf94c5958850f5bbc5cbdc0e4230bedb20c3b868f2d7"],
  [42,"Gb2",745222,2814,"83f2abe7a53af73c06ec619e6becf9e5b643f05ae3fa99d94a80f99b92025376"],
  [43,"G2",737800,2786,"58dbf9cca15bf32c79470f05252857cf4a6bde9389763b6a4dd818d9e5b0692e"],
  [44,"Ab2",740986,2798,"6f433838ae146a655ab74010925772b2e2375507aa7a3b2d345b353ce96369aa"],
  [45,"A2",754768,2850,"cff68c70d663c449cb9f4b3a1eddc3642d97604aee7620d23429ea201df88867"],
  [46,"Bb2",756892,2858,"2c2de9e740cec1ac3db44b4e024fcc2ab7576845c517256f2f91386ee4b5d58e"],
  [47,"B2",736270,2780,"eaac8701895e5f3558e9c8c2f9b3d9f3dfb665be4f8149a2ce7ee22dc27b756f"],
  [48,"C3",767494,2898,"f379032972ea99a6dc828a2ec0685012ccaf07f945b6282a70588b64dbf8f2ce"],
  [49,"Db3",747346,2822,"74857493bb2695ed8432b779b9f28982af5aa682a10ea32a66013bc4ae00a431"],
  [50,"D3",769090,2904,"4eb3c6f4dddacdbb4bfa20f5f4fc60f53aece098c32dbf9b661fa0e49517e201"],
  [51,"Eb3",766966,2896,"5ac73b4c70f3f7553306a07a4b1490a31323d4ae90eaf2f91ec790f73caf62c6"],
  [52,"E3",739924,2794,"00b20662bb78ecb32889bf7e6e048153a36cf285d5496b048f6af633c86bdbe8"],
  [53,"F3",716584,2706,"38ecc7c44c974b8c8fa704f3a4faec8fa5b6cd6ea6bac6d015a2fa84052ee145"],
  [54,"Gb3",693778,2620,"c6a9b5b8e52922abb369d3213fcd7a996198e5e9134930623cd55b1a83ceb413"],
  [55,"G3",726130,2742,"4269789e33b0aeac473ac3af967748a91e9c9b8cbc8f3d7a1ec699e768dc1cab"],
  [56,"Ab3",803032,3032,"568746c757de2c9fa7290f9979f8685a243f889cc20f08954906ceb05f1c1db1"],
  [57,"A3",797728,3012,"f76e8c2f36769c9f5041ed9c870ab4acb92d35631bc66e1b43af054cf183ddc8"],
  [58,"Bb3",785530,2966,"b8bd43a18be0ad9452f366329ada5adbec589a4f527cad2f974add942fae80a9"],
  [59,"B3",662866,2503,"32902b0c9b9c237475d47ee5b4915efd26a782e3faab2003801a2ec7da03ff44"],
  [60,"C4",637570,2407,"f67135ff89af7497abba9454a8442500879566459cc60780bdc67fe95ce1b23b"],
  [61,"Db4",692722,2616,"470967d76860ebf6237d4242be2ec7a2db2be7b50e25abb69785cf3b2ed87d7b"],
  [62,"D4",649234,2451,"7404168e8278f288562b5c05e792e7253373be7f23875b1d686a465e9feb7fa4"],
  [63,"Eb4",658252,2485,"0e21099278a974fb40a22bb9e2ddd15cccf3fb74c0c98e4777902d610d16402d"],
  [64,"E4",711814,2688,"ae380235ffd4823bbb7606e9d8c0be95a7a91576d992e4449114a340b1c4c6a5"],
  [65,"F4",734614,2774,"895d69904bc5ce04d26f95946bd679f2905d732f195ebe4b85fb77f067801c0b"],
  [66,"Gb4",630142,2379,"8b18db9b080d346e2ecf9ecb547104946cb4a115dc3520447f0a6580e7f36638"],
  [68,"Ab4",585070,2209,"e8ddaa10421a776440814d027169e927f2516ae4a423f320bfcbea724355d5e7"],
  [69,"A4",604690,2283,"8c1132e42f0943df33ba717b6f8dde8830e956ba6ae88bc45fb21cdf93e4d976"],
  [70,"Bb4",602038,2273,"01956c4ccac234675b6c01f82bbdb04c745375c740af9387d756c3ae96140928"],
  [71,"B4",613840,2317,"7ecb42b6da3a78ab4f3b0911f7136cc3419fccf573d379ce7d686ee58778cc43"],
  [72,"C5",609466,2301,"f962550935bb33c25a34bf64e6126162ff75ffd45770dbc161431790334936b5"],
  [73,"Db5",604156,2281,"682e49e3ad6cb4d9055b0015e2918be6096ec6ab846be1300576fb01cc8a14ef"],
  [74,"D5",615292,2323,"b7bf2b72fd0b8959650b3ab9c3a9b8da49e642dc9cca2e4d3a4a1b2f45c77a2f"],
  [75,"Eb5",602038,2273,"cf863d0f0dd14b456f636f552e237ad5b8d1558192aca8365fab732d02a50c97"],
  [76,"E5",616360,2327,"203c77a513006a61ee84abada1116f05008b96da59767215b911ac385061b330"],
  [77,"F5",582196,2198,"b07ebf7906973e36998d7e3bddad72d8c0c9ad00855c2e779ff4575961a6378b"],
];

export const p1ExtraSounds: RecordedPublicSound[] = [
  {
    key: 'p1-iowa-horn',
    title: '圆号·Iowa 逐音 ff',
    category: '铜管',
    provider: 'University of Iowa Electronic Music Studios · Jessica Wiskus（1997 无回声室录音，2014 逐音版）',
    homepage: iowaHornPage,
    license: 'Iowa MIS · free for any project',
    revision: 'Iowa MIS Pitches 2014 · Horn ff stereo',
    licenseUrl: 'https://theremin.music.uiowa.edu/MIS.html',
    requireRoots: true,
    gaps: [
      '仅 ff 一档。Iowa 逐音版没有 mf、pp 的单音文件，弱奏仍使用 ff 录音。',
      '2014 逐音版由 Iowa 从 1997 单声道音阶录音剪出并做中侧展宽，本目录原样保存其发布文件。',
      '缺独立短奏、渐强和弱音器层。',
    ],
    zones: hornRows.map(([root, note, bytes, recordedDurationMs, sha256]) => {
      const source = iowaHornBase + 'Horn.ff.' + note + '.stereo.aif';
      return {
        root,
        source,
        sha256,
        bytes,
        recordedDurationMs,
        layer: { articulation: 'sustain', velocity: [0, 1], source },
      };
    }),
  },
];
