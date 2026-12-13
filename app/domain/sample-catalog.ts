// Store only pinned metadata. The original seven keys and URLs identify embedded samples in older projects.
const tone = 'nbrosowsky/tonejs-instruments';
const toneRevision = '622c2f1c32c8cfce4158ddc3eb26e518ddef37e5';

// prettier-ignore
const legacy = [
  ['piano', '钢琴', '键盘', 'ffb6e03916ff5657418423847ec076d1c00cf1141121626af38dfb47e5da7dc0'],
  ['cello', '大提琴', '弦乐', '7ed182ad113e0dce2603a035d6b8bd3c627ec88d1249ae465bc024669ec2d2ba'],
  ['organ', '管风琴', '键盘', 'b286fcefcad51ad2898b6530d68deafe0e7fe93668b6bd75ff2c22d14d3bf39a'],
  ['saxophone', '萨克斯', '木管', '65a7c17a4faa7fc48eac2defe2053850d88945f2a3591c5da5d7d41a95184eb8'],
  ['guitar-acoustic', '原声吉他', '弹拨', 'b6033d0887ad6fe15bb7e3764fdbe43a44261ab7fb828f99af7a53a653438150'],
  ['guitar-electric', '电吉他', '弹拨', '31b11e41092bf345c3821e4302d493c4e4500c68b613f34158e6e4e1a66ba67a'],
  ['guitar-nylon', '尼龙弦吉他', '弹拨', '50eb789930a89bba369fdb64c6fa1d3829d281b3bd78699a40411418a0710b04'],
].map(([key, title, category, sha256]) => ({
  key, title, category, sha256,
  provider: 'tonejs-instruments',
  pitch: 'F♯4',
  file: key + '-Fs4.ogg',
  homepage: 'https://github.com/' + tone + '/tree/' + toneRevision,
  license: 'nbrosowsky / tonejs-instruments · CC BY 3.0 · https://creativecommons.org/licenses/by/3.0/',
  source: `https://raw.githubusercontent.com/${tone}/${toneRevision}/samples/${key}/Fs4.ogg`,
}));

const vsco = '440300901dfe9275fd84e0b7763af1f8443ae62e';
const vcsl = 'c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e';
const libraries = {
  vsco: {
    provider: 'VSCO 2 CE',
    homepage: 'https://github.com/sgossner/VSCO-2-CE/tree/' + vsco,
    base: 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/' + vsco + '/',
  },
  vcsl: {
    provider: 'VCSL',
    homepage: 'https://github.com/sgossner/VCSL/tree/' + vcsl,
    base: 'https://cdn.jsdelivr.net/gh/sgossner/VCSL@' + vcsl + '/',
  },
};

// Pitch at tuning 12, middle C = C4. The libraries use different octave numbering.
// prettier-ignore
const recordings = [
  ['vsco-horn', '圆号', '铜管', 'C4', 'Brass/F Horn/stac/MOHorn_stac_C3_v1_rr1.wav', '207dfd22aa76f803e52db44eda3ab76d6700bd86482be3c552b3d185bb14b014'],
  ['vsco-trombone', '次中音长号', '铜管', 'C4', 'Brass/Tenor Trombone/sus/tenortbn_sus_C3_v2_1.wav', '6858987188e6e87a24ea6b37d0f3c07921e8f891adafbdbd2c72bb8f7241e8ab'],
  ['vsco-trumpet', '小号', '铜管', 'C4', 'Brass/Trumpet/stac/Sum_SHTrumpet_stac_C3_v1_rr1.wav', '37d5af0c1b0046a90275d4ed6f9c69d8a15e840aecdc1b8bc56c2d13947984a3'],
  ['vsco-tuba', '大号', '铜管', 'D3', 'Brass/Tuba/stac/Tuba3_stac_D2_v1_rr1_Sum.wav', '60ab10563a779702305b80cee8cd6eeee73f834bb95f68db8a809bbc3fe26c1c'],
  ['vsco-bassoon', '巴松管', '木管', 'C4', 'Woodwinds/Bassoon/stac/PSBassoon_C3_v1_rr1.wav', 'efe8a7222f32181cdb752a9acc8860e47ec2a9e2f9b6dc4538f44747eed5786c'],
  ['vsco-clarinet', '单簧管', '木管', 'F4', 'Woodwinds/Clarinet/stac/DCClar_stac_F3_v1_rr1_sum.wav', '8df1cd6255c8d23e821236e3de39865e4f09016e34fb9725d20ed494741e6044'],
  ['vsco-oboe', '双簧管', '木管', 'F4', 'Woodwinds/Oboe/Stacc/Oboe_Stacc_F3_v1_rr1_Main.wav', '71484c065ea9753592b73f591e6195baaeab840506a6557bd5b126f63b2792f1'],
  ['vsco-flute', '长笛', '木管', 'C5', 'Woodwinds/Flute/stac/LDFlute_stac_C4_v1_rr1.wav', 'befba17301cc5ce3a4d55e05374659464040339b5cea8e35259df54f3bad44b3'],
  ['vsco-piccolo', '短笛', '木管', 'A♯5', 'Woodwinds/Piccolo/Stac/piccolo_A#4_staccato1.wav', '6ecb70160befbc7f388f8567372734398ead56c7f7f1b56f512c7e69774e7ede'],
  ['vsco-violin', '小提琴组·拨奏', '弦乐', 'F♯4', 'Strings/Violin Section/Pizz/VlnEns_Pizz_F#3_v1_rr1.wav', 'a4b60e0fe3090df0282dfd78eb74ac0a4977d8029ed69dd1d67d736e76d33362'],
  ['vsco-violin-bow', '小提琴组·拉奏', '弦乐', 'F♯4', 'Strings/Violin Section/susVib/VlnEns_susVib_F#3_v1.wav', '8dc13d197373f0d1fe1b0744de57796800bde372906d3667398c55d473a383ea'],
  ['vsco-viola', '中提琴组·跳弓', '弦乐', 'C5', 'Strings/Viola Section/spic/Violas_spic_C4_v1_rr1.wav', 'fa031c44b043313f858e1d732f0afda1ac791e5e44f9951daa9380308f799a7d'],
  ['vsco-cello-pizz', '大提琴组·拨奏', '弦乐', 'C4', 'Strings/Cello Section/pizzT/pizzT_C3_v1_RR1.wav', '63353870ad00cebe9882b96abcceae12480d37b78b62ded6228fb638871e8a81'],
  ['vsco-contrabass', '低音提琴·拨奏', '弦乐', 'F♯2', 'Strings/Solo Contrabass/Pizz/BKCtbss_Pizz_F#1_v1_rr1.wav', '6f91a2747ce3cea061c670f7bf5dc8611eef1c3af8d6e2dca75b6dac5a65bfc6'],
  ['vsco-harp', '竖琴', '弹拨', 'C3', 'Strings/Harp/KSHarp_C3_mf.wav', 'e5d232771704e140959819de8cf2a3e0ba49d021ca77354c42664ce4fce6d9f3'],
  ['vsco-marimba', '马林巴', '键盘打击', 'C5', 'Percussion/Marimba/Marimba_hit_Outrigger_C4_loud_01.wav', '4af539d47a452d7fad26e171b1c8adcca272cee97191f040d192680462c880b8'],
  ['vsco-xylophone', '木琴', '键盘打击', 'C5', 'Percussion/Xylo/Xylo_Medium_C4_ff_01_far.wav', 'ef8650516f0734369c5f409f726315db13544e508f59cb82cf46f4206c10518d'],
  ['vsco-glockenspiel', '钟琴', '键盘打击', 'C6', 'Percussion/Glock/glock_medium_C5.wav', '635f898e0bcb6975b96b18efd9c896f6f1b97ff12174a339ada4814e49675660'],
  ['vsco-anvil', '铁砧', '打击', '非定音', 'Percussion/Anvil_Hit1_v3_Sum.wav', 'ac62de051bfb948a022bb2b06e785f0f62dadd8ef39a11a8d5304869a013945a'],
  ['vsco-bass-drum', '大鼓', '打击', '非定音', 'Percussion/BDrumNewhit_v6_rr1_Sum.wav', 'bb8966b0478cf77e3ed7e484fcfb212c1b9df356cc9a56017e1d3b4c5f6341bc'],
  ['vsco-claves', '响棒', '打击', '非定音', 'Percussion/Claves1_Hit_v3_rr1_Sum.wav', '5561306630b21fd9c0bfaf843c36bff29c90ea1bf84ee03c95b8996af24c0a4b'],
  ['vsco-cowbell', '牛铃', '打击', '非定音', 'Percussion/Cowbell1_Hit_v3_rr1_Sum.wav', '9904e9c62e9a15258742095d1c48f0fac7d13ce3bcf242823912b17f3fabd7b7'],
  ['vsco-triangle', '三角铁', '打击', '非定音', 'Percussion/Triangle6-Hit_v2_rr1_Sum.wav', '6777424db5e9f6955489dbcfb5d91695d40c97764c67051f182aaecd17c61468'],
  ['vcsl-recorder', '巴洛克中音竖笛', '木管', 'F♯4', 'Aerophones/Edge-blown Aerophones/Baroque Alto Recorder/Staccato/AltRecorder_Stac_F#3_rr1_Main.wav', 'f531d860feaeacb5313ffbdd9a2dca2fc653065d303c88cd1b8bcf2acd0d9ff2'],
  ['vcsl-tenor-recorder', '巴洛克次中音竖笛', '木管', 'F♯4', 'Aerophones/Edge-blown Aerophones/Baroque Tenor Recorder/Sustain/TenRecorder_Sus_F#3_rr1_Main.wav', '35f40900dc698e4d889e1390728165e481b710fb055065483374f3795d6a75df'],
  ['vcsl-ocarina', '陶笛', '木管', 'A♯6', 'Aerophones/Edge-blown Aerophones/Ocarina, Small/Staccato/ocarina_A#5_staccato0.wav', '0e9a5ec38f113ebafac418e46d715647d19ab9d2af3f455a9ec59f71c4c55c40'],
  ['vcsl-harmonica', '口琴', '簧片', 'C4', 'Aerophones/Free Aerophones/Harmonica-Hohner-Special20-C/Sustains/Normal/Hohner-Special20_Normal_C3.wav', 'bca5969e869166a45740fc5438808eab521479d992ba681d6f92b373d388a317'],
  ['vcsl-saxello', '弯颈高音萨克斯', '木管', 'F♯4', 'Aerophones/Reed Aerophones/Saxello/Staccato/BrettSaxello_Stcts_MainSpirit_F#3_vl1_rr6.wav', '03fd82e910354720c1b1f82a6d8ae01254e1fa75686aafe6360d064fcfd8331f'],
  ['vcsl-folk-harp', '民谣竖琴', '弹拨', 'F♯3', 'Chordophones/Composite Chordophones/Folk Harp/EWHarp_Normal_F#2_v2_RR1.wav', 'c872acf29a7863663a8bcdb6e4511fdfb53117e2793a5effcae2f5a264c33615'],
  ['vcsl-strumstick', '三弦琴（Strumstick）', '弹拨', 'F♯4', 'Chordophones/Composite Chordophones/Strumstick/Finger/Strumstick_Finger_Str1_Main_F#2_vl1_rr1.wav', '29a5eee1e74a90606c7da08bbf685d3adab1095cc9bef00bf265f3a35fadea05'],
  ['vcsl-dan-tranh', '越南筝', '弹拨', 'F♯3', 'Chordophones/Zithers/Dan Tranh/Normal/F#2_f_1.wav', '45685d2f39a01531bdc16182fe7658ff8737a602ed3f1f8b53f7ff02dc00800a'],
  ['vcsl-psaltery', '萨尔泰里琴', '弹拨', 'F♯5', 'Chordophones/Zithers/Psaltery, Bowed and Plucked/Pluck/BowedPsaltery_F#4_Main_Pluck_rr1.wav', '747b40dbd3a5ef04ea9d629e32564bdb84d15d86cc0d9b786e61fe48e76850d3'],
  ['vcsl-harpsichord', '羽管键琴', '键盘', 'F♯4', 'Chordophones/Zithers/Harpsichord, English/Sustains/Normal/ZuckermannKitHarpsi_Normal_Sus_F#3_rr1.wav', '6661561eeb3e603818707ed622e1a7aacb4c4a049264b42270fab70ad1221e31'],
  ['vcsl-clavisynth', '合成键琴', '电声', 'C5', 'Electrophones/TX81Z/Clavisynth/Clavisynth_C3_vl1.wav', '43238a279b01e6a891a62256a300dfcc83020eb7ecef975268a8ee8d3e382534'],
  ['vcsl-fm-piano', 'FM电钢琴', '电声', 'C3', 'Electrophones/TX81Z/FM Piano/FMPiano_C3_vl1.wav', '9150e50ad0796c00e79038f4dd7ec8a4d01040e8572144f32e498f81cf429d08'],
  ['vcsl-kalimba', '卡林巴', '簧片', 'F♯4', 'Idiophones/Plucked Idiophones/Kalimba, Kenya/Mbira6_Normal_MainSpirit_F#3_k5_vl3_rr2.wav', 'b1f9bbb8a3860306aab71c9fcbeff5ed9cf17a123eef0381380fb20f0e3daa95'],
  ['vcsl-mbira', '姆比拉', '簧片', 'F♯3', 'Idiophones/Plucked Idiophones/Mbira dzaVadzimu Nyamaropa, Zimbabwe, Low B/MBira4_pluck_Main_F#2_8_50_100_rr2.wav', '2b104129747b71e88045f35bb8bb145866a955791ef9da2549c47e8a84ecb2ed'],
  ['vcsl-hand-chimes', '手摇音管', '键盘打击', 'F♯5', 'Idiophones/Struck Idiophones/Hand Chimes/sus_F#4_r01_main.wav', '858c506fc9c6c35bcb9e0c08850892cab77c1496a83ccff493377df6e6fb1bd4'],
  ['vcsl-vibraphone', '颤音琴', '键盘打击', 'C4', 'Idiophones/Struck Idiophones/Vibraphone/Hard Mallets/Vibes_hard_C3_v2_rr1_Main.wav', '26082761ea9b12fbe06d38bd4ea2826143958c29786948e50649e0478041b0fc'],
  ['vcsl-guiro', '刮葫芦', '打击', '非定音', 'Idiophones/Struck Idiophones/Guiro/Guiro_Fast_rr1_Mid.wav', 'fb601ba7bf1decb62c6cbe38f4f74807e4067dcdcc967e028bd0ec75053c2c28'],
  ['vcsl-hi-hat', '踩镲', '打击', '非定音', 'Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_Close_rr1_Mid.wav', '4e4dbb4ddbeea653f95c2c229685fd5966ed9492fb8489d89d19dbd864f1a6b4'],
  ['vcsl-ratchet', '棘轮', '打击', '非定音', 'Idiophones/Struck Idiophones/Ratchet/Ratchet1_Crank_rr1_Mid.wav', '40108f3c5e704635d7af039f3202463415228103c260f642e8f231b100b06bec'],
  ['vcsl-shaker', '沙锤', '打击', '非定音', 'Idiophones/Struck Idiophones/Shaker, Large/LShaker_Hit_rr1_Mid.wav', '0d3d62742a6c01ec8b8812faee945eaa2e75bfe02f83df3cc622ba7f00213ddf'],
  ['vcsl-sleigh', '雪橇铃', '打击', '非定音', 'Idiophones/Struck Idiophones/Sleigh Bells/Sleighbells_Hit_rr1_Mid.wav', 'cc424c298ac98a783ebf37ce6f2152a19b227ff89c5c20bc2462ddc8261fefc5'],
  ['vcsl-tambourine', '铃鼓', '打击', '非定音', 'Idiophones/Struck Idiophones/Tambourine 1/Tamb1_Hit_v1_rr1_Mid.wav', '6fd5af9ec2d94c3b66fa871aecbc2e2844eea155a668fd0f15f07d59ae67dd40'],
  ['vcsl-woodblock', '木块', '打击', '非定音', 'Idiophones/Struck Idiophones/Woodblock/wood_click2_mp.wav', 'cfb04b07ceb70b6056ab1849cbbba53f658b4453982a6f44b4a05e19676361dd'],
  ['vcsl-bongo', '邦戈鼓', '打击', '非定音', 'Membranophones/Struck Membranophones/Bongos/BongoH_Hit1_v1_rr1_Mid.wav', '7ebcd2149e8a75189446afba67c96b58f42757bf7aa355364f2e11cee705f33f'],
  ['vcsl-conga', '康加鼓', '打击', '非定音', 'Membranophones/Struck Membranophones/Conga/Conga_HitN_v1_rr1_Sum.wav', '74bb1f4feb3ae739e229f47f54b66def0cd12adc0033e998091e6456a15eadd0'],
  ['vcsl-darbuka', '达布卡鼓', '打击', '非定音', 'Membranophones/Struck Membranophones/Darbuka/Darbuka_1_hit_vl1_rr1.wav', '8cebede6dbb3927a740e14e4a1eb76f6731892acc51dcda56308736372abb3fe'],
  ['vcsl-snare', '小军鼓', '打击', '非定音', 'Membranophones/Struck Membranophones/Snare Drum, Modern 3/Snare4_HitSN_v2_rr1_Mid.wav', 'ef3d567a517ce2ccca8a933eac0cba1aca6bfc1129f17773d13da5fce769eff2'],
  ['vcsl-tom', '通鼓', '打击', '非定音', 'Membranophones/Struck Membranophones/Tom 2/Mallet/TomL_HitM_v2_rr1_Mid.wav', '3da7679d836e8f019815dd3a290e3f7153cab4d0f8880dca0bc6679aa257592c'],
].map(([key, title, category, pitch, path, sha256]) => {
  const {provider, homepage, base} = key.startsWith('vsco-') ? libraries.vsco : libraries.vcsl;
  return {
    key, title, category, pitch, sha256, provider, homepage,
    file: key + '.wav',
    source: base + path.split('/').map(encodeURIComponent).join('/'),
    license: `Versilian Studios / ${provider} · CC0 1.0 · https://creativecommons.org/publicdomain/zero/1.0/`,
  };
});

export const publicSounds = [...legacy, ...recordings];

// Run on the decoded mono mix only. Keep the original WAV and its hash intact.
export function normalizePublicSound(key: string, data: Float32Array) {
  if (!key?.startsWith('vsco-') && !key?.startsWith('vcsl-')) return;
  let peak = 0;
  for (const x of data) peak = Math.max(peak, Math.abs(x));
  if (!Number.isFinite(peak) || !peak) throw Error('公共音色采样无效或静音');
  const gain = 0.7 / peak;
  for (let i = 0; i < data.length; i++) data[i] *= gain;
}
