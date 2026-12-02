import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { BP_SRC_DIR, RP_SRC_DIR } from "./paths.mjs";

const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function writePng(filePath, width, height, rgbaPixels) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgbaPixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  const png = Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, png);
}

function createCanvas(width, height, bg = [0, 0, 0, 0]) {
  const buf = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    buf[i * 4] = bg[0];
    buf[i * 4 + 1] = bg[1];
    buf[i * 4 + 2] = bg[2];
    buf[i * 4 + 3] = bg[3];
  }

  return {
    width,
    height,
    buf,
    set(x, y, rgba) {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      if (ix < 0 || iy < 0 || ix >= width || iy >= height) return;
      const off = (iy * width + ix) * 4;
      buf[off] = rgba[0];
      buf[off + 1] = rgba[1];
      buf[off + 2] = rgba[2];
      buf[off + 3] = rgba[3];
    },
    blend(x, y, rgba) {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      if (ix < 0 || iy < 0 || ix >= width || iy >= height) return;
      const off = (iy * width + ix) * 4;
      const sa = rgba[3] / 255;
      const da = buf[off + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) return;
      buf[off] = Math.round((rgba[0] * sa + buf[off] * da * (1 - sa)) / outA);
      buf[off + 1] = Math.round((rgba[1] * sa + buf[off + 1] * da * (1 - sa)) / outA);
      buf[off + 2] = Math.round((rgba[2] * sa + buf[off + 2] * da * (1 - sa)) / outA);
      buf[off + 3] = Math.round(outA * 255);
    },
    rect(x, y, w, h, rgba) {
      for (let yy = y; yy < y + h; yy++) {
        for (let xx = x; xx < x + w; xx++) {
          this.set(xx, yy, rgba);
        }
      }
    },
    line(x0, y0, x1, y1, rgba, thickness = 1) {
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1) * 2;
      const r = (thickness - 1) * 0.5;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const cx = x0 + (x1 - x0) * t;
        const cy = y0 + (y1 - y0) * t;
        if (r <= 0.1) {
          this.blend(Math.round(cx), Math.round(cy), rgba);
        } else {
          for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) {
            for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
              if (dx * dx + dy * dy <= (r + 0.35) * (r + 0.35)) {
                this.blend(Math.round(cx) + dx, Math.round(cy) + dy, rgba);
              }
            }
          }
        }
      }
    },
    polygon(cx, cy, radius, sides, rotRad, rgba, thickness = 1) {
      const pts = [];
      for (let i = 0; i < sides; i++) {
        const a = rotRad + (i * Math.PI * 2) / sides;
        pts.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
      }
      for (let i = 0; i < sides; i++) {
        const [x0, y0] = pts[i];
        const [x1, y1] = pts[(i + 1) % sides];
        this.line(x0, y0, x1, y1, rgba, thickness);
      }
    },
    drawPattern(rows, palette) {
      for (let y = 0; y < rows.length; y++) {
        const row = rows[y];
        for (let x = 0; x < row.length; x++) {
          const ch = row[x];
          if (palette[ch]) this.set(x, y, palette[ch]);
        }
      }
    },
  };
}

// アニメ『ワールドトリガー』準拠：トリオン・エメラルドシアン × ダークスレート配色
const C = {
  trionCore: [220, 255, 248, 255],
  trionBright: [110, 255, 230, 255],
  trion: [24, 238, 208, 255],
  trionCyan: [0, 216, 255, 255],
  trionDeep: [0, 132, 152, 255],
  trionAlpha: [24, 238, 208, 135],
  cyanBright: [165, 252, 255, 255],
  cyanDark: [10, 96, 126, 255],
  green: [46, 238, 155, 255],
  greenBright: [175, 255, 215, 255],
  greenDark: [16, 118, 82, 255],
  amber: [255, 202, 58, 255],
  amberBright: [255, 238, 150, 255],
  red: [255, 72, 88, 255],
  white: [244, 250, 255, 255],
  silver: [188, 205, 220, 255],
  steel: [102, 120, 138, 255],
  slate: [28, 36, 46, 255],
  dark: [18, 24, 32, 255],
  darker: [10, 14, 20, 255],
  hudBg: [12, 18, 26, 216],
  hudScan: [18, 30, 42, 224],
  cloak: [46, 54, 64, 255],
  cloakShade: [28, 34, 42, 255],
  cloakHi: [72, 84, 98, 255],
};

function generateItemIcons() {
  const itemsDir = path.join(RP_SRC_DIR, "textures", "items");

  const icons = {
    // ボーダーブリーフィング端末（ダークスレート筐体 + 六角形トリオンホログラム画面）
    wt_terminal: {
      palette: {
        d: C.darker,
        s: C.slate,
        t: C.trion,
        b: C.trionBright,
        w: C.trionCore,
        k: C.dark,
      },
      rows: [
        "................",
        "...dddddddddd...",
        "..dssssssssssd..",
        "..dsttttttttsd..",
        "..dstkbbbbktsd..",
        "..dstkbwwbktsd..",
        "..dstkbwwbktsd..",
        "..dstkbbbbktsd..",
        "..dsttttttttsd..",
        "..dskkkkkkkksd..",
        "..dskttkkbtksd..",
        "..dskkkkkkkksd..",
        "..dssssssssssd..",
        "...dddddddddd...",
        "................",
        "................",
      ],
    },
    // 弧月（白銀刀身 + トリオン・エメラルドシアン刃紋）
    wt_kogetsu: {
      palette: {
        w: C.white,
        s: C.silver,
        t: C.trion,
        b: C.trionBright,
        d: C.darker,
        a: C.amber,
      },
      rows: [
        "..............bw",
        ".............btw",
        "............btws",
        "...........btws.",
        "..........btws..",
        ".........btws...",
        "........btws....",
        ".......btws.....",
        "......btws......",
        ".....btws.......",
        "....aaas........",
        "...daa..........",
        "..ddda..........",
        ".ddd............",
        ".dd.............",
        "................",
      ],
    },
    // スコーピオン（湾曲・可変型エメラルドシアン透明ブレード）
    wt_scorpion: {
      palette: {
        w: C.trionCore,
        b: C.trionBright,
        t: C.trion,
        d: C.trionDeep,
        g: C.greenBright,
      },
      rows: [
        "................",
        "...........bbbw.",
        ".........bbtwww.",
        "........btggwb..",
        ".......btgwb....",
        "......btgwb.....",
        ".....btgwb......",
        "....dtgwb.......",
        "...dtgwb........",
        "..dtgwb.........",
        "..dtgb..........",
        ".ddtd...........",
        ".ddd............",
        ".dd.............",
        "................",
        "................",
      ],
    },
    // レイガスト（攻防一体型・重厚ブルーシアン広刃＋スラスターガード）
    wt_raygust: {
      palette: {
        w: C.trionCore,
        b: C.cyanBright,
        c: C.trionCyan,
        t: C.trionDeep,
        s: C.silver,
        d: C.darker,
      },
      rows: [
        ".............bbw",
        "............bccw",
        "...........bcctb",
        "..........bcctb.",
        ".........bcctb..",
        "........bcctb...",
        ".......bcctb....",
        "......bcctb.....",
        ".....bcctb......",
        "....ssstb.......",
        "...dssss........",
        "..ddds..........",
        ".ddd............",
        ".dd.............",
        "................",
        "................",
      ],
    },
    // シールド（正六角形ハニカム・エメラルドシアン障壁）
    wt_shield: {
      palette: {
        w: C.trionCore,
        b: C.trionBright,
        t: C.trion,
        d: C.trionDeep,
        g: C.trionAlpha,
      },
      rows: [
        "................",
        ".....bbbbbb.....",
        "...bbttttttbb...",
        "..btggggggggtb..",
        ".btggbbbbbbggtb.",
        ".btggbggggbggtb.",
        ".btggbgwwgbggtb.",
        ".btggbgwwgbggtb.",
        ".btggbggggbggtb.",
        ".btggbbbbbbggtb.",
        "..btggggggggtb..",
        "...bbttttttbb...",
        "....ddbbbbdd....",
        ".....dddddd.....",
        "................",
        "................",
      ],
    },
    // エスクード（地形隆起型トリオン隔壁・堅牢スレート×シアンライン）
    wt_escudo: {
      palette: {
        w: C.trionCore,
        b: C.trionBright,
        t: C.trion,
        s: C.slate,
        d: C.darker,
      },
      rows: [
        "................",
        "...bbbbbbbbbb...",
        "..bssssssssssb..",
        "..bswwwwwwwwsb..",
        "..bssttttttsbb..",
        "..bssssssssssb..",
        "..bssbbbbbbssb..",
        "..bssssssssssb..",
        "..bssttttttsbb..",
        "..bssssssssssb..",
        "..bssssssssssb..",
        "..dddddddddddd..",
        ".dddddddddddddd.",
        "................",
        "................",
        "................",
      ],
    },
    // アステロイド（原作準拠：9分割トリオンキューブ・エメラルドシアン発光体）
    wt_asteroid: {
      palette: {
        w: C.trionCore,
        b: C.trionBright,
        t: C.trion,
        d: C.trionDeep,
      },
      rows: [
        "................",
        "................",
        "..bbbbbbbbbbbb..",
        "..bwwdbwwdbwwb..",
        "..bwttbwttbwtd..",
        "..bddddddddddd..",
        "..bwwdbwwdbwwb..",
        "..bwttbwttbwtd..",
        "..bddddddddddd..",
        "..bwwdbwwdbwwb..",
        "..bwttbwttbwtd..",
        "..bbbbbbbbbbbb..",
        "...dddddddddd...",
        "................",
        "................",
        "................",
      ],
    },
    // ハウンド（誘導分散トリオンキューブ群・シアン発光）
    wt_hound: {
      palette: {
        w: C.trionCore,
        b: C.cyanBright,
        c: C.trionCyan,
        t: C.trion,
        d: C.trionDeep,
      },
      rows: [
        "................",
        "......bbbb......",
        "......bwwb......",
        "......bccd......",
        ".bbbb.dddd.bbbb.",
        ".bwwb......bwwb.",
        ".bccd..bb..bccd.",
        ".dddd.bwwb.dddd.",
        "......bttb......",
        "..bbbb.dd.bbbb..",
        "..bwwb....bwwb..",
        "..bccd....bccd..",
        "..dddd....dddd..",
        "................",
        "................",
        "................",
      ],
    },
    // バイパー（可変軌道トリオンキューブ＋ベジェ軌跡ライン）
    wt_viper: {
      palette: {
        w: C.trionCore,
        b: C.greenBright,
        g: C.trion,
        d: C.greenDark,
      },
      rows: [
        "................",
        "..........bbbb..",
        "..........bwwb..",
        "........bbbggb..",
        ".....bbbg.bbbb..",
        "...bbggb........",
        "..bggb..........",
        "..bggbb.........",
        "...bbggbb.......",
        ".....bbggb......",
        "......bggb......",
        "....bbbggb......",
        "...bwwb.........",
        "...bbbb.........",
        "................",
        "................",
      ],
    },
    // メテオラ（炸裂トリオンキューブ・アンバーレッド高エネルギーコア）
    wt_meteora: {
      palette: {
        w: C.trionCore,
        a: C.amberBright,
        o: C.amber,
        r: C.red,
        t: C.trionBright,
        d: C.darker,
      },
      rows: [
        "................",
        ".......aa.......",
        ".....aaooaa.....",
        "....aorrrroa....",
        "...aorwwwwroa...",
        "..aorwttttwroa..",
        "..aorwtwtwwroa..",
        "..aorwttttwroa..",
        "...aorwwwwroa...",
        "....aorrrroa....",
        ".....aaooaa.....",
        "...dd..aa..dd...",
        "..d..d....d..d..",
        "................",
        "................",
        "................",
      ],
    },
    // グラスホッパー（立体二重フレームのエメラルド反発パッド）
    wt_grasshopper: {
      palette: {
        w: C.trionCore,
        b: C.greenBright,
        g: C.trion,
        d: C.greenDark,
      },
      rows: [
        "................",
        ".......ww.......",
        "......bwwb......",
        ".....bgwwgb.....",
        "....bgg..ggb....",
        ".......ww.......",
        "......bwwb......",
        "...bbbbbbbbbb...",
        "..bggggggggggb..",
        ".bgbbbbbbbbbbgb.",
        ".bgbwwwwwwwwbgb.",
        "..bggggggggggb..",
        "...dddddddddd...",
        "................",
        "................",
        "................",
      ],
    },
    // バッグワーム（ダークステルス迷彩マント＋襟元トリオンライン）
    wt_bagworm: {
      palette: {
        h: C.cloakHi,
        m: C.cloak,
        s: C.cloakShade,
        d: C.darker,
        t: C.trion,
      },
      rows: [
        "................",
        ".....hhhhhh.....",
        "....hmmmmmmh....",
        "...hmdddddmmh...",
        "...hmdtttdmmh...",
        "...hmdddddmmh...",
        "..hhmmmmmmmmhh..",
        "..hmmmmmmmmmmh..",
        ".hmmmsmmmmmsmmh.",
        ".hmmmsmmmmmsmmh.",
        ".hmmsmmmmmmmsmh.",
        ".hmmsmmmmmmmsmh.",
        ".hsssmmmmmmmssh.",
        "..sssmmmmmmmss..",
        "...ddssssssdd...",
        "................",
      ],
    },
    // カメレオン（光学迷彩プリズム・半透明シアン格子）
    wt_chameleon: {
      palette: {
        w: C.trionCore,
        c: C.trionCyan,
        b: C.cyanBright,
        d: C.trionDeep,
        s: C.silver,
      },
      rows: [
        "................",
        "....bbbbbbbb....",
        "...bc......cb...",
        "..bc..wwww..cb..",
        "..b..wc..cw..b..",
        ".bc.wc.ss.cw.cb.",
        ".b..w.swws.w..b.",
        ".b..w.swws.w..b.",
        ".bc.wc.ss.cw.cb.",
        "..b..wc..cw..b..",
        "..dc..wwww..cd..",
        "...dc......cd...",
        "....dddddddd....",
        "................",
        "................",
        "................",
      ],
    },
    // スタアメーカー（マーキング弾オプション・閃光十字星アイコン）
    wt_starmaker: {
      palette: {
        w: C.trionCore,
        y: C.amberBright,
        g: C.gold,
        m: [224, 102, 255, 255],
        d: C.slate,
      },
      rows: [
        "................",
        ".......yy.......",
        ".......ww.......",
        "....m..yw..m....",
        ".....m.yy.m.....",
        "..g...ywwy...g..",
        "...g.ywwwwy.g...",
        ".yywwwwwwwwwwyy.",
        ".yywwwwwwwwwwyy.",
        "...g.ywwwwy.g...",
        "..g...ywwy...g..",
        ".....m.yy.m.....",
        "....m..yw..m....",
        ".......ww.......",
        ".......yy.......",
        "................",
      ],
    },
    // スパイダー（ワイヤー陣地オプショントリガー・多重トリオン糸アイコン）
    wt_spider: {
      palette: {
        w: C.trionCore,
        t: C.trionBright,
        c: C.trionCyan,
        s: C.silver,
        d: C.slate,
      },
      rows: [
        "................",
        ".d............d.",
        "..t..........t..",
        "...t...ww...t...",
        "....c.t..t.c....",
        ".....twwwwt.....",
        "..ss.w.cc.w.ss..",
        "...twwcwwcwwt...",
        "...twwcwwcwwt...",
        "..ss.w.cc.w.ss..",
        ".....twwwwt.....",
        "....c.t..t.c....",
        "...t...ww...t...",
        "..t..........t..",
        ".d............d.",
        "................",
      ],
    },
    // レッドバレット / 鉛弾（シールド貫通・深紅黒鉛キューブ弾アイコン）
    wt_lead_bullet: {
      palette: {
        r: [239, 68, 68, 255],
        d: [64, 24, 34, 255],
        k: [24, 24, 30, 255],
        w: C.trionCore,
        s: C.silver,
      },
      rows: [
        "................",
        "......rrrr......",
        "....rrddddrr....",
        "...rdkkkkkkdr...",
        "..rdkksssskkdr..",
        "..rdksswwsskdr..",
        ".rdksswwwwsskdr.",
        ".rdksswwwwsskdr.",
        "..rdksswwsskdr..",
        "..rdkksssskkdr..",
        "...rdkkkkkkdr...",
        "....rrddddrr....",
        "......rrrr......",
        "................",
        "................",
        "................",
      ],
    },
    // ダミービーコン（偽装レーダー囮・発光トリオン発信機アイコン）
    wt_dummy_beacon: {
      palette: {
        w: C.trionCore,
        y: C.amberBright,
        c: C.trionCyan,
        t: C.trionBright,
        d: C.slate,
      },
      rows: [
        "................",
        "......yyyy......",
        "....yy....yy....",
        "...y..cccc..y...",
        "..y..cwwwwc..y..",
        "....cwwttwwc....",
        "...d.ctwwtc.d...",
        "...dd.wwww.dd...",
        "...dd.cttc.dd...",
        "....dddddddd....",
        ".....dddddd.....",
        "....dddddddd....",
        "...dddddddddd...",
        "................",
        "................",
        "................",
      ],
    },
    // ライトニング（軽量高速狙撃銃＋シアン高輝度バレル）
    wt_lightning: {
      palette: {
        w: C.trionCore,
        s: C.silver,
        t: C.trionBright,
        c: C.trion,
        d: C.slate,
      },
      rows: [
        "................",
        "................",
        "................",
        ".......sssss....",
        "......stwwts....",
        "..dddddddddddtw.",
        "..ddcccccccccss.",
        ".ddd..dd........",
        ".dd.............",
        "................",
        "................",
        "................",
        "................",
        "................",
        "................",
        "................",
      ],
    },
    // イーグレット（スリム精密狙撃銃＋シアン光学センサー）
    wt_egret: {
      palette: {
        s: C.silver,
        t: C.steel,
        d: C.slate,
        c: C.trion,
        b: C.trionCore,
      },
      rows: [
        "................",
        "................",
        "................",
        ".......tttttt...",
        "......tcbbct....",
        "...sssssssssssbc",
        "..ddttttttttttss",
        ".dddtttdd.......",
        ".dd...dd........",
        ".d..............",
        "................",
        "................",
        "................",
        "................",
        "................",
        "................",
      ],
    },
    // アイビス（重狙撃砲＋高出力トリオンバレル）
    wt_ibis: {
      palette: {
        t: C.steel,
        d: C.slate,
        k: C.darker,
        c: C.trion,
        b: C.trionBright,
        a: C.amber,
      },
      rows: [
        "................",
        "................",
        "......tttttt....",
        ".....tccbbcct...",
        "..ddddddddddddba",
        ".kttttttttttttcb",
        ".kddttttttttttda",
        ".kkkddtttdd.....",
        ".kk...dddd......",
        ".k..............",
        "................",
        "................",
        "................",
        "................",
        "................",
        "................",
      ],
    },
  };

  for (const [name, def] of Object.entries(icons)) {
    const canvas = createCanvas(16, 16);
    canvas.drawPattern(def.rows, def.palette);
    writePng(path.join(itemsDir, `${name}.png`), 16, 16, canvas.buf);
  }
}

function generateEntityTextures() {
  const entityDir = path.join(RP_SRC_DIR, "textures", "entity");

  // 1. 本格ハニカム（正六角形タイル）半透明エメラルドシアンのトリオンシールド (64x64)
  {
    const canvas = createCanvas(64, 64, [12, 228, 204, 72]);
    // ハニカム格子を描画
    const hexR = 8;
    const dx = hexR * 1.5;
    const dy = hexR * Math.sqrt(3);
    for (let row = -1; row <= 6; row++) {
      for (let col = -1; col <= 6; col++) {
        const cx = col * dx;
        const cy = row * dy + (col % 2 === 0 ? 0 : dy * 0.5);
        canvas.polygon(cx, cy, hexR, 6, 0, [145, 255, 240, 155], 1);
      }
    }
    // 外枠の高輝度トリオンベゼル
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const edgeDist = Math.min(x, y, 63 - x, 63 - y);
        if (edgeDist <= 1) {
          canvas.set(x, y, [225, 255, 250, 240]);
        } else if (edgeDist === 2) {
          canvas.set(x, y, [40, 245, 220, 200]);
        }
      }
    }
    writePng(path.join(entityDir, "wt_shield_fx.png"), 64, 64, canvas.buf);
  }

  // 2. バッグワーム マント＆フード (64x64)
  {
    const canvas = createCanvas(64, 64, C.cloak);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if ((x + y) % 6 === 0) canvas.set(x, y, C.cloakShade);
        if (y % 16 === 0 || y % 16 === 15) canvas.set(x, y, C.darker);
        if (y === 24 || y === 25) canvas.set(x, y, C.trionDeep);
      }
    }
    writePng(path.join(entityDir, "wt_bagworm_cape.png"), 64, 64, canvas.buf);
  }

  // 3. 弧月 3D刀身 (32x32)
  {
    const canvas = createCanvas(32, 32, C.silver);
    canvas.rect(0, 0, 32, 8, C.white);
    canvas.rect(0, 8, 32, 4, C.trionBright);
    canvas.rect(0, 12, 32, 8, C.silver);
    canvas.rect(0, 20, 32, 4, C.amber);
    canvas.rect(0, 24, 32, 8, C.darker);
    writePng(path.join(entityDir, "wt_kogetsu_3d.png"), 32, 32, canvas.buf);
  }

  // 3b. スコーピオン 3D変形ブレード (32x32)
  {
    const canvas = createCanvas(32, 32, C.trion);
    canvas.rect(0, 0, 32, 6, C.trionCore);
    canvas.rect(0, 6, 32, 8, C.trionBright);
    canvas.rect(0, 14, 32, 8, C.trion);
    canvas.rect(0, 22, 32, 10, C.trionDeep);
    writePng(path.join(entityDir, "wt_scorpion_3d.png"), 32, 32, canvas.buf);
  }

  // 3c. レイガスト 3D重厚ブレード (32x32)
  {
    const canvas = createCanvas(32, 32, C.trionCyan);
    canvas.rect(0, 0, 32, 8, C.cyanBright);
    canvas.rect(0, 8, 32, 8, C.trionCyan);
    canvas.rect(0, 16, 32, 6, C.silver);
    canvas.rect(0, 22, 32, 10, C.darker);
    writePng(path.join(entityDir, "wt_raygust_3d.png"), 32, 32, canvas.buf);
  }

  // 4. イーグレット 3Dライフル (32x32)
  {
    const canvas = createCanvas(32, 32, C.steel);
    canvas.rect(0, 0, 32, 10, C.silver);
    canvas.rect(0, 10, 32, 4, C.trion);
    canvas.rect(0, 14, 32, 10, C.slate);
    canvas.rect(0, 24, 32, 8, C.darker);
    writePng(path.join(entityDir, "wt_egret_3d.png"), 32, 32, canvas.buf);
  }

  // 4b. ライトニング 3D軽量高速ライフル (32x32)
  {
    const canvas = createCanvas(32, 32, C.silver);
    canvas.rect(0, 0, 32, 8, C.trionCore);
    canvas.rect(0, 8, 32, 6, C.trionBright);
    canvas.rect(0, 14, 32, 10, C.steel);
    canvas.rect(0, 24, 32, 8, C.slate);
    writePng(path.join(entityDir, "wt_lightning_3d.png"), 32, 32, canvas.buf);
  }

  // 5. アイビス 3D重狙撃砲 (32x32)
  {
    const canvas = createCanvas(32, 32, C.slate);
    canvas.rect(0, 0, 32, 8, C.steel);
    canvas.rect(0, 8, 32, 4, C.trionBright);
    canvas.rect(0, 12, 32, 12, C.dark);
    canvas.rect(0, 24, 32, 8, C.darker);
    writePng(path.join(entityDir, "wt_ibis_3d.png"), 32, 32, canvas.buf);
  }

  // 6. モールモッド (wt:marmod) — 黒鉄甲殻・白骨フェイス・赤色単眼センサー・白銀ブレード (64x64)
  {
    const carapace = [34, 40, 48, 255];
    const carapaceShade = [22, 26, 33, 255];
    const carapaceHi = [58, 68, 82, 255];
    const boneWhite = [232, 236, 242, 255];
    const bladeEdge = [250, 253, 255, 255];
    const bladeSpine = [142, 158, 176, 255];
    const eyeCore = [255, 195, 185, 255];

    const c = createCanvas(64, 64, carapace);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if ((x + y) % 8 === 0) c.set(x, y, carapaceShade);
        if (y % 8 === 0) c.set(x, y, carapaceHi);
      }
    }

    // 頭部白骨装甲プレート (uv [0,0], size [8,6,5] -> 正面 [5,5,8,6])
    c.rect(0, 0, 26, 12, boneWhite);
    c.rect(5, 6, 8, 4, C.darker);
    c.rect(6, 7, 6, 2, C.red);
    c.rect(8, 7, 2, 2, eyeCore);

    // 鎌状フォアブレード (uv [32,0], size [1,6,11])
    c.rect(32, 0, 22, 18, bladeSpine);
    c.rect(33, 2, 20, 13, boneWhite);
    c.rect(33, 13, 20, 3, bladeEdge);

    // 6本脚フレーム (uv [54,0], size [2,9,2])
    c.rect(54, 0, 10, 12, C.darker);
    c.rect(54, 9, 10, 3, carapaceHi);

    // 胴体背甲の赤色トリオン神経ライン
    c.rect(16, 16, 10, 14, carapaceHi);
    c.rect(20, 16, 2, 14, C.red);

    writePng(path.join(entityDir, "wt_marmod.png"), 64, 64, c.buf);
  }

  // 6c. ドグ (wt:dog) — 群れ突撃型四脚トリオン兵・ブロンズスチール装甲・赤色単眼バイザー (64x64)
  {
    const bronzeDark = [46, 51, 61, 255];
    const bronzeHi = [84, 92, 108, 255];
    const roseRed = [244, 63, 94, 255];
    const glow = [255, 198, 210, 255];

    const c = createCanvas(64, 64, bronzeDark);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if ((x + y) % 8 === 0) c.set(x, y, bronzeHi);
      }
    }
    // 頭部 (uv [0,0], size [6,6,6] -> 正面 [6,6,6,6])
    c.rect(0, 0, 24, 14, bronzeHi);
    c.rect(7, 8, 4, 2, roseRed);
    c.rect(8, 8, 2, 1, glow);
    // 胴体 (uv [0,14])
    c.rect(0, 14, 42, 22, bronzeDark);
    c.rect(14, 28, 6, 8, roseRed);
    // 尾・脚 (uv [28,0], [44,0])
    c.rect(28, 0, 16, 12, bronzeHi);
    c.rect(44, 0, 14, 14, bronzeDark);

    writePng(path.join(entityDir, "wt_dog.png"), 64, 64, c.buf);
  }

  // 6b. アイドラ (wt:idra) — スレートホワイト人型兵・赤色バイザー・左腕トリオンバックラー (64x64)
  {
    const slateArmor = [76, 86, 98, 255];
    const slateDark = [44, 50, 60, 255];
    const whiteTrim = [218, 224, 232, 255];
    const orangeAccent = [249, 115, 22, 255];
    const visorRed = [255, 68, 68, 255];

    const c = createCanvas(64, 64, slateArmor);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if (x % 8 === 0 || y % 8 === 0) c.set(x, y, slateDark);
      }
    }
    // 頭部 (uv [0,0], size [7,7,7] -> 正面 [7,7,7,7])
    c.rect(0, 0, 28, 16, whiteTrim);
    c.rect(8, 9, 5, 3, slateDark);
    c.rect(9, 10, 3, 1, visorRed);
    // 胴体 (uv [0,16], size [9,11,6] -> 正面 [6,22,9,11])
    c.rect(0, 16, 30, 18, slateArmor);
    c.rect(8, 24, 5, 5, orangeAccent);
    // 左腕バックラー盾 (uv [36,36])
    c.rect(36, 36, 26, 22, slateDark);
    c.rect(40, 40, 14, 14, whiteTrim);
    c.rect(44, 44, 6, 6, orangeAccent);
    // 脚部 (uv [0,38])
    c.rect(0, 38, 22, 20, slateDark);

    writePng(path.join(entityDir, "wt_idra.png"), 64, 64, c.buf);
  }

  // 7. バムスター (wt:bamster) — 重装甲四脚獣・骨板シールド・背部赤熱砲口 (128x128)
  {
    const shell = [56, 64, 58, 255];
    const shellDark = [36, 42, 38, 255];
    const shellHi = [78, 88, 78, 255];
    const bonePlate = [218, 215, 198, 255];
    const boneShade = [176, 172, 154, 255];
    const cannonOrange = [255, 92, 34, 255];
    const cannonCore = [255, 232, 140, 255];

    const c = createCanvas(128, 128, shell);
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        if (x % 16 === 0 || y % 16 === 0) c.set(x, y, shellDark);
        else if ((x + y) % 11 === 0) c.set(x, y, shellHi);
      }
    }

    // 背部ドーム装甲＋骨板ストライプ (uv [0,48], size [24,10,26])
    c.rect(26, 48, 24, 26, shellHi);
    c.rect(34, 48, 8, 26, bonePlate);

    // 背部砲塔＆正面砲口 (uv [0,86], size [12,7,14] -> 正面 [14,100,12,7])
    c.rect(0, 86, 54, 22, shellDark);
    c.rect(14, 100, 12, 7, C.darker);
    c.rect(16, 101, 8, 5, C.red);
    c.rect(17, 101, 6, 5, cannonOrange);
    c.rect(18, 102, 4, 3, cannonCore);

    // 正面重骨シールド頭部 (uv [56,86], size [20,12,6] -> 正面 [62,92,20,12])
    c.rect(56, 86, 54, 20, bonePlate);
    c.rect(56, 102, 54, 4, boneShade);
    c.rect(65, 95, 14, 4, C.darker);
    c.rect(67, 96, 10, 2, C.red);
    c.rect(70, 96, 4, 2, cannonCore);
    // 牙状スリット
    for (let tx = 64; tx < 80; tx += 3) {
      c.rect(tx, 101, 2, 3, C.darker);
    }

    // 重装甲4脚ピラー (uv [92,52], size [8,15,8])
    c.rect(92, 52, 34, 24, shellDark);
    c.rect(92, 60, 34, 4, boneShade);
    c.rect(92, 72, 34, 4, C.darker);

    writePng(path.join(entityDir, "wt_bamster.png"), 128, 128, c.buf);
  }

  // 8. ラービット (wt:rabit) — 白銀×紫黒エリート人型装甲・兎耳アンテナ・胸部捕獲チャンバー (64x64)
  {
    const pearl = [226, 232, 242, 255];
    const pearlShade = [186, 194, 212, 255];
    const violetDark = [42, 32, 58, 255];
    const violetMid = [92, 64, 118, 255];
    const coreCrimson = [245, 58, 120, 255];
    const coreBright = [255, 212, 238, 255];

    const c = createCanvas(64, 64, pearl);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if (x % 12 === 0 || y % 12 === 0) c.set(x, y, pearlShade);
      }
    }

    // 頭部＆赤紫バイザー (uv [0,0], size [8,8,8] -> 正面 [8,8,8,8])
    c.rect(0, 0, 32, 16, pearl);
    c.rect(9, 10, 6, 4, violetDark);
    c.rect(9, 11, 2, 2, coreCrimson);
    c.rect(13, 11, 2, 2, coreCrimson);

    // 兎耳ブレードアンテナ (uv [34,0], size [2,10,3])
    c.rect(34, 0, 12, 14, pearl);
    c.rect(37, 3, 2, 9, violetMid);

    // 胸部重装甲＆トリオン捕獲コア (uv [0,14], size [14,12,9] -> 正面 [9,23,14,12])
    c.rect(9, 23, 14, 12, pearl);
    c.rect(11, 25, 10, 8, violetDark);
    c.rect(13, 26, 6, 6, violetMid);
    c.rect(14, 27, 4, 4, coreCrimson);
    c.rect(15, 28, 2, 2, coreBright);

    // 腰部フレーム (uv [0,36], size [9,6,6])
    c.rect(0, 36, 30, 12, violetDark);

    // 剛腕ガントレット＆クロー (uv [46,14], size [4,15,5])
    c.rect(46, 14, 18, 12, pearl);
    c.rect(46, 26, 18, 8, violetDark);
    c.rect(46, 32, 18, 2, coreCrimson);

    // 肩アーマー (uv [36,49], size [5,7,7])
    c.rect(36, 49, 26, 14, pearl);
    c.rect(36, 60, 26, 3, violetMid);

    // 脚部グリーブ (uv [0,48], size [5,18,5])
    c.rect(0, 48, 22, 9, pearlShade);
    c.rect(0, 57, 22, 7, violetDark);

    writePng(path.join(entityDir, "wt_rabit.png"), 64, 64, c.buf);
  }

  // 8b. イルガー (wt:ilgar) — 紺鉄爆撃艇・赤色トリオン爆弾倉・センサーアイ (64x64)
  {
    const hull = [42, 50, 60, 255];
    const hullDark = [26, 30, 38, 255];
    const hullHi = [72, 84, 98, 255];
    const crimson = [255, 58, 48, 255];
    const coreGlow = [255, 200, 130, 255];

    const c = createCanvas(64, 64, hull);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if (x % 8 === 0 || y % 8 === 0) c.set(x, y, hullDark);
        else if ((x + y) % 10 === 0) c.set(x, y, hullHi);
      }
    }
    // 頭部センサーアイ (uv [0,40], size [14,8,6] -> 正面 [6,46,14,8])
    c.rect(0, 40, 36, 12, hullDark);
    c.rect(9, 48, 8, 3, crimson);
    c.rect(11, 49, 4, 1, coreGlow);

    // 下部爆弾倉コア (uv [36,40], size [10,5,12])
    c.rect(36, 40, 28, 12, hullDark);
    c.rect(42, 43, 14, 7, crimson);
    c.rect(45, 45, 8, 3, coreGlow);

    // 翼・尾翼 (uv [0,50], [36,52])
    c.rect(0, 50, 35, 14, hullHi);
    c.rect(36, 52, 28, 12, hullDark);
    c.rect(4, 54, 24, 2, crimson);

    writePng(path.join(entityDir, "wt_ilgar.png"), 64, 64, c.buf);
  }

  // 8c. バンダー (wt:bander) — 重装甲蟹型砲撃トリオン兵・濃紫鉄甲殻＋連装赤熱砲身 (64x64)
  {
    const shell = [59, 49, 74, 255];
    const shellDark = [36, 28, 48, 255];
    const shellHi = [96, 82, 118, 255];
    const cannonOrange = [249, 115, 22, 255];
    const glow = [255, 224, 150, 255];

    const c = createCanvas(64, 64, shell);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if (x % 8 === 0 || y % 8 === 0) c.set(x, y, shellDark);
      }
    }
    // 頭部バイザー (uv [0,34], size [10,8,4] -> 正面 [4,38,10,8])
    c.rect(0, 34, 28, 12, shellHi);
    c.rect(5, 40, 8, 3, C.darker);
    c.rect(6, 41, 6, 1, cannonOrange);
    // 連装砲ポッド (uv [28,34], size [5,5,16])
    c.rect(28, 34, 34, 22, shellDark);
    c.rect(44, 50, 5, 5, cannonOrange);
    c.rect(45, 51, 3, 3, glow);
    // 脚部 (uv [0,48])
    c.rect(0, 48, 20, 16, shellDark);

    writePng(path.join(entityDir, "wt_bander.png"), 64, 64, c.buf);
  }

  // 8d. ラッド (wt:rad) — 小型隠密偵察トリオン兵・濃紺甲殻＋紫光センサー眼 (64x64)
  {
    const hull = [36, 42, 56, 255];
    const hullDark = [20, 24, 34, 255];
    const sensorPurple = [168, 85, 247, 255];
    const sensorGlow = [233, 213, 255, 255];

    const c = createCanvas(64, 64, hull);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if ((x + y) % 6 === 0) c.set(x, y, hullDark);
      }
    }
    // 胴体甲殻 (uv [0,0], [10,4,10])
    c.rect(0, 0, 38, 16, hull);
    c.rect(10, 4, 8, 6, hullDark);
    c.rect(12, 5, 4, 2, sensorPurple);
    // センサー眼 (uv [0,16])
    c.rect(0, 16, 12, 8, hullDark);
    c.rect(2, 18, 4, 2, sensorPurple);
    c.rect(3, 18, 2, 1, sensorGlow);
    // アンテナ (uv [14,16]) & 脚部 (uv [24,16])
    c.rect(14, 16, 6, 8, sensorPurple);
    c.rect(24, 16, 12, 8, hullDark);

    writePng(path.join(entityDir, "wt_rad.png"), 64, 64, c.buf);
  }

  // 9. ハイレイン (wt:hyrein) — アフトクラトル総指揮官・濃紺礼装コート・白角・アレクトール紫輝光 (64x64)
  {
    const navy = [28, 34, 68, 255];
    const navyDark = [18, 22, 46, 255];
    const capeViolet = [44, 28, 72, 255];
    const mantleWhite = [232, 236, 246, 255];
    const goldTrim = [232, 194, 78, 255];
    const skin = [236, 212, 194, 255];
    const hairBlond = [224, 216, 184, 255];
    const alektorGlow = [212, 78, 255, 255];
    const alektorCore = [250, 220, 255, 255];

    const c = createCanvas(64, 64, navy);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if ((x + y) % 9 === 0) c.set(x, y, navyDark);
      }
    }

    // 頭部 (uv [0,0], size [8,8,8] -> 正面 [8,8,8,8])
    c.rect(0, 0, 32, 16, hairBlond);
    c.rect(8, 8, 8, 8, skin);
    c.rect(8, 8, 8, 2, hairBlond);
    c.rect(9, 11, 2, 1, alektorGlow);
    c.rect(13, 11, 2, 1, alektorGlow);
    c.rect(11, 14, 2, 1, [188, 152, 140, 255]);

    // アフトクラトル角 (uv [34,0])
    c.rect(34, 0, 10, 12, mantleWhite);
    c.rect(34, 0, 10, 3, alektorCore);

    // 腕部・アレクトール袖口 (uv [44,0], size [4,12,4])
    c.rect(44, 0, 18, 16, navy);
    c.rect(44, 12, 18, 2, goldTrim);
    c.rect(44, 14, 18, 2, alektorGlow);

    // 胸部礼装＆肩マントル (uv [0,16], [26,16])
    c.rect(0, 16, 26, 18, navy);
    c.rect(8, 22, 2, 10, goldTrim);
    c.rect(7, 23, 4, 3, alektorGlow);
    c.rect(26, 16, 36, 12, mantleWhite);
    c.rect(26, 25, 36, 2, goldTrim);

    // マント (uv [36,28])
    c.rect(36, 28, 26, 26, capeViolet);
    c.rect(36, 50, 26, 3, goldTrim);

    // 浮遊アレクトール・キューブ (uv [22,38])
    c.rect(22, 38, 12, 10, alektorGlow);
    c.rect(25, 41, 6, 4, alektorCore);

    // 脚部ブーツ (uv [0,36])
    c.rect(0, 36, 20, 20, navyDark);
    c.rect(0, 48, 20, 2, goldTrim);

    writePng(path.join(entityDir, "wt_hyrein.png"), 64, 64, c.buf);
  }

  // 10. ヴィザ (wt:viza) — 国宝級剣豪・深紅×黒鉄の法衣・白髭・黄金オルガノン刃 (64x64)
  {
    const crimson = [92, 24, 38, 255];
    const crimsonDark = [58, 14, 24, 255];
    const slateRobe = [36, 34, 44, 255];
    const goldBlade = [255, 214, 96, 255];
    const bladeWhite = [248, 250, 255, 255];
    const skin = [226, 198, 178, 255];
    const whiteHair = [238, 242, 248, 255];

    const c = createCanvas(64, 64, crimson);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if ((x + y) % 8 === 0) c.set(x, y, crimsonDark);
      }
    }

    // 頭部 (uv [0,0], size [8,8,8] -> 正面 [8,8,8,8])
    c.rect(0, 0, 32, 16, whiteHair);
    c.rect(8, 8, 8, 8, skin);
    c.rect(8, 8, 8, 2, whiteHair);
    // 眼光と白髭
    c.rect(9, 11, 2, 1, C.darker);
    c.rect(13, 11, 2, 1, C.darker);
    c.rect(9, 13, 6, 3, whiteHair);
    c.rect(10, 15, 4, 1, C.silver);

    // アフトクラトル角 (uv [34,0])
    c.rect(34, 0, 10, 12, whiteHair);
    c.rect(34, 0, 10, 2, goldBlade);

    // 腕部法衣 (uv [44,0])
    c.rect(44, 0, 18, 16, crimson);
    c.rect(44, 13, 18, 2, goldBlade);

    // 胴体＆袴 (uv [0,16], [26,16])
    c.rect(0, 16, 26, 18, crimson);
    c.rect(7, 21, 4, 12, slateRobe);
    c.rect(8, 22, 2, 10, goldBlade);
    c.rect(26, 16, 34, 16, slateRobe);
    c.rect(26, 28, 34, 2, crimson);

    // オルガノン剣身＆回転リング刃 (uv [24,34])
    c.rect(24, 34, 38, 24, bladeWhite);
    c.rect(24, 34, 38, 5, goldBlade);
    c.rect(24, 52, 38, 5, goldBlade);

    // 脚部 (uv [0,36])
    c.rect(0, 36, 20, 20, slateRobe);

    writePng(path.join(entityDir, "wt_viza.png"), 64, 64, c.buf);
  }

  // 11. エネドラ (wt:enedora) — 漆黒×深紅アフトクラトル軍服・ボルボロス流体刃 (64x64)
  {
    const darkCoat = [28, 22, 32, 255];
    const coatShade = [18, 14, 22, 255];
    const crimson = [196, 36, 56, 255];
    const crimsonGlow = [255, 84, 108, 255];
    const skin = [224, 198, 184, 255];
    const hair = [48, 36, 54, 255];

    const c = createCanvas(64, 64, darkCoat);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if ((x + y) % 8 === 0) c.set(x, y, coatShade);
      }
    }
    // 頭部 (uv [0,0], size [8,8,8] -> 正面 [8,8,8,8])
    c.rect(0, 0, 32, 16, hair);
    c.rect(8, 8, 8, 8, skin);
    c.rect(8, 8, 8, 2, hair);
    c.rect(9, 11, 2, 1, crimsonGlow);
    c.rect(13, 11, 2, 1, crimsonGlow);
    // 角 (uv [34,0])
    c.rect(34, 0, 10, 12, [225, 228, 236, 255]);
    // 腕 (uv [44,0])
    c.rect(44, 0, 18, 16, darkCoat);
    c.rect(44, 13, 18, 3, crimson);
    // 胴体 (uv [0,16], [26,16])
    c.rect(0, 16, 26, 18, darkCoat);
    c.rect(7, 22, 4, 10, crimson);
    c.rect(26, 16, 34, 16, coatShade);
    c.rect(26, 28, 34, 2, crimson);
    // ボルボロス流体刃・気体粒子コア (uv [24,34])
    c.rect(24, 34, 38, 24, crimson);
    c.rect(26, 38, 34, 8, crimsonGlow);
    // 脚部 (uv [0,36])
    c.rect(0, 36, 20, 20, coatShade);

    writePng(path.join(entityDir, "wt_enedora.png"), 64, 64, c.buf);
  }

  // 12. ガトリン (wt:gatlin) — ガロプラ遠征部隊長・重装コート×バシリッサ装甲砲 (64x64)
  {
    const slateArmor = [42, 52, 66, 255];
    const armorShade = [24, 30, 40, 255];
    const cyan = [0, 229, 255, 255];
    const teal = [32, 168, 198, 255];
    const skin = [220, 188, 166, 255];
    const hair = [62, 52, 46, 255];

    const c = createCanvas(64, 64, slateArmor);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if ((x + y) % 8 === 0) c.set(x, y, armorShade);
      }
    }
    // 頭部 (uv [0,0])
    c.rect(0, 0, 32, 16, hair);
    c.rect(8, 8, 8, 8, skin);
    c.rect(8, 8, 8, 2, hair);
    c.rect(9, 11, 2, 1, [30, 36, 48, 255]);
    c.rect(13, 11, 2, 1, [30, 36, 48, 255]);
    // バイザー・肩アーマー (uv [34,0])
    c.rect(34, 0, 10, 12, armorShade);
    c.rect(34, 6, 10, 2, cyan);
    // 腕 (uv [44,0])
    c.rect(44, 0, 18, 16, slateArmor);
    c.rect(44, 12, 18, 3, teal);
    // 重装胴体 (uv [0,16], [26,16])
    c.rect(0, 16, 26, 18, slateArmor);
    c.rect(6, 20, 6, 10, armorShade);
    c.rect(26, 16, 34, 16, armorShade);
    c.rect(26, 28, 34, 2, cyan);
    // バシリッサ重砲ユニット (uv [24,34])
    c.rect(24, 34, 38, 24, armorShade);
    c.rect(26, 38, 34, 5, cyan);
    c.rect(26, 46, 34, 4, teal);
    // 脚部 (uv [0,36])
    c.rect(0, 36, 20, 20, armorShade);

    writePng(path.join(entityDir, "wt_gatlin.png"), 64, 64, c.buf);
  }

  // 13. ランバネイン (wt:ranbanein) — 濃紺×黄金アフトクラトル軍装・ケリードーン砲翼 (64x64)
  {
    const darkNavy = [30, 36, 58, 255];
    const navyShade = [18, 22, 38, 255];
    const amber = [245, 158, 11, 255];
    const amberGlow = [255, 226, 130, 255];
    const skin = [226, 198, 178, 255];
    const hair = [212, 168, 72, 255];

    const c = createCanvas(64, 64, darkNavy);
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if ((x + y) % 8 === 0) c.set(x, y, navyShade);
      }
    }
    // 頭部 (uv [0,0])
    c.rect(0, 0, 32, 16, hair);
    c.rect(8, 8, 8, 8, skin);
    c.rect(8, 8, 8, 2, hair);
    c.rect(9, 11, 2, 1, [30, 36, 48, 255]);
    c.rect(13, 11, 2, 1, [30, 36, 48, 255]);
    // 角 (uv [34,0]) & 腕 (uv [44,0])
    c.rect(34, 0, 10, 12, [235, 238, 245, 255]);
    c.rect(44, 0, 18, 16, darkNavy);
    c.rect(44, 13, 18, 3, amber);
    // 胴体 (uv [0,16], [26,16])
    c.rect(0, 16, 26, 18, darkNavy);
    c.rect(7, 20, 4, 11, amber);
    c.rect(26, 16, 34, 16, navyShade);
    c.rect(26, 28, 34, 2, amber);
    // ケリードーン砲翼 (uv [24,34])
    c.rect(24, 34, 38, 24, navyShade);
    c.rect(26, 38, 34, 5, amber);
    c.rect(28, 46, 30, 4, amberGlow);
    // 脚部 (uv [0,36])
    c.rect(0, 36, 20, 20, navyShade);

    writePng(path.join(entityDir, "wt_ranbanein.png"), 64, 64, c.buf);
  }
}

function generateParticleTextures() {
  const partDir = path.join(RP_SRC_DIR, "textures", "particle");

  // 1. トリオンキューブ粒子 (16x16) — 半透明エメラルド外殻 + 高輝度コア
  {
    const c = createCanvas(16, 16);
    c.rect(2, 2, 12, 12, [20, 238, 208, 130]);
    // 外枠エッジ
    c.rect(2, 2, 12, 1, [195, 255, 245, 245]);
    c.rect(2, 13, 12, 1, [195, 255, 245, 245]);
    c.rect(2, 2, 1, 12, [195, 255, 245, 245]);
    c.rect(13, 2, 1, 12, [195, 255, 245, 245]);
    // 内部コアと分割グリッド線
    c.rect(5, 5, 6, 6, [225, 255, 250, 225]);
    c.rect(7, 3, 2, 10, [140, 255, 235, 190]);
    c.rect(3, 7, 10, 2, [140, 255, 235, 190]);
    writePng(path.join(partDir, "wt_trion_cube.png"), 16, 16, c.buf);
  }

  // 2. 六角形ハニカムホログラム粒子 (32x32) — シールド・トリガーオン・破砕片用
  {
    const c = createCanvas(32, 32);
    c.polygon(15.5, 15.5, 13, 6, Math.PI / 6, [24, 240, 212, 110], 3);
    c.polygon(15.5, 15.5, 13, 6, Math.PI / 6, [215, 255, 248, 245], 1.2);
    c.polygon(15.5, 15.5, 7.5, 6, Math.PI / 6, [80, 250, 228, 175], 1);
    writePng(path.join(partDir, "wt_trion_hex.png"), 32, 32, c.buf);
  }

  // 3. トリオン漏出・クラックスパーク粒子 (16x16) — 菱形4芒星発光
  {
    const c = createCanvas(16, 16);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const dx = Math.abs(x - 7.5);
        const dy = Math.abs(y - 7.5);
        const star = dx * 0.35 + dy * 0.35 + Math.min(dx, dy) * 0.9;
        if (star < 1.6) {
          c.set(x, y, [240, 255, 252, 255]);
        } else if (star < 3.2) {
          c.set(x, y, [60, 248, 220, 215]);
        } else if (star < 4.6) {
          c.set(x, y, [16, 215, 195, 110]);
        }
      }
    }
    writePng(path.join(partDir, "wt_trion_spark.png"), 16, 16, c.buf);
  }

  // 4. 旋空弧月・三日月斬撃波粒子 (32x32)
  {
    const c = createCanvas(32, 32);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const dx = x - 11;
        const dy = y - 15.5;
        const rOuter = Math.sqrt(dx * dx + dy * dy);
        const dx2 = x - 7.5;
        const rInner = Math.sqrt(dx2 * dx2 + dy * dy);
        if (x >= 10 && rOuter <= 14.5 && rInner >= 12.2) {
          const core = rOuter <= 13.8 && rInner >= 12.9;
          c.set(
            x,
            y,
            core ? [240, 255, 255, 250] : [32, 242, 224, 185]
          );
        }
      }
    }
    writePng(path.join(partDir, "wt_slash_arc.png"), 32, 32, c.buf);
  }

  // 5. グラスホッパー反発プレート粒子 (32x32)
  {
    const c = createCanvas(32, 32);
    c.rect(3, 3, 26, 26, [30, 245, 175, 78]);
    // 外周エメラルド枠
    c.line(3, 3, 28, 3, [185, 255, 225, 245], 2);
    c.line(3, 28, 28, 28, [185, 255, 225, 245], 2);
    c.line(3, 3, 3, 28, [185, 255, 225, 245], 2);
    c.line(28, 3, 28, 28, [185, 255, 225, 245], 2);
    // 内周二重枠
    c.line(8, 8, 23, 8, [60, 248, 195, 210], 1);
    c.line(8, 23, 23, 23, [60, 248, 195, 210], 1);
    c.line(8, 8, 8, 23, [60, 248, 195, 210], 1);
    c.line(23, 8, 23, 23, [60, 248, 195, 210], 1);
    // 中央クロスマーカー
    c.line(13, 15.5, 18, 15.5, [230, 255, 245, 230], 1);
    c.line(15.5, 13, 15.5, 18, [230, 255, 245, 230], 1);
    writePng(path.join(partDir, "wt_grasshopper_pad.png"), 32, 32, c.buf);
  }
}

function generateUiTextures() {
  const uiDir = path.join(RP_SRC_DIR, "textures", "ui");

  // 1. ボーダー戦術HUDフレーム (24x24, 9-slice = 6)
  {
    const c = createCanvas(24, 24, C.hudBg);
    for (let y = 1; y < 23; y += 2) {
      for (let x = 1; x < 23; x++) {
        c.set(x, y, C.hudScan);
      }
    }
    // 細いシアン外周ライン
    c.rect(0, 0, 24, 1, [0, 175, 195, 185]);
    c.rect(0, 23, 24, 1, [0, 175, 195, 185]);
    c.rect(0, 0, 1, 24, [0, 175, 195, 185]);
    c.rect(23, 0, 1, 24, [0, 175, 195, 185]);
    // 四隅の高輝度トリオンブラケット (5px L字)
    const br = C.trionBright;
    c.rect(0, 0, 5, 2, br);
    c.rect(0, 0, 2, 5, br);
    c.rect(19, 0, 5, 2, br);
    c.rect(22, 0, 2, 5, br);
    c.rect(0, 22, 5, 2, br);
    c.rect(0, 19, 2, 5, br);
    c.rect(19, 22, 5, 2, br);
    c.rect(22, 19, 2, 5, br);

    writePng(path.join(uiDir, "wt_hud_frame.png"), 24, 24, c.buf);
    fs.writeFileSync(
      path.join(uiDir, "wt_hud_frame.json"),
      JSON.stringify({ nineslice_size: 6, base_size: [24, 24] }, null, 2) + "\n"
    );
  }

  // 2. HUD左端のボーダー六角形トリオンエンブレム (16x16)
  {
    const c = createCanvas(16, 16);
    c.polygon(7.5, 7.5, 6.5, 6, Math.PI / 6, C.trionBright, 1.3);
    c.rect(5, 5, 6, 6, [24, 238, 208, 160]);
    c.rect(6, 6, 4, 4, C.trionCore);
    writePng(path.join(uiDir, "wt_hex_badge.png"), 16, 16, c.buf);
  }

  // 3. スコープ外周シャッター用ダークテクスチャ (16x16)
  {
    const c = createCanvas(16, 16, [6, 10, 15, 242]);
    writePng(path.join(uiDir, "wt_scope_mask.png"), 16, 16, c.buf);
  }

  // 4. イーグレット専用デジタル光学スコープ (256x256)
  {
    const S = 256;
    const mid = 127.5;
    const lensR = 112;
    const c = createCanvas(S, S);

    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const dx = x - mid;
        const dy = y - mid;
        const r = Math.sqrt(dx * dx + dy * dy);
        if (r > lensR + 2) {
          c.set(x, y, [6, 10, 15, 242]);
        } else if (r >= lensR - 1.5) {
          c.set(x, y, [30, 245, 220, 235]);
        } else if (r > lensR - 14 && Math.floor(y) % 2 === 0) {
          // レンズ外縁の淡いスキャンライン
          c.set(x, y, [12, 48, 56, 55]);
        }
      }
    }

    // 内側六角形サイト & サブリング
    c.polygon(mid, mid, 44, 6, Math.PI / 6, [30, 245, 220, 175], 1);
    c.polygon(mid, mid, 16, 6, 0, [160, 255, 242, 210], 1);

    // 精密クロスヘア（中央4pxギャップ）
    c.line(mid - 98, mid, mid - 6, mid, [40, 245, 220, 195], 1);
    c.line(mid + 6, mid, mid + 98, mid, [40, 245, 220, 195], 1);
    c.line(mid, mid - 98, mid, mid - 6, [40, 245, 220, 195], 1);
    c.line(mid, mid + 6, mid, mid + 98, [40, 245, 220, 195], 1);

    // ミル目盛り（距離計測ティック）
    for (const off of [24, 48, 72]) {
      c.line(mid - off, mid - 3, mid - off, mid + 3, [180, 255, 245, 210], 1);
      c.line(mid + off, mid - 3, mid + off, mid + 3, [180, 255, 245, 210], 1);
      c.line(mid - 3, mid + off, mid + 3, mid + off, [180, 255, 245, 210], 1);
    }

    // 中央1px精密ドット
    c.rect(127, 127, 2, 2, C.trionCore);

    writePng(path.join(uiDir, "wt_scope_egret.png"), S, S, c.buf);
  }

  // 5. アイビス専用重狙撃デジタルスコープ (256x256)
  {
    const S = 256;
    const mid = 127.5;
    const lensR = 112;
    const c = createCanvas(S, S);

    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const dx = x - mid;
        const dy = y - mid;
        const r = Math.sqrt(dx * dx + dy * dy);
        if (r > lensR + 2) {
          c.set(x, y, [6, 10, 15, 245]);
        } else if (r >= lensR - 2) {
          c.set(x, y, [40, 245, 215, 240]);
        }
      }
    }

    // 二重大型六角形高出力コンデンサフレーム（エメラルド + アンバー警戒色）
    c.polygon(mid, mid, 68, 6, 0, [30, 242, 212, 185], 1.5);
    c.polygon(mid, mid, 30, 6, Math.PI / 6, [255, 205, 65, 215], 1.5);

    // 十字重砲レティクル
    c.line(mid - 96, mid, mid - 12, mid, [60, 250, 224, 215], 1.6);
    c.line(mid + 12, mid, mid + 96, mid, [60, 250, 224, 215], 1.6);
    c.line(mid, mid - 96, mid, mid - 12, [60, 250, 224, 215], 1.6);
    c.line(mid, mid + 12, mid, mid + 96, [60, 250, 224, 215], 1.6);

    // コーナーロックオンブラケット
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        c.line(mid + sx * 48, mid + sy * 48, mid + sx * 36, mid + sy * 48, C.amberBright, 1.5);
        c.line(mid + sx * 48, mid + sy * 48, mid + sx * 48, mid + sy * 36, C.amberBright, 1.5);
      }
    }

    c.rect(126, 126, 4, 4, C.amberBright);
    writePng(path.join(uiDir, "wt_scope_ibis.png"), S, S, c.buf);
  }

  // 6. 端末ボタン用ボーダー六角形アイコン群 (32x32)
  function createHexBadgeCanvas(accentColor) {
    const c = createCanvas(32, 32);
    c.rect(4, 4, 24, 24, [12, 20, 28, 215]);
    c.polygon(15.5, 15.5, 13.5, 6, Math.PI / 6, accentColor, 1.8);
    return c;
  }

  // TRIGGER ON（換装スキャンリングアイコン）
  {
    const c = createHexBadgeCanvas(C.trionBright);
    c.polygon(15.5, 15.5, 7, 6, Math.PI / 6, C.trionCore, 1.4);
    c.line(15.5, 22, 15.5, 9, C.trionCore, 2);
    c.line(11, 13.5, 15.5, 9, C.trionCore, 2);
    c.line(20, 13.5, 15.5, 9, C.trionCore, 2);
    writePng(path.join(uiDir, "wt_ui_trigger_on.png"), 32, 32, c.buf);
  }

  // MAIN / SUB 編成マトリクスアイコン
  {
    const c = createHexBadgeCanvas(C.trion);
    for (let row = 0; row < 3; row++) {
      c.rect(9, 9 + row * 5, 5, 3, C.trionCore);
      c.rect(17, 9 + row * 5, 5, 3, C.trionCyan);
    }
    writePng(path.join(uiDir, "wt_ui_loadout.png"), 32, 32, c.buf);
  }

  // HUD・操作設定アイコン（レーダーコンパス）
  {
    const c = createHexBadgeCanvas(C.trionCyan);
    c.polygon(15.5, 15.5, 7.5, 8, 0, C.silver, 1.2);
    c.line(9, 15.5, 22, 15.5, C.trionBright, 1);
    c.line(15.5, 9, 15.5, 22, C.trionBright, 1);
    c.rect(18, 12, 3, 3, C.amberBright);
    writePng(path.join(uiDir, "wt_ui_settings.png"), 32, 32, c.buf);
  }

  // HQ・訓練ツールアイコン（本部ビーコン）
  {
    const c = createHexBadgeCanvas(C.amber);
    c.rect(11, 18, 9, 5, C.silver);
    c.line(15.5, 18, 15.5, 8, C.trionCore, 2);
    c.polygon(15.5, 11, 4.5, 6, 0, C.trionBright, 1);
    writePng(path.join(uiDir, "wt_ui_hq.png"), 32, 32, c.buf);
  }

  // ベイルアウト（緊急脱出の光の奔流）アイコン
  {
    const c = createHexBadgeCanvas(C.trionCyan);
    c.rect(13, 6, 5, 18, C.trionBright);
    c.rect(14, 5, 3, 20, C.trionCore);
    c.line(9, 22, 22, 22, C.amberBright, 1.5);
    writePng(path.join(uiDir, "wt_ui_bailout.png"), 32, 32, c.buf);
  }

  // ネイバー戦闘シミュレーション（異次元ゲート警報アイコン）
  {
    const c = createHexBadgeCanvas(C.red);
    c.polygon(15.5, 15.5, 8.5, 6, 0, C.amber, 1.5);
    c.rect(12, 12, 7, 7, C.red);
    c.rect(14, 14, 3, 3, C.amberBright);
    writePng(path.join(uiDir, "wt_ui_neighbor_sim.png"), 32, 32, c.buf);
  }

  // ハイレイン戦（アレクトール紫輝光キューブアイコン）
  {
    const purple = [212, 78, 255, 255];
    const purpleBright = [248, 210, 255, 255];
    const c = createHexBadgeCanvas(purple);
    c.rect(10, 10, 12, 12, [68, 26, 98, 235]);
    c.polygon(15.5, 15.5, 7, 4, Math.PI / 4, purple, 1.6);
    c.rect(13, 13, 6, 6, purpleBright);
    writePng(path.join(uiDir, "wt_ui_boss_hyrein.png"), 32, 32, c.buf);
  }

  // ヴィザ戦（オルガノン多重リング斬撃アイコン）
  {
    const c = createHexBadgeCanvas(C.amber);
    c.polygon(15.5, 15.5, 9, 12, 0, C.amberBright, 1.5);
    c.polygon(15.5, 15.5, 5, 12, 0, C.red, 1.5);
    c.line(8, 23, 23, 8, C.white, 1.8);
    writePng(path.join(uiDir, "wt_ui_boss_viza.png"), 32, 32, c.buf);
  }

  // エネドラ戦（ボルボロス深紅流体刃アイコン）
  {
    const c = createHexBadgeCanvas(C.red);
    c.rect(9, 20, 14, 4, C.slate);
    c.line(15.5, 22, 15.5, 7, C.red, 3);
    c.line(11, 19, 20, 9, C.amberBright, 1.5);
    writePng(path.join(uiDir, "wt_ui_boss_enedora.png"), 32, 32, c.buf);
  }

  // ガトリン戦（バシリッサ重砲ツインビームアイコン）
  {
    const cyan = [0, 229, 255, 255];
    const c = createHexBadgeCanvas(cyan);
    c.rect(8, 11, 6, 10, C.slate);
    c.rect(18, 11, 6, 10, C.slate);
    c.line(11, 21, 11, 7, cyan, 2);
    c.line(21, 21, 21, 7, cyan, 2);
    c.rect(13, 14, 6, 4, C.white);
    writePng(path.join(uiDir, "wt_ui_boss_gatlin.png"), 32, 32, c.buf);
  }

  // ランバネイン戦（ケリードーン多連砲撃アイコン）
  {
    const c = createHexBadgeCanvas(C.amberBright);
    c.rect(7, 15, 18, 4, C.slate);
    c.line(10, 15, 8, 7, C.amberBright, 2);
    c.line(16, 15, 16, 6, C.trionCore, 2);
    c.line(22, 15, 24, 7, C.amberBright, 2);
    writePng(path.join(uiDir, "wt_ui_boss_ranbanein.png"), 32, 32, c.buf);
  }

  // 戦闘リザルト（ボーダー隊員ランク評価バッジアイコン）
  {
    const c = createHexBadgeCanvas(C.amberBright);
    c.polygon(15.5, 15.5, 8.5, 6, Math.PI / 6, C.trionBright, 1.5);
    c.rect(12, 10, 7, 3, C.amberBright);
    c.rect(11, 14, 10, 3, C.trionCore);
    c.rect(13, 18, 6, 4, C.amber);
    writePng(path.join(uiDir, "wt_ui_result.png"), 32, 32, c.buf);
  }

  // 戦場・環境設定（ステージ切替トップアイコン）
  {
    const c = createHexBadgeCanvas(C.green);
    c.rect(8, 19, 16, 4, C.greenDark);
    c.rect(9, 11, 4, 8, C.silver);
    c.rect(14, 8, 5, 11, C.trionCore);
    c.rect(20, 13, 4, 6, C.trionCyan);
    c.line(8, 19, 24, 19, C.trionBright, 1.2);
    writePng(path.join(uiDir, "wt_ui_stage.png"), 32, 32, c.buf);
  }

  // 市街地A（ビル群＋中央広場）
  {
    const c = createHexBadgeCanvas(C.trionBright);
    c.rect(8, 10, 5, 13, C.white);
    c.rect(10, 12, 2, 2, C.trionCyan);
    c.rect(10, 16, 2, 2, C.trionCyan);
    c.rect(14, 17, 5, 6, C.silver);
    c.rect(20, 8, 5, 15, C.trionCore);
    c.rect(21, 11, 2, 2, C.cyanDark);
    c.rect(21, 15, 2, 2, C.cyanDark);
    writePng(path.join(uiDir, "wt_ui_stage_city.png"), 32, 32, c.buf);
  }

  // 河川敷（浅瀬＋橋梁）
  {
    const c = createHexBadgeCanvas(C.trionCyan);
    c.rect(7, 15, 18, 7, C.cyanDark);
    c.rect(8, 17, 16, 3, C.trionCyan);
    c.rect(12, 11, 8, 12, C.silver);
    c.rect(13, 12, 6, 10, C.white);
    c.rect(8, 9, 4, 5, C.green);
    c.rect(20, 9, 5, 5, C.green);
    writePng(path.join(uiDir, "wt_ui_stage_river.png"), 32, 32, c.buf);
  }

  // 工業地帯（コンテナ・鉄骨パイプ）
  {
    const c = createHexBadgeCanvas(C.amber);
    c.rect(8, 16, 8, 6, C.red);
    c.rect(17, 16, 7, 6, C.amber);
    c.rect(11, 10, 10, 5, C.trionDeep);
    c.line(7, 9, 25, 9, C.silver, 2);
    c.line(10, 9, 10, 16, C.steel, 1.5);
    c.line(22, 9, 22, 16, C.steel, 1.5);
    writePng(path.join(uiDir, "wt_ui_stage_industrial.png"), 32, 32, c.buf);
  }

  // 商業モール（2層吹き抜け・ガラス天井）
  {
    const c = createHexBadgeCanvas(C.cyanBright);
    c.rect(8, 8, 16, 15, C.slate);
    c.rect(9, 8, 14, 3, C.cyanBright);
    c.rect(9, 15, 6, 2, C.white);
    c.rect(17, 15, 6, 2, C.white);
    c.line(14, 21, 18, 16, C.amberBright, 2);
    c.rect(9, 21, 14, 2, C.silver);
    writePng(path.join(uiDir, "wt_ui_stage_mall.png"), 32, 32, c.buf);
  }

  // 環境：昼・晴天
  {
    const c = createHexBadgeCanvas(C.amberBright);
    c.polygon(15.5, 15.5, 5.5, 10, 0, C.amberBright, 2.5);
    c.rect(13, 13, 5, 5, C.white);
    c.line(15.5, 7, 15.5, 9, C.amber, 1.5);
    c.line(15.5, 22, 15.5, 24, C.amber, 1.5);
    c.line(7, 15.5, 9, 15.5, C.amber, 1.5);
    c.line(22, 15.5, 24, 15.5, C.amber, 1.5);
    writePng(path.join(uiDir, "wt_ui_env_day.png"), 32, 32, c.buf);
  }

  // 環境：夜間停電
  {
    const purpleBright = [195, 155, 255, 255];
    const c = createHexBadgeCanvas(purpleBright);
    c.polygon(14.5, 15.5, 6.5, 10, 0, C.amberBright, 2.5);
    c.rect(15, 11, 6, 8, [12, 20, 28, 255]);
    c.rect(20, 10, 2, 2, C.trionCore);
    c.rect(9, 9, 2, 2, purpleBright);
    c.rect(19, 20, 2, 2, C.trionBright);
    writePng(path.join(uiDir, "wt_ui_env_night.png"), 32, 32, c.buf);
  }

  // 環境：豪雨・濃霧
  {
    const c = createHexBadgeCanvas(C.silver);
    c.rect(9, 11, 14, 4, C.silver);
    c.rect(11, 9, 10, 3, C.white);
    c.line(10, 17, 8, 22, C.trionCyan, 1.5);
    c.line(16, 17, 14, 22, C.trionCyan, 1.5);
    c.line(22, 17, 20, 22, C.trionCyan, 1.5);
    c.rect(8, 20, 16, 2, [188, 205, 220, 170]);
    writePng(path.join(uiDir, "wt_ui_env_fog.png"), 32, 32, c.buf);
  }
}

function generatePackIcons() {
  const canvas = createCanvas(64, 64, C.darker);
  // ダークスレート背景 + スキャンライン
  for (let y = 0; y < 64; y += 3) {
    canvas.rect(0, y, 64, 1, C.dark);
  }
  // ボーダー規格の二重六角形エンブレム + 中央トリオンキューブ + 弧月スラッシュ
  canvas.polygon(31.5, 31.5, 27, 6, Math.PI / 6, C.trion, 2.4);
  canvas.polygon(31.5, 31.5, 20, 6, Math.PI / 6, C.trionDeep, 1.5);

  canvas.rect(22, 22, 20, 20, C.trionAlpha);
  canvas.rect(25, 25, 14, 14, C.trionBright);
  canvas.rect(28, 28, 8, 8, C.trionCore);

  canvas.line(12, 52, 52, 12, C.white, 3);

  writePng(path.join(BP_SRC_DIR, "pack_icon.png"), 64, 64, canvas.buf);
  writePng(path.join(RP_SRC_DIR, "pack_icon.png"), 64, 64, canvas.buf);
}

generateItemIcons();
generateEntityTextures();
generateParticleTextures();
generateUiTextures();
generatePackIcons();
console.log(
  "[textures] ボーダー仕様アイコン・ハニカム盾・カスタムパーティクル・JSON UIテクスチャを生成しました。"
);
